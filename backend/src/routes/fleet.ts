// =========================================================
// RUTAS — Flota de servidores y preferencias del usuario
//   GET  /api/fleet                 todos los servidores visibles
//   POST /api/fleet/bulk            { action, targets: [{kind,id}] }
//   GET  /api/me/prefs/:key         preferencia guardada (o null)
//   PUT  /api/me/prefs/:key         guarda una preferencia (JSON)
// =========================================================

import type { FastifyInstance } from "fastify";
import { Fleet, isFleetKind, type FleetAction, type FleetKind } from "../services/fleet";

const ACTIONS: FleetAction[] = ["start", "stop", "restart", "backup"];
const PREF_KEY = /^[a-z][a-z0-9_.-]{0,39}$/;
const MAX_PREF_BYTES = 16 * 1024;

export default async function fleetRoutes(fastify: FastifyInstance) {
  const fleet = new Fleet(fastify);
  const authed = { preHandler: [fastify.authenticate] };
  const me = (request: { user: unknown }) => request.user as { id: number; role?: string };

  fastify.get("/api/fleet", authed, async (request) => ({ servers: await fleet.list(me(request)) }));

  fastify.post<{ Body: { action?: string; targets?: { kind?: string; id?: number }[] } }>(
    "/api/fleet/bulk",
    { ...authed, config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const action = request.body?.action as FleetAction;
      if (!ACTIONS.includes(action)) return reply.status(400).send({ error: "bad_action", message: "Acción no válida" });
      const targets = (Array.isArray(request.body?.targets) ? request.body!.targets : [])
        .filter((t) => isFleetKind(t?.kind) && Number.isInteger(t?.id))
        .map((t) => ({ kind: t.kind as FleetKind, id: Number(t.id) }))
        .slice(0, 50);
      if (!targets.length) return reply.status(400).send({ error: "no_targets", message: "Elige al menos un servidor" });
      const results = await fleet.bulk(me(request), action, targets);
      const ok = results.filter((r) => r.ok).length;
      return { ok, failed: results.length - ok, results };
    },
  );

  fastify.get<{ Params: { key: string } }>("/api/me/prefs/:key", authed, async (request, reply) => {
    if (!PREF_KEY.test(request.params.key)) return reply.status(400).send({ error: "bad_key" });
    const { rows } = await fastify.db.query("SELECT value FROM user_prefs WHERE user_id = $1 AND key = $2", [me(request).id, request.params.key]);
    return { value: rows[0]?.value ?? null };
  });

  fastify.put<{ Params: { key: string }; Body: { value?: unknown } }>("/api/me/prefs/:key", authed, async (request, reply) => {
    if (!PREF_KEY.test(request.params.key)) return reply.status(400).send({ error: "bad_key" });
    const value = request.body?.value ?? null;
    const json = JSON.stringify(value);
    if (json.length > MAX_PREF_BYTES) return reply.status(400).send({ error: "too_big", message: "Demasiado grande" });
    if (value === null) {
      await fastify.db.query("DELETE FROM user_prefs WHERE user_id = $1 AND key = $2", [me(request).id, request.params.key]);
    } else {
      await fastify.db.query(
        `INSERT INTO user_prefs (user_id, key, value, updated_at) VALUES ($1, $2, $3, NOW())
         ON CONFLICT (user_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
        [me(request).id, request.params.key, json],
      );
    }
    return { success: true };
  });
}
