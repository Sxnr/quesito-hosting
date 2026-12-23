// =========================================================
// RUTAS — Campanita, resumen semanal y muro de novedades
//   GET  /api/notifications?limit=        avisos + cuántos sin leer
//   POST /api/notifications/read          { ids?: string[], all?: true }
//   GET  /api/changelog/recent?limit=     cambios del panel (muro)
//   POST /api/monitor/weekly/test         (admin) manda el resumen ahora
// =========================================================

import type { FastifyInstance } from "fastify";

export default async function notificationRoutes(fastify: FastifyInstance) {
  const authed = { preHandler: [fastify.authenticate] };
  const admin = { preHandler: [fastify.authenticate, fastify.requireAdmin] };
  const me = (request: { user: unknown }) => request.user as { id: number; role?: string };

  fastify.get<{ Querystring: { limit?: string } }>("/api/notifications", authed, async (request) =>
    fastify.notifications.list(me(request), parseInt(request.query.limit ?? "30") || 30),
  );

  fastify.post<{ Body: { ids?: unknown; all?: boolean } }>("/api/notifications/read", authed, async (request, reply) => {
    const ids = Array.isArray(request.body?.ids) ? request.body!.ids.map(String).slice(0, 200) : null;
    if (!request.body?.all && !ids?.length) return reply.status(400).send({ error: "bad_request", message: "Nada que marcar" });
    await fastify.notifications.markRead(me(request), request.body?.all ? "all" : ids!);
    return { success: true };
  });

  fastify.get<{ Querystring: { limit?: string } }>("/api/changelog/recent", authed, async (request) => ({
    items: fastify.changelog.recent(parseInt(request.query.limit ?? "60") || 60),
  }));

  fastify.post("/api/monitor/weekly/test", { ...admin, config: { rateLimit: { max: 5, timeWindow: "1 minute" } } }, async () =>
    fastify.weekly.send(),
  );
}
