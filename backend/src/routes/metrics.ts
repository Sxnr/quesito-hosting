// =========================================================
// METRICS ROUTE — Endpoint REST + WebSocket de métricas
// GET  /api/metrics        → Snapshot actual del sistema
// WS   /api/metrics/live   → Stream en tiempo real
// =========================================================

import type { FastifyInstance } from "fastify";
import { getSystemMetrics, getDiskUsage, getDisks, type NetState } from "../services/system";

// Lectura de red para el endpoint REST (entre una llamada y la siguiente)
const restNet: { state: NetState } = { state: null };

export default async function metricsRoutes(fastify: FastifyInstance) {
  // ── GET /api/metrics — snapshot único ──────────────────
  fastify.get("/api/metrics", {
    preHandler: [fastify.authenticate],
  }, async (request, reply) => {
    try {
      const [system, disk, disks] = await Promise.all([
        getSystemMetrics(restNet),
        getDiskUsage(),
        getDisks(),
      ]);

      return { ...system, disk, disks };
    } catch (err) {
      fastify.log.error(err);
      return reply.status(500).send({
        error: "metrics_error",
        message: "Error al obtener métricas del sistema",
      });
    }
  });

  // ── WS /api/metrics/live — stream cada 2 segundos ──────
  fastify.get("/api/metrics/live", { websocket: true }, (ws, request) => {
    const ticket = (request.query as { ticket?: string }).ticket
    // Mientras se valida el ticket no se manda nada
    void fastify.userFromToken(ticket).then((user) => {
      if (!user) {
        ws.send(JSON.stringify({ error: "unauthorized" }))
        ws.close()
        return
      }
      start()
    })

    function start() {
    // El cliente pudo cerrar mientras se validaba el ticket
    if (ws.readyState !== 1) return;
    fastify.log.info("Cliente WebSocket conectado");

    // Envía métricas inmediatamente al conectar
    // Lectura de red propia de esta conexión
    const net: { state: NetState } = { state: null };
    const sendMetrics = async () => {
      try {
        const [system, disk, disks] = await Promise.all([
          getSystemMetrics(net),
          getDiskUsage(),
          getDisks(),
        ]);
        // readyState 1 = OPEN — verifica que el cliente sigue conectado
        if (ws.readyState === 1) {
          ws.send(JSON.stringify({ ...system, disk, disks }));
        }
      } catch (err) {
        fastify.log.error({ err }, "Error enviando métricas WS");
      }
    };

    sendMetrics();

    // Intervalo de actualización cada 2 segundos
    const interval = setInterval(sendMetrics, 2000);

    // Limpia el intervalo cuando el cliente se desconecta
    ws.on("close", () => {
      clearInterval(interval);
      fastify.log.info("Cliente WebSocket desconectado");
    });
    }
  });
}
