// =========================================================
// ESTABILIDAD de Minecraft (pestaña "Estabilidad")
//   GET    /api/minecraft/:id/stability              → ajustes, estado, crasheos, arranque seguro
//   PUT    /api/minecraft/:id/stability              → guardar ajustes (gestionar)
//   POST   /api/minecraft/:id/stability/seen         → marcar crasheos como vistos
//   DELETE /api/minecraft/:id/stability/crashes      → borrar historial (gestionar)
//   POST   /api/minecraft/:id/stability/safe-mode    → reactivar/borrar/dejar lo desactivado (gestionar)
//   POST   /api/minecraft/:id/stability/safe-start   → arranque seguro ahora (gestionar)
//   GET    /api/minecraft/:id/lag                    → ¿tiene Spark? + último análisis
//   POST   /api/minecraft/:id/lag/now                → TPS/MSPT/CPU ahora (operar)
//   POST   /api/minecraft/:id/lag/profile            → buscar culpables 30 s (operar)
//   POST   /api/minecraft/:id/lag/install            → instalar Spark (archivos)
//   GET    /api/minecraft/:id/console/history        → comandos enviados (operar)
// =========================================================

import fs from "fs";
import path from "path";
import type { FastifyInstance, FastifyReply } from "fastify";
import { MC_CONFIG } from "../config/minecraft";
import { StabilityError, SAFE_START_AFTER, IDLE_CHOICES } from "../minecraft/stability";
import {
  PROFILE_SECONDS, SPARK_PROJECT, isSparkLine, parseProfile, parseSparkTps, profilePathFrom, sparkStatus,
  type LagReport,
} from "../minecraft/spark";
import { install, targetFor, AddonError } from "../minecraft/addons";
import { isProxy } from "../minecraft/proxy";
import { entityScanSupported, scanEntities, worldsOf, type EntityReport } from "../minecraft/entities";
import { prettyName } from "../minecraft/crashAnalyzer";
import { cleanLine } from "../minecraft/MinecraftInstance";
import { LoadTestError, MAX_BOTS, MAX_MINUTES } from "../minecraft/loadTest";

type Id = { Params: { id: string } };

interface LagJob { running: boolean; startedAt: string; seconds: number; report: LagReport | null; error: string | null }

