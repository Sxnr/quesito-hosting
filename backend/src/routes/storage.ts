// =========================================================
// RUTAS — Liberar espacio en disco (admin)
// =========================================================

import type { FastifyInstance } from "fastify";
import fs from "fs";
import { DiskCleanup, type CleanupKey } from "../services/diskCleanup";
import { MC_CONFIG } from "../config/minecraft";

function diskOf(dir: string) {
  try {
    const s = fs.statfsSync(fs.existsSync(dir) ? dir : "/");
    return { free: s.bavail * s.bsize, total: s.blocks * s.bsize };
  } catch { return null; }
}

export default async function storageRoutes(fastify: FastifyInstance) {
  const cleanup = new DiskCleanup(fastify.bots);
  const admin = { preHandler: [fastify.requireAdmin] };

  // Papeleras vencidas (más de 7 días): una vez al día, y a los 5 minutos de arrancar
  const tick = () => {
    try {
      const freed = cleanup.daily();
      if (freed) fastify.log.info(`🧹 Papeleras vencidas: ${(freed / 1024 / 1024).toFixed(1)} MB liberados`);
    } catch (e) { fastify.log.error(`Limpieza diaria: ${(e as Error).message}`); }
  };
  const first = setTimeout(tick, 5 * 60_000); first.unref();
  const daily = setInterval(tick, 24 * 3600_000); daily.unref();
  fastify.addHook("onClose", async () => { clearTimeout(first); clearInterval(daily); });

  fastify.get("/api/system/cleanup", admin, async () => ({
    disk: diskOf(MC_CONFIG.serversDir),
    categories: cleanup.scan(),
  }));

  fastify.post<{ Body: { keys?: string[] } }>("/api/system/cleanup", admin, async (request, reply) => {
    const keys = Array.isArray(request.body?.keys) ? (request.body!.keys as CleanupKey[]) : [];
    if (!keys.length) return reply.status(400).send({ error: "no_keys", message: "Elige qué limpiar" });
    const r = cleanup.run(keys);
    return { success: true, ...r, disk: diskOf(MC_CONFIG.serversDir) };
  });
}
