// =========================================================
// PACK DE MODS PARA AMIGOS
//   GET  /api/minecraft/:id/friends-pack          → qué mods van (ver)
//   POST /api/minecraft/:id/friends-pack/link     → enlace de descarga (gestionar)
//   POST /api/minecraft/:id/friends-pack/revoke   → invalida los enlaces (gestionar)
//   GET  /api/public/friends-pack/:token/:format  → descarga (sin sesión, firmado)
// =========================================================

import fs from "fs";
import path from "path";
import type { FastifyInstance } from "fastify";
import { MC_CONFIG } from "../config/minecraft";
import { detectServerLayout } from "../minecraft/serverLayout";
import { buildPack, MOD_LOADERS, packFileName, scanMods, signPackLink, verifyPackLink, type PackInfo } from "../minecraft/modpackExport";

type Id = { Params: { id: string } };
const MAX_DAYS = 30;

export default async function minecraftFriendsPackRoutes(fastify: FastifyInstance) {
  const need = (lvl: "view" | "manage") => ({ preHandler: [fastify.requireServer("minecraft", lvl)] });
  const secret = () => process.env.JWT_SECRET || "";

  // Resultado del escaneo por servidor (se invalida si cambia la carpeta mods/)
  const cache = new Map<number, { stamp: string; info: PackInfo }>();

  const load = async (id: number) => {
    const { rows } = await fastify.db.query(
      "SELECT id, name, software, version, loader_version, folder_name, edition, modpack_link_rev FROM minecraft_instances WHERE id = $1", [id]);
    return rows[0] as {
      id: number; name: string; software: string; version: string; loader_version: string | null;
      folder_name: string; edition: string; modpack_link_rev: number;
    } | undefined;
  };

  const scan = async (row: NonNullable<Awaited<ReturnType<typeof load>>>): Promise<PackInfo> => {
    const dir = path.join(MC_CONFIG.serversDir, row.folder_name);
    const modsDir = path.join(dir, "mods");
    let stamp = "none";
    try {
      const names = fs.readdirSync(modsDir).filter((n) => n.endsWith(".jar")).sort();
      stamp = `${fs.statSync(modsDir).mtimeMs}:${names.join("|")}`;
    } catch { /* sin carpeta mods */ }
    const hit = cache.get(row.id);
    if (hit && hit.stamp === stamp) return hit.info;
    let loader: string | null = MOD_LOADERS.includes(row.software) ? row.software : null;
    let loaderVersion = row.loader_version;
    let mcVersion = row.version;
    if (!loader || !loaderVersion) {
      const layout = detectServerLayout(dir);
      if (MOD_LOADERS.includes(layout.loader)) {
        loader = loader ?? layout.loader;
        loaderVersion = loaderVersion ?? layout.loaderVersion;
        mcVersion = layout.mcVersion ?? mcVersion;
      }
    }
    const info = await scanMods(dir, { loader, loaderVersion, mcVersion });
    if (info.supported) cache.set(row.id, { stamp, info });
    return info;
  };

  fastify.get<Id>("/api/minecraft/:id/friends-pack", need("view"), async (request, reply) => {
    const row = await load(Number(request.params.id));
    if (!row) return reply.status(404).send({ error: "not_found" });
    if (row.edition === "bedrock") return { supported: false, reason: "Bedrock no usa mods de Java", mods: [] };
    const info = await scan(row);
    return { ...info, mrpack: !!info.loaderVersion };
  });

  fastify.post<Id & { Body: { days?: number } }>("/api/minecraft/:id/friends-pack/link", need("manage"), async (request, reply) => {
    const row = await load(Number(request.params.id));
    if (!row) return reply.status(404).send({ error: "not_found" });
    const days = Math.max(1, Math.min(MAX_DAYS, Math.round(Number(request.body?.days) || 7)));
    const exp = new Date(Date.now() + days * 86_400_000);
    const token = signPackLink(secret(), row.id, row.modpack_link_rev, exp);
    return {
      expiresAt: exp.toISOString(),
      mrpack: `/api/public/friends-pack/${token}/mrpack`,
      zip: `/api/public/friends-pack/${token}/zip`,
    };
  });

  fastify.post<Id>("/api/minecraft/:id/friends-pack/revoke", need("manage"), async (request, reply) => {
    const { rowCount } = await fastify.db.query(
      "UPDATE minecraft_instances SET modpack_link_rev = modpack_link_rev + 1 WHERE id = $1", [Number(request.params.id)]);
    if (!rowCount) return reply.status(404).send({ error: "not_found" });
    return { success: true, message: "Los enlaces anteriores ya no sirven" };
  });

  fastify.get<{ Params: { token: string; format: string } }>(
    "/api/public/friends-pack/:token/:format",
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const format = request.params.format === "zip" ? "zip" : request.params.format === "mrpack" ? "mrpack" : null;
      const t = verifyPackLink(secret(), request.params.token);
      if (!t || !format) return reply.status(404).type("text/plain; charset=utf-8").send("Enlace no válido o vencido. Pídele uno nuevo al dueño del servidor.");
      const row = await load(t.id);
      if (!row || row.modpack_link_rev !== t.rev) return reply.status(404).type("text/plain; charset=utf-8").send("Este enlace fue revocado. Pídele uno nuevo al dueño del servidor.");
      const info = await scan(row);
      if (!info.supported) return reply.status(409).type("text/plain; charset=utf-8").send(info.reason ?? "Este servidor no tiene mods");
      if (format === "mrpack" && !info.loaderVersion) return reply.status(409).type("text/plain; charset=utf-8").send("No se pudo saber la versión del loader: descarga el .zip");
      const dir = path.join(MC_CONFIG.serversDir, row.folder_name);
      const name = packFileName(row.name, format);
      reply.header("Content-Type", format === "mrpack" ? "application/x-modrinth-modpack+zip" : "application/zip");
      reply.header("Content-Disposition", `attachment; filename="${name}"`);
      reply.header("Cache-Control", "no-store");
      reply.header("X-Robots-Tag", "noindex");
      return reply.send(buildPack(dir, info, row.name, format));
    },
  );
}
