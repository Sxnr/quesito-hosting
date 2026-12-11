// =========================================================
// RUTAS — Monitoreo (historial de métricas y alertas)
// GET  /api/monitor/history?range=1h|6h|24h|7d|30d
// GET  /api/monitor/alerts
// GET  /api/monitor/settings        (admin; el webhook va enmascarado)
// PUT  /api/monitor/settings        (admin)
// POST /api/monitor/test            (admin; envía un aviso de prueba)
// =========================================================

import type { FastifyInstance } from "fastify";
import type { MonitorSettings } from "../services/monitor";

function publicSettings(s: MonitorSettings) {
  const { discordWebhook, ...rest } = s;
  return {
    ...rest,
    webhookSet: !!discordWebhook,
    // Solo el final del token, para reconocerlo sin exponerlo
    webhookHint: discordWebhook ? `…${discordWebhook.slice(-6)}` : "",
  };
}

export default async function monitorRoutes(fastify: FastifyInstance) {
  const authed = { preHandler: [fastify.authenticate] };
  const admin = { preHandler: [fastify.authenticate, fastify.requireAdmin] };

  fastify.get<{ Querystring: { range?: string } }>("/api/monitor/history", authed, async (request) =>
    fastify.monitor.history(request.query.range ?? "24h"),
  );

  fastify.get<{ Querystring: { limit?: string } }>("/api/monitor/alerts", authed, async (request) => ({
    alerts: await fastify.monitor.alerts(parseInt(request.query.limit ?? "50") || 50),
  }));

  fastify.get("/api/monitor/settings", admin, async () => publicSettings(fastify.monitor.getSettings()));

  fastify.put<{ Body: Partial<MonitorSettings> }>("/api/monitor/settings", admin, async (request, reply) => {
    try {
      return publicSettings(await fastify.monitor.saveSettings(request.body ?? {}));
    } catch (err) {
      const e = err as Error & { statusCode?: number };
      return reply.status(e.statusCode || 500).send({ error: "settings_error", message: e.message });
    }
  });

  fastify.post("/api/monitor/test", admin, async (_request, reply) => {
    if (!fastify.monitor.getSettings().discordWebhook) {
      return reply.status(400).send({ error: "no_webhook", message: "Primero guarda la URL del webhook de Discord" });
    }
    const ok = await fastify.monitor.alert("test", "info", "Prueba de alertas del panel: si ves esto, funciona 🎉");
    if (!ok) return reply.status(502).send({ error: "discord_error", message: "Discord rechazó el mensaje: revisa la URL del webhook" });
    return { success: true };
  });
}
