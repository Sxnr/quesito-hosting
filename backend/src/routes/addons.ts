// =========================================================
// PLUGINS Y MODS de Minecraft (Modrinth / Hangar)
//   GET    /api/minecraft/:id/addons                 → tipo + instalados
//   GET    /api/minecraft/:id/addons/search          → buscar
//   POST   /api/minecraft/:id/addons/install         → instalar (+ dependencias)
//   GET    /api/minecraft/:id/addons/updates         → qué tiene versión nueva
//   POST   /api/minecraft/:id/addons/update          → actualizar uno
//   DELETE /api/minecraft/:id/addons/:file           → quitar
// Instalar un plugin es instalar código: exige el nivel "Archivos".
// =========================================================

import path from "path";
import type { FastifyInstance, FastifyReply } from "fastify";
import { MC_CONFIG } from "../config/minecraft";
import {
  AddonError, checkUpdates, install, listInstalled, removeAddon, search, targetFor,
  type Source, type Target,
} from "../minecraft/addons";

type Id = { Params: { id: string } };

export default async function addonsRoutes(fastify: FastifyInstance) {
  const can = { preHandler: [fastify.requireServer("minecraft", "files")] };

  const target = async (id: string): Promise<Target> => {
    const row = await fastify.minecraft.getInstance(Number(id));
    if (!row) throw new AddonError("Servidor no encontrado", 404);
    return targetFor(row.software, row.version, path.join(MC_CONFIG.serversDir, row.folder_name));
  };

  const fail = (reply: FastifyReply, err: unknown) => {
    const e = err as Error & { status?: number };
    if (e instanceof AddonError) return reply.status(e.status).send({ error: "addons", message: e.message });
    const msg = /timeout|aborted/i.test(e.message) ? "El sitio de descargas no respondió a tiempo" : e.message;
    fastify.log.error(`Plugins/mods: ${e.message}`);
    return reply.status(502).send({ error: "addons", message: msg });
  };

  const source = (v: unknown): Source => (v === "hangar" ? "hangar" : "modrinth");

  fastify.get<Id>("/api/minecraft/:id/addons", can, async (request, reply) => {
    try {
      const t = await target(request.params.id);
      return {
        kind: t.kind, folder: path.basename(t.folder), hangar: t.hangar, gameVersion: t.gameVersion,
        installed: listInstalled(t),
      };
    } catch (err) { return fail(reply, err); }
  });

  fastify.get<Id & { Querystring: { source?: string; q?: string; offset?: string } }>(
    "/api/minecraft/:id/addons/search",
    { ...can, config: { rateLimit: { max: 60, timeWindow: "1 minute" } } },
    async (request, reply) => {
      try {
        const t = await target(request.params.id);
        const offset = Math.max(0, Math.min(1000, Number(request.query.offset) || 0));
        return await search(t, source(request.query.source), String(request.query.q ?? ""), offset);
      } catch (err) { return fail(reply, err); }
    },
  );

  fastify.post<Id & { Body: { source?: string; id?: string } }>(
    "/api/minecraft/:id/addons/install",
    { ...can, config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (request, reply) => {
      try {
        const t = await target(request.params.id);
        const r = await install(t, source(request.body?.source), String(request.body?.id ?? ""));
        const inst = fastify.minecraft.getInstance_mem(Number(request.params.id));
        for (const a of r.installed) inst?.log?.(`[Panel] Instalado ${a.title} ${a.version} (${a.file})`, "INFO");
        return { ...r, restart: inst?.isRunning ?? false };
      } catch (err) { return fail(reply, err); }
    },
  );

  fastify.get<Id>("/api/minecraft/:id/addons/updates", can, async (request, reply) => {
    try {
      return { updates: await checkUpdates(await target(request.params.id)) };
    } catch (err) { return fail(reply, err); }
  });

  fastify.post<Id & { Body: { file?: string } }>("/api/minecraft/:id/addons/update", can, async (request, reply) => {
    try {
      const t = await target(request.params.id);
      const item = listInstalled(t).find((a) => a.file === request.body?.file);
      if (!item?.source || !item.id) return reply.status(404).send({ error: "addons", message: "No se sabe de dónde vino este archivo" });
      return await install(t, item.source, item.id, { dependency: item.dependency });
    } catch (err) { return fail(reply, err); }
  });

  fastify.delete<Id & { Params: { id: string; file: string } }>("/api/minecraft/:id/addons/:file", can, async (request, reply) => {
    try {
      removeAddon(await target(request.params.id), request.params.file);
      return { success: true };
    } catch (err) { return fail(reply, err); }
  });
}
