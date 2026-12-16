// =========================================================
// MODPACKS — buscar en Modrinth / CurseForge e instalar como
// servidor nuevo (en segundo plano, con progreso)
// =========================================================

import type { FastifyInstance, FastifyReply } from "fastify";
import { curseforgeKey, listPackVersions, ModpackError, searchPacks, type PackSource } from "../minecraft/modpacks";

const source = (v: unknown): PackSource => (v === "curseforge" ? "curseforge" : "modrinth");

function fail(reply: FastifyReply, err: unknown) {
  const e = err as Error & { statusCode?: number };
  const status = err instanceof ModpackError ? err.status : e.statusCode || 500;
  return reply.status(status).send({ error: "modpack_error", message: e.message });
}

export default async function modpackRoutes(fastify: FastifyInstance) {
  const admin = { preHandler: [fastify.requireAdmin] };

  // Qué plataformas están disponibles (CurseForge necesita clave)
  fastify.get("/api/minecraft/modpacks/sources", admin, async () => ({
    modrinth: true,
    curseforge: !!curseforgeKey(),
  }));

  fastify.get<{ Querystring: { source?: string; q?: string; offset?: string } }>(
    "/api/minecraft/modpacks/search", admin, async (request, reply) => {
      try {
        const offset = Math.max(0, Math.min(10_000, parseInt(request.query.offset ?? "0") || 0));
        return await searchPacks(source(request.query.source), String(request.query.q ?? ""), offset);
      } catch (err) {
        return fail(reply, err);
      }
    });

  fastify.get<{ Params: { source: string; id: string } }>(
    "/api/minecraft/modpacks/:source/:id/versions", admin, async (request, reply) => {
      try {
        return { versions: await listPackVersions(source(request.params.source), request.params.id) };
      } catch (err) {
        return fail(reply, err);
      }
    });

  fastify.post<{ Body: { source?: string; projectId?: string; versionId?: string; name?: string; ramMb?: number } }>(
    "/api/minecraft/modpacks/install", admin, async (request, reply) => {
      const user = request.user as { id: number };
      const b = request.body ?? {};
      const name = String(b.name ?? "").trim().slice(0, 80);
      if (!name || !b.projectId || !b.versionId) {
        return reply.status(400).send({ error: "missing_fields", message: "Falta el nombre, el modpack o la versión" });
      }
      const ramMb = Math.max(1024, Math.min(65_536, parseInt(String(b.ramMb)) || 4096));
      try {
        const job = fastify.minecraft.startModpackInstall({
          source: source(b.source), projectId: String(b.projectId), versionId: String(b.versionId),
          name, ramMb, createdBy: user.id || undefined,
        });
        return reply.status(202).send({ job });
      } catch (err) {
        return fail(reply, err);
      }
    });

  fastify.get<{ Params: { id: string } }>(
    "/api/minecraft/modpacks/jobs/:id", admin, async (request, reply) => {
      const job = fastify.minecraft.getModpackJob(request.params.id);
      if (!job) return reply.status(404).send({ error: "not_found", message: "Esa instalación ya no existe" });
      return { job };
    });
}
