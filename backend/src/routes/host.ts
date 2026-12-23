// =========================================================
// RUTAS — Equipo y red (solo admins)
//   GET  /api/host/health            ajustes + último chequeo de discos + actualización en curso
//   PUT  /api/host/settings          { speedtest, speedHour, smartDaily }
//   GET  /api/host/speedtests?days=  historial de velocidad
//   POST /api/host/speedtest         medir ahora
//   POST /api/host/smart             revisar los discos ahora
//   GET  /api/host/updates           qué se puede actualizar
//   POST /api/host/updates/apply     instalar (en segundo plano)
//   GET  /api/host/updates/job       progreso de la instalación
//   GET  /api/host/ports             puertos de cada servidor y si están escuchando
// =========================================================

import fs from "fs";
import type { FastifyInstance } from "fastify";
import { hostListeningPorts } from "../utils/ports";
import type { HealthSettings } from "../services/hostHealth";

/** Puertos UDP abiertos (estado 07 en /proc/net/udp) */
function udpPorts(): Set<number> {
  const out = new Set<number>();
  for (const f of ["/proc/net/udp", "/proc/net/udp6"]) {
    try {
      for (const line of fs.readFileSync(f, "utf8").split("\n").slice(1)) {
        const cols = line.trim().split(/\s+/);
        if (cols.length < 4 || cols[3] !== "07") continue;
        const port = parseInt(cols[1].split(":").pop() ?? "", 16);
        if (port) out.add(port);
      }
    } catch { /* sin /proc */ }
  }
  return out;
}

export default async function hostRoutes(fastify: FastifyInstance) {
  const admin = { preHandler: [fastify.authenticate, fastify.requireAdmin] };
  const h = () => fastify.hostHealth;

  fastify.get("/api/host/health", admin, async () => ({
    settings: await h().settings(),
    smart: h().cachedSmart(),
    job: h().job,
  }));

  fastify.put<{ Body: Partial<HealthSettings> }>("/api/host/settings", admin, async (request) => ({
    settings: await fastify.changes.track(request.user as { id: number; username?: string }, "host", "", () => h().saveSettings(request.body ?? {})),
  }));

  fastify.get<{ Querystring: { days?: string } }>("/api/host/speedtests", admin, async (request) =>
    h().speedHistory(parseInt(request.query.days ?? "30") || 30));

  fastify.post("/api/host/speedtest", { ...admin, config: { rateLimit: { max: 4, timeWindow: "10 minutes" } } }, async () =>
    h().speedtest("manual"));

  fastify.post("/api/host/smart", { ...admin, config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async () =>
    h().smart(true));

  fastify.get("/api/host/updates", { ...admin, config: { rateLimit: { max: 6, timeWindow: "1 minute" } } }, async () =>
    h().listUpdates());

  fastify.post("/api/host/updates/apply", admin, async () => {
    const job = h().applyUpdates();
    return { started: true, startedAt: job.startedAt };
  });

  fastify.get("/api/host/updates/job", admin, async () => ({ job: h().job }));

  fastify.get("/api/host/ports", admin, async () => {
    const tcp = hostListeningPorts();
    const udp = udpPorts();
    const out: { kind: string; id: number; name: string; status: string; port: number; proto: "TCP" | "UDP"; what: string; listening: boolean; path: string; externalTest: boolean }[] = [];
    const add = (o: Omit<(typeof out)[number], "listening">) =>
      out.push({ ...o, listening: (o.proto === "TCP" ? tcp : udp).has(o.port) });
    try {
      for (const s of await fastify.minecraft.listInstances()) {
        add({ kind: "minecraft", id: s.id, name: s.name, status: s.status, port: s.port, proto: "TCP", what: "Juego", path: `/minecraft/${s.id}`, externalTest: true });
      }
    } catch { /* sin Minecraft */ }
    try {
      for (const s of await fastify.terraria.list()) {
        add({ kind: "terraria", id: s.id, name: s.name, status: s.status, port: s.port, proto: "TCP", what: "Juego", path: `/terraria?id=${s.id}`, externalTest: false });
      }
    } catch { /* sin Terraria */ }
    try {
      for (const s of await fastify.teamspeak.list()) {
        add({ kind: "teamspeak", id: s.id, name: s.name, status: s.status, port: s.voice_port, proto: "UDP", what: "Voz", path: `/teamspeak?id=${s.id}`, externalTest: false });
        add({ kind: "teamspeak", id: s.id, name: s.name, status: s.status, port: s.file_port, proto: "TCP", what: "Archivos", path: `/teamspeak?id=${s.id}`, externalTest: false });
      }
    } catch { /* sin TeamSpeak */ }
    return { ports: out };
  });
}
