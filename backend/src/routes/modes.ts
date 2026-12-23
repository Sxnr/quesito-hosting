// =========================================================
// RUTAS — Modos y horarios
//   GET  /api/modes/status        cartel de mantenimiento (cualquier usuario)
//   GET  /api/modes               estado completo (admin)
//   PUT  /api/modes               { nightSaver, power, temp } (admin)
//   POST /api/modes/maintenance   { on, minutes?, message? } (admin)
// =========================================================

import type { FastifyInstance } from "fastify";
import { maintenanceState } from "../utils/maintenance";
import type { ModesSettings } from "../services/modes";

export default async function modesRoutes(fastify: FastifyInstance) {
  const admin = { preHandler: [fastify.authenticate, fastify.requireAdmin] };

  fastify.get("/api/modes/status", { preHandler: [fastify.authenticate] }, async () => {
    const m = maintenanceState();
    return { maintenance: { on: m.on, until: m.until, message: m.message } };
  });

  fastify.get("/api/modes", admin, async () => fastify.modes.status());

  fastify.put<{ Body: Partial<ModesSettings> }>("/api/modes", admin, async (request) => {
    await fastify.changes.track(request.user as { id: number; username?: string }, "modes", "", () => fastify.modes.saveSettings(request.body ?? {}));
    return fastify.modes.status();
  });

  fastify.post<{ Body: { on?: boolean; minutes?: number | null; message?: string } }>("/api/modes/maintenance", admin, async (request, reply) => {
    const { on, minutes, message } = request.body ?? {};
    if (typeof on !== "boolean") return reply.code(400).send({ error: "Falta on (true/false)" });
    const min = minutes == null ? null : Number(minutes);
    if (min !== null && (!Number.isInteger(min) || min < 5 || min > 7 * 24 * 60)) {
      return reply.code(400).send({ error: "La duración debe ser entre 5 minutos y 7 días" });
    }
    await fastify.modes.setMaintenance(on, min, String(message ?? ""));
    return fastify.modes.status();
  });
}
