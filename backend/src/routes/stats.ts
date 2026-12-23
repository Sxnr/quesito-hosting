// =========================================================
// RUTAS — Estadísticas
//   GET /api/stats/uptime?days=90    calendario de encendido
//   GET /api/stats/ranking           consumo de hoy vs. la semana
//   GET /api/stats/disk              (admin) proyección del disco
//   GET /api/stats/energy            (admin) gasto de electricidad
//   PUT /api/stats/energy            (admin) { idleW, maxW, price, currency }
// =========================================================

import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Game, Level } from "../services/permissions";
import type { EnergySettings } from "../services/serverStats";

const GAMES: Game[] = ["minecraft", "terraria", "teamspeak", "bot"];

export default async function statsRoutes(fastify: FastifyInstance) {
  const authed = { preHandler: [fastify.authenticate] };
  const admin = { preHandler: [fastify.authenticate, fastify.requireAdmin] };

  // Qué servidores puede ver este usuario (el host, solo los admins)
  async function allowFor(request: FastifyRequest) {
    const user = request.user as { id: number; role?: string };
    if (user.role === "admin") return () => true;
    const vis = new Map<string, "all" | Map<number, Level>>();
    for (const g of GAMES) vis.set(g, await fastify.perms.visible(user, g));
    return (kind: string, id: number) => {
      const v = vis.get(kind);
      return !!v && (v === "all" || v.has(id));
    };
  }

  fastify.get<{ Querystring: { days?: string } }>("/api/stats/uptime", authed, async (request) => ({
    servers: await fastify.serverStats.uptime(parseInt(request.query.days ?? "90") || 90, await allowFor(request)),
  }));

  fastify.get("/api/stats/ranking", authed, async (request) => ({
    servers: await fastify.serverStats.ranking(await allowFor(request)),
  }));

  fastify.get("/api/stats/disk", admin, async () => fastify.serverStats.disk());

  fastify.get("/api/stats/energy", admin, async () => fastify.serverStats.energy());

  fastify.put<{ Body: Partial<EnergySettings> }>("/api/stats/energy", admin, async (request) =>
    ({ settings: await fastify.changes.track(request.user as { id: number; username?: string }, "energy", "", () => fastify.serverStats.saveEnergy(request.body ?? {})) }),
  );
}
