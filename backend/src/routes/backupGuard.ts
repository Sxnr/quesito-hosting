// =========================================================
// RUTAS — Verificación de backups y copia fuera de casa (admin)
// =========================================================

import type { FastifyInstance, FastifyReply } from "fastify";
import type { OffsiteProvider } from "../services/backupGuard";

function fail(reply: FastifyReply, e: unknown) {
  const x = e as Error & { statusCode?: number };
  return reply.status(x.statusCode || 500).send({ error: "backup_guard", message: x.message });
}

export default async function backupGuardRoutes(fastify: FastifyInstance) {
  const admin = { preHandler: [fastify.requireAdmin] };
  const g = () => fastify.backupGuard;

  fastify.get("/api/backups/guard", admin, async () => ({
    verification: await g().summary(),
    offsite: await g().status(),
  }));

  // Revisa ahora los backups pendientes (en segundo plano)
  fastify.post("/api/backups/guard/verify", admin, async () => {
    void g().reverifyRound().catch(() => {});
    return { success: true };
  });

  fastify.put<{ Body: { provider?: OffsiteProvider; secret?: string; folder?: string; bwlimit?: string | null; enabled?: boolean } }>(
    "/api/backups/offsite", admin, async (request, reply) => {
      try { await g().save(request.body ?? {}); return { success: true, status: await g().status() }; }
      catch (e) { return fail(reply, e); }
    });

  fastify.post("/api/backups/offsite/test", admin, async () => g().test());

  fastify.post("/api/backups/offsite/sync", admin, async (_request, reply) => {
    try { return { success: true, queued: await g().syncMissing() }; }
    catch (e) { return fail(reply, e); }
  });

  fastify.delete("/api/backups/offsite", admin, async () => {
    await g().disconnect();
    return { success: true };
  });
}
