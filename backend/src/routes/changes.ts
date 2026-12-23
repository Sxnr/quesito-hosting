// =========================================================
// RUTAS — Bitácora con deshacer y límites por servidor (admin)
//   GET  /api/changes?before=        últimos cambios de ajustes
//   POST /api/changes/:id/undo       deshacer un cambio
//   GET  /api/limits                 servidores con sus límites
//   PUT  /api/limits/:kind/:id       { cores, lowPriority, maxRamMb, ramAction }
// =========================================================

import os from "os";
import type { FastifyInstance } from "fastify";
import type { Limits } from "../services/limits";

const KINDS = ["minecraft", "terraria", "teamspeak"];
type U = { id: number; username?: string };

export default async function changesRoutes(fastify: FastifyInstance) {
  const admin = { preHandler: [fastify.authenticate, fastify.requireAdmin] };

  fastify.get<{ Querystring: { before?: string; limit?: string } }>("/api/changes", admin, async (request) => ({
    items: await fastify.changes.list(Number(request.query.limit) || 40, Number(request.query.before) || undefined),
  }));

  fastify.post<{ Params: { id: string } }>("/api/changes/:id/undo", { ...admin, config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request) =>
    fastify.changes.undo(Number(request.params.id), request.user as U));

  fastify.get("/api/limits", admin, async () => {
    const servers = (await fastify.fleet.raw()).filter((s) => KINDS.includes(s.kind));
    return {
      cpus: os.cpus().length,
      totalRamMb: Math.round(os.totalmem() / 1024 / 1024),
      servers: servers.map((s) => ({ kind: s.kind, id: s.id, name: s.name, status: s.status, limits: fastify.limits.get(s.kind, s.id) })),
    };
  });

  fastify.put<{ Params: { kind: string; id: string }; Body: Partial<Limits> }>("/api/limits/:kind/:id", admin, async (request, reply) => {
    const { kind } = request.params; const id = Number(request.params.id);
    if (!KINDS.includes(kind) || !Number.isInteger(id)) return reply.code(400).send({ error: "Servidor no válido" });
    const limits = await fastify.changes.track(request.user as U, "limits", `${kind}:${id}`, () => fastify.limits.set(kind, id, request.body ?? {}));
    return { limits, note: "Los núcleos y la prioridad se aplican la próxima vez que lo enciendas." };
  });
}