export default async function minecraftStabilityRoutes(fastify: FastifyInstance) {
  const need = (lvl: "view" | "operate" | "manage" | "files") => ({ preHandler: [fastify.requireServer("minecraft", lvl)] });
  const lagJobs = new Map<number, LagJob>();

  const fail = (reply: FastifyReply, err: unknown) => {
    const e = err as Error & { status?: number; statusCode?: number };
    const status = e instanceof StabilityError || e instanceof AddonError || e instanceof LoadTestError ? e.status : e.statusCode || 500;
    if (status >= 500) fastify.log.error(`Estabilidad: ${e.message}`);
    return reply.status(status).send({ error: "stability", message: e.message });
  };

  const load = async (id: string) => {
    const row = await fastify.minecraft.getInstance(Number(id));
    if (!row) throw new StabilityError("Servidor no encontrado", 404);
    return { row, dir: path.join(MC_CONFIG.serversDir, row.folder_name), inst: fastify.minecraft.getInstance_mem(row.id) };
  };

  const sparkInfo = sparkStatus;

  fastify.get<Id>("/api/minecraft/:id/stability", need("view"), async (request, reply) => {
    try {
      const { row, dir } = await load(request.params.id);
      const extra = row as unknown as { safe_mode: unknown; last_good_addons: string[] | null };
      const { rows: preChange } = await fastify.db.query(
        `SELECT id, size_bytes, scope, note, created_at FROM minecraft_backups
         WHERE instance_id = $1 AND kind = 'pre-change' ORDER BY created_at DESC LIMIT 5`, [row.id]);
      const suspects = fastify.mcStability.suspects({ folder_name: row.folder_name, last_good_addons: extra.last_good_addons }, null);
      return {
        settings: await fastify.mcStability.settings(row.id),
        live: fastify.mcStability.live(row.id),
        crashes: await fastify.mcStability.crashes(row.id),
        safeMode: extra.safe_mode ?? null,
        safeStartAfter: SAFE_START_AFTER,
        newSinceGood: extra.last_good_addons ? suspects.map((s) => ({ ...s, name: prettyName(s.file) })) : null,
        preChange,
        idleChoices: IDLE_CHOICES,
        java: row.edition === "java",
        proxy: isProxy(row.software),
        backupsBusy: fastify.mcBackups.isBusy(row.id),
        spark: sparkInfo(row, dir),
        dir: fs.existsSync(dir),
      };
    } catch (err) { return fail(reply, err); }
  });

  fastify.put<Id & { Body: Record<string, unknown> }>("/api/minecraft/:id/stability", need("manage"), async (request, reply) => {
    try {
      const { row } = await load(request.params.id);
      const settings = await fastify.changes.track(request.user as { id: number; username?: string }, "mc_stability", String(row.id), () => fastify.mcStability.update(row.id, request.body ?? {}));
      return { success: true, message: "Ajustes guardados", settings };
    } catch (err) { return fail(reply, err); }
  });

  fastify.post<Id>("/api/minecraft/:id/stability/seen", need("view"), async (request, reply) => {
    try {
      await fastify.mcStability.markSeen(Number(request.params.id));
      return { success: true };
    } catch (err) { return fail(reply, err); }
  });

  fastify.delete<Id>("/api/minecraft/:id/stability/crashes", need("manage"), async (request, reply) => {
    try {
      await fastify.mcStability.clearCrashes(Number(request.params.id));
      return { success: true, message: "Historial borrado" };
    } catch (err) { return fail(reply, err); }
  });

  fastify.post<Id & { Body: { action?: string; files?: string[] } }>("/api/minecraft/:id/stability/safe-mode", need("manage"), async (request, reply) => {
    try {
      const { row, inst } = await load(request.params.id);
      const action = request.body?.action;
      if (action !== "enable" && action !== "delete" && action !== "keep") throw new StabilityError("Acción no válida");
      const files = Array.isArray(request.body?.files) ? request.body!.files!.map(String) : undefined;
      const left = await fastify.mcStability.resolveSafeMode(row.id, action, files);
      const msg = action === "enable" ? "Reactivado" : action === "delete" ? "Borrado" : "Listo: quedan desactivados";
      return { success: true, message: action === "enable" && inst.isRunning ? `${msg}: se usa al reiniciar` : msg, safeMode: left };
    } catch (err) { return fail(reply, err); }
  });

  fastify.post<Id>("/api/minecraft/:id/stability/safe-start", need("manage"), async (request, reply) => {
    try {
      const { row, inst } = await load(request.params.id);
      if (inst.isRunning) throw new StabilityError("Apaga el servidor primero", 409);
      const r = await fastify.mcStability.manualSafeStart(row.id);
      return { success: true, message: `Encendiendo sin ${r.join(", ")}` };
    } catch (err) { return fail(reply, err); }
  });

  // ── TPS en vivo (se mide solo cada minuto) ──────────────
  fastify.get<Id & { Querystring: { hours?: string } }>("/api/minecraft/:id/tps", need("view"), async (request, reply) => {
    try {
      const { row, dir } = await load(request.params.id);
      const hours = Math.max(1, Math.min(24, Number(request.query.hours) || 6));
      const spark = sparkInfo(row, dir);
      return {
        // Folia mide con su propio comando "tps": no necesita Spark
        spark: row.software === "folia" ? { ...spark, installed: true } : spark,
        latest: fastify.mcTps.latest(row.id),
        history: fastify.mcTps.historyOf(row.id, hours),
        summary: fastify.mcTps.summary(row.id, hours),
        hours,
      };
    } catch (err) { return fail(reply, err); }
  });

  // Última medición de cada servidor que el usuario puede ver (para las tarjetas)
  fastify.get("/api/minecraft/tps", { preHandler: [fastify.authenticate] }, async (request) => {
    const vis = await fastify.perms.visible(request.user as { id: number; role?: string }, "minecraft");
    const out: Record<number, unknown> = {};
    for (const id of fastify.minecraft.runningIds()) {
      if (vis !== "all" && !vis.has(id)) continue;
      const p = fastify.mcTps.latest(id);
      if (p) out[id] = p;
    }
    return { servers: out };
  });

  // ── Dónde hay demasiadas entidades ──────────────────────
  const entityReports = new Map<number, EntityReport>();
  fastify.get<Id>("/api/minecraft/:id/entities", need("view"), async (request, reply) => {
    try {
      const { row } = await load(request.params.id);
      return { supported: entityScanSupported(row.software), report: entityReports.get(row.id) ?? null };
    } catch (err) { return fail(reply, err); }
  });

  fastify.post<Id>("/api/minecraft/:id/entities", { ...need("operate"), config: { rateLimit: { max: 6, timeWindow: "1 minute" } } }, async (request, reply) => {
    try {
      const { row, dir, inst } = await load(request.params.id);
      if (!entityScanSupported(row.software)) throw new StabilityError("Contar entidades funciona en Paper y Purpur", 409);
      if (inst.status !== "online") throw new StabilityError("El servidor tiene que estar encendido", 409);
      const report = await scanEntities((c, t, o) => inst.capture(c, t, o), worldsOf(dir));
      if (!report.worlds.length) throw new StabilityError("El servidor no respondió al conteo (¿está terminando de encender?)", 502);
      entityReports.set(row.id, report);
      return { report };
    } catch (err) { return fail(reply, err); }
  });

  // ── Prueba de carga con bots ─────────────────────────────
  fastify.get<Id>("/api/minecraft/:id/load-test", need("view"), async (request, reply) => {
    try {
      const { row, dir } = await load(request.params.id);
      const running = fastify.mcLoad.running();
      return {
        tool: fastify.mcLoad.toolState(),
        report: fastify.mcLoad.report(row.id, dir),
        busy: running !== null && running !== row.id,
        limits: { bots: MAX_BOTS, minutes: MAX_MINUTES },
      };
    } catch (err) { return fail(reply, err); }
  });

  fastify.post<Id & { Body: { bots?: number; minutes?: number; spread?: boolean } }>("/api/minecraft/:id/load-test", { preHandler: [fastify.requireServer("minecraft", "owner")], config: { rateLimit: { max: 4, timeWindow: "1 minute" } } }, async (request, reply) => {
    try {
      const { row } = await load(request.params.id);
      const b = request.body ?? {};
      const report = await fastify.mcLoad.start(row.id, { bots: Number(b.bots) || 20, minutes: Number(b.minutes) || 5, spread: b.spread !== false });
      return { report };
    } catch (err) { return fail(reply, err); }
  });

  fastify.delete<Id>("/api/minecraft/:id/load-test", { preHandler: [fastify.requireServer("minecraft", "owner")] }, async (request, reply) => {
    try {
      const { row } = await load(request.params.id);
      await fastify.mcLoad.stop(row.id);
      return { ok: true };
    } catch (err) { return fail(reply, err); }
  });

  // La herramienta (mineflayer, ~550 MB) la instala o quita solo el admin
  fastify.post("/api/minecraft/load-test/tool", { preHandler: [fastify.requireAdmin] }, async (_request, reply) => {
    try { fastify.mcLoad.installTool(); return fastify.mcLoad.toolState(); } catch (err) { return fail(reply, err); }
  });
  fastify.delete("/api/minecraft/load-test/tool", { preHandler: [fastify.requireAdmin] }, async (_request, reply) => {
    try { fastify.mcLoad.removeTool(); return fastify.mcLoad.toolState(); } catch (err) { return fail(reply, err); }
  });

  // ── Buscador de lag ─────────────────────────────────────
  fastify.get<Id>("/api/minecraft/:id/lag", need("view"), async (request, reply) => {
    try {
      const { row, dir } = await load(request.params.id);
      return { spark: sparkInfo(row, dir), job: lagJobs.get(row.id) ?? null, seconds: PROFILE_SECONDS };
    } catch (err) { return fail(reply, err); }
  });

  fastify.post<Id>("/api/minecraft/:id/lag/now", { ...need("operate"), config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request, reply) => {
    try {
      const { row, dir, inst } = await load(request.params.id);
      if (!sparkInfo(row, dir).installed) throw new StabilityError("Este servidor no tiene Spark", 409);
      if (inst.status !== "online") throw new StabilityError("El servidor tiene que estar encendido", 409);
      const lines = await inst.capture("spark tps", isSparkLine, { timeoutMs: 6000, settleMs: 700 });
      if (!lines.length) throw new StabilityError("Spark no respondió (si recién lo instalaste, reinicia el servidor)", 502);
      const now = parseSparkTps(lines);
      fastify.mcTps.record(row.id, { at: Date.now(), tps: now.tps, mspt: now.msptMedian, msptMax: now.msptMax, players: inst.playerCount }, row.name);
      return { now };
    } catch (err) { return fail(reply, err); }
  });

  fastify.post<Id>("/api/minecraft/:id/lag/profile", { ...need("operate"), config: { rateLimit: { max: 5, timeWindow: "1 minute" } } }, async (request, reply) => {
    try {
      const { row, dir, inst } = await load(request.params.id);
      if (!sparkInfo(row, dir).installed) throw new StabilityError("Este servidor no tiene Spark", 409);
      if (inst.status !== "online") throw new StabilityError("El servidor tiene que estar encendido", 409);
      if (lagJobs.get(row.id)?.running) throw new StabilityError("Ya se está midiendo", 409);
      const job: LagJob = { running: true, startedAt: new Date().toISOString(), seconds: PROFILE_SECONDS, report: null, error: null };
      lagJobs.set(row.id, job);
      void (async () => {
        let file: string | null = null;
        const onLine = (m: { text: string }) => { file = profilePathFrom(cleanLine(m.text), dir) ?? file; };
        inst.on("console", onLine);
        // Que no se apague por inactividad mientras se mide
        fastify.mcStability.hold(row.id);
        try {
          const done = inst.waitForLine(/written to:.*\.sparkprofile|profiler is already|already (?:running|active)|There isn't an active profiler/i, (PROFILE_SECONDS + 90) * 1000);
          inst.sendCommand(`spark profiler start --timeout ${PROFILE_SECONDS} --save-to-file`);
          if (!(await done)) throw new Error("Spark no terminó a tiempo");
          await new Promise((r) => setTimeout(r, 300));
          if (!file) throw new Error("Spark no pudo medir (¿ya había otra medición corriendo?)");
          const raw = fs.readFileSync(file);
          job.report = parseProfile(raw);
        } catch (err) {
          job.error = (err as Error).message;
        } finally {
          inst.off("console", onLine);
          fastify.mcStability.unhold(row.id);
          if (file) fs.rmSync(file, { force: true });
          job.running = false;
        }
      })();
      return { success: true, job };
    } catch (err) { return fail(reply, err); }
  });

  fastify.post<Id>("/api/minecraft/:id/lag/install", { ...need("files"), config: { rateLimit: { max: 5, timeWindow: "1 minute" } } }, async (request, reply) => {
    try {
      const { row, dir, inst } = await load(request.params.id);
      const info = sparkInfo(row, dir);
      if (!info.supported) throw new StabilityError("Spark no está disponible para este tipo de servidor");
      if (info.installed) return { success: true, message: "Spark ya está instalado" };
      const r = await install(targetFor(row.software, row.version, dir), "modrinth", SPARK_PROJECT);
      for (const a of r.installed) inst.log(`[Panel] Instalado ${a.title} ${a.version} (${a.file})`);
      return { success: true, message: inst.isRunning ? "Spark instalado: reinicia el servidor para usarlo" : "Spark instalado", restart: inst.isRunning };
    } catch (err) { return fail(reply, err); }
  });

  // ── Historial de la consola ─────────────────────────────
  fastify.get<Id & { Querystring: { q?: string; limit?: string } }>("/api/minecraft/:id/console/history", need("operate"), async (request, reply) => {
    try {
      const limit = Math.max(1, Math.min(200, Number(request.query.limit) || 100));
      return { history: await fastify.mcStability.history(Number(request.params.id), String(request.query.q ?? ""), limit) };
    } catch (err) { return fail(reply, err); }
  });
}
