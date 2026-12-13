// =========================================================
// RUTAS PÚBLICAS (sin sesión) — para la landing
// GET /api/public/servers → servidores que el admin marcó como públicos
// Solo expone nombre, versión, dirección para conectarse y jugadores.
// =========================================================

import type { FastifyInstance } from "fastify";
import { MC_CONFIG } from "../config/minecraft";

interface McPublicRow {
  id: number;
  name: string;
  description: string | null;
  software: string;
  version: string;
  port: number;
  subdomain: string | null;
  dns_created: boolean;
  properties: Record<string, unknown> | null;
}

export default async function publicRoutes(fastify: FastifyInstance) {
  let cache: { at: number; data: unknown } | null = null;

  fastify.get(
    "/api/public/servers",
    { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async () => {
      if (cache && Date.now() - cache.at < 10_000) return cache.data;
      const ip = fastify.minecraft.getPublicIp();
      const servers: unknown[] = [];

      const mc = await fastify.db.query<McPublicRow>(
        `SELECT id, name, description, software, version, port, subdomain, dns_created, properties
           FROM minecraft_instances WHERE public_listed = TRUE ORDER BY name`,
      );
      for (const r of mc.rows) {
        let status = "offline";
        let players = 0;
        try {
          const m = fastify.minecraft.getInstance_mem(r.id);
          status = m.status;
          players = m.playerCount;
        } catch { /* no cargada */ }
        const fqdn = r.dns_created && r.subdomain ? `${r.subdomain}.${MC_CONFIG.domain}` : null;
        servers.push({
          game: "minecraft",
          name: r.name,
          description: r.description,
          version: `${r.software} ${r.version}`,
          // Con dominio, Minecraft resuelve el puerto por SRV
          address: fqdn ?? (ip ? `${ip}:${r.port}` : null),
          online: status === "online",
          players,
          maxPlayers: Number(r.properties?.["max-players"]) || null,
        });
      }

      for (const s of await fastify.terraria.list()) {
        if (!s.public_listed) continue;
        servers.push({
          game: "terraria",
          name: s.name,
          description: s.description,
          version: s.flavor === "tshock" ? `TShock ${s.version}` : `Terraria ${s.version.split("").join(".")}`,
          // Terraria no usa SRV: siempre con puerto
          address: s.fqdn || ip ? `${s.fqdn ?? ip}:${s.port}` : null,
          online: s.status === "online",
          players: s.playerCount,
          maxPlayers: s.max_players,
        });
      }

      for (const s of await fastify.teamspeak.list()) {
        if (!s.public_listed) continue;
        servers.push({
          game: "teamspeak",
          name: s.name,
          description: s.description,
          version: `TeamSpeak ${s.version}`,
          address: s.fqdn || ip ? (s.voice_port === 9987 ? `${s.fqdn ?? ip}` : `${s.fqdn ?? ip}:${s.voice_port}`) : null,
          online: s.status === "online",
          players: s.playerCount,
          maxPlayers: s.max_clients,
        });
      }

      const data = { servers };
      cache = { at: Date.now(), data };
      return data;
    },
  );
}
