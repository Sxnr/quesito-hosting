// =========================================================
// MINECRAFT — red: enrutador por dominio, DDNS y subdominios
// =========================================================

import type { FastifyInstance } from "fastify";
import { MC_CONFIG } from "../config/minecraft";
import { asError } from "../utils/errors";

export default async function minecraftNetworkRoutes(fastify: FastifyInstance) {
  // ── Enrutador por dominio (solo admin) ───────────────────
  fastify.get('/api/minecraft/router', { preHandler: [fastify.requireAdmin] }, async () => fastify.mcRouter.status())

  fastify.put<{ Body: { enabled: boolean; port: number } }>(
    '/api/minecraft/router', { preHandler: [fastify.requireAdmin] }, async (request, reply) => {
      try { return await fastify.mcRouter.update(request.body ?? { enabled: false, port: 25565 }) }
      catch (err) {
        const e = err as Error & { statusCode?: number }
        return reply.status(e.statusCode || 500).send({ error: 'router_error', message: e.message })
      }
    })

  // ── Red y Dominio ──────────────────────────────────────

  // Estado global de red: modo, IP pública detectada y DDNS
  fastify.get(
    "/api/minecraft/ddns",
    { preHandler: [fastify.authenticate] },
    async () => ({
      ...fastify.ddns.getStatus(),
      domain: MC_CONFIG.domain,
      portRange: [MC_CONFIG.basePort, MC_CONFIG.basePort + MC_CONFIG.portScanLimit - 1],
    }),
  );

  // Fuerza una revisión inmediata de la IP pública
  fastify.post(
    "/api/minecraft/ddns/check",
    { preHandler: [fastify.requireAdmin] },
    async () => fastify.ddns.check(),
  );

  // Estado actual de red/dominio de la instancia (para el tab del frontend)
  fastify.get<{ Params: { id: string } }>(
    "/api/minecraft/:id/network",
    { preHandler: [fastify.requireServer("minecraft", "view")] },
    async (request, reply) => {
      const id = parseInt(request.params.id);
      if (isNaN(id)) return reply.status(400).send({ error: "invalid_id" });

      const info = await fastify.minecraft.getNetworkInfo(id);
      if (!info) return reply.status(404).send({ error: "not_found" });
      return info;
    },
  );

  // Publica el subdominio + DNS (CNAME/SRV) + túnel para la instancia
  fastify.post<{
    Params: { id: string };
    Body: { subdomain?: string };
  }>(
    "/api/minecraft/:id/network",
    { preHandler: [fastify.requireServer("minecraft", "owner")] },
    async (request, reply) => {

      const id = parseInt(request.params.id);
      if (isNaN(id)) return reply.status(400).send({ error: "invalid_id" });

      const subdomain = (request.body?.subdomain || "").trim();
      if (!subdomain) {
        return reply
          .status(400)
          .send({ error: "missing_subdomain", message: "Indica un subdominio" });
      }

      try {
        const info = await fastify.minecraft.provisionNetwork(id, subdomain);
        return { success: true, network: info };
      } catch (err) {
        const e = asError(err);
        fastify.log.error(err);
        // Mapeo de errores conocidos a códigos claros para el frontend
        if (e.code === "SUBDOMAIN_TAKEN") {
          return reply
            .status(400)
            .send({ error: "subdomain_taken", message: e.message });
        }
        if (e.code === "INVALID_SUBDOMAIN") {
          return reply
            .status(400)
            .send({ error: "invalid_subdomain", message: e.message });
        }
        // Cloudflare no configurado o fallo de red → 500 con detalle
        return reply
          .status(500)
          .send({ error: "network_error", message: e.message });
      }
    },
  );
}
