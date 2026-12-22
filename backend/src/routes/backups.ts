// =========================================================
// RUTAS — Backups y tareas programadas (Minecraft, Terraria, TeamSpeak y bots)
// ---------------------------------------------------------
//   /api/minecraft/..., /api/terraria/..., /api/teamspeak/... y
//   /api/bots/... con las mismas rutas
// =========================================================

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import fs from "fs";
import type { ScheduleRow, ScheduleService } from "../minecraft/scheduler";
import type { BackupRow, BackupScope } from "../minecraft/backups";
import { MC_CONFIG } from "../config/minecraft";
import { TR_CONFIG } from "../config/terraria";
import { TS_CONFIG } from "../config/teamspeak";
import { BOT_CONFIG } from "../config/bots";

type IdParams = { Params: { id: string } };

function fail(reply: FastifyReply, err: unknown, code = "error") {
  const e = err as Error & { statusCode?: number };
  return reply.status(e.statusCode || 500).send({ error: code, message: e.message });
}

// Lo que las rutas necesitan del servicio de backups de cada juego
interface Backups {
  list(id: number): Promise<BackupRow[]>;
  get(id: number): Promise<BackupRow | null>;
  create(id: number, o: { scope: BackupScope; note: string | null }): Promise<BackupRow>;
  restore(id: number, o: { safetyBackup: boolean }): Promise<void>;
  remove(id: number): Promise<void>;
  filePath(b: BackupRow): string;
  isBusy(id: number): boolean;
  lastResult(id: number): unknown;
  diskInfo(): unknown;
  runInBackground(id: number, op: "backup" | "restore", fn: () => Promise<string>): void;
}

interface GameBackups {
  game: "minecraft" | "terraria" | "teamspeak" | "bots";
  perm: "minecraft" | "terraria" | "teamspeak" | "bot"; // clave de permisos
  table: "minecraft" | "terraria" | "teamspeak" | "bot"; // prefijo de las tablas <x>_backups y <x>_schedules
  backups: Backups;
  schedules: ScheduleService;
  exists(id: number): Promise<boolean>;
  isRunning(id: number): boolean;
  dir: string;
}

export default async function backupRoutes(fastify: FastifyInstance) {
  register(fastify, {
    game: "minecraft",
    perm: "minecraft",
    table: "minecraft",
    backups: fastify.mcBackups,
    schedules: fastify.mcSchedules,
    exists: async (id) => !!(await fastify.minecraft.getInstance(id)),
    isRunning: (id) => fastify.minecraft.getInstance_mem(id).isRunning,
    dir: MC_CONFIG.backupsDir,
  });
  register(fastify, {
    game: "terraria",
    perm: "terraria",
    table: "terraria",
    backups: fastify.trBackups,
    schedules: fastify.trSchedules,
    exists: async (id) => !!(await fastify.terraria.get(id)),
    isRunning: (id) => fastify.terraria.mem(id).isRunning,
    dir: TR_CONFIG.backupsDir,
  });
  register(fastify, {
    game: "teamspeak",
    perm: "teamspeak",
    table: "teamspeak",
    backups: fastify.tsBackups,
    schedules: fastify.tsSchedules,
    exists: async (id) => !!(await fastify.teamspeak.get(id)),
    isRunning: (id) => fastify.teamspeak.mem(id).isRunning,
    dir: TS_CONFIG.backupsDir,
  });
  register(fastify, {
    game: "bots",
    perm: "bot",
    table: "bot",
    backups: fastify.botBackups,
    schedules: fastify.botSchedules,
    exists: async (id) => !!fastify.bots.getMeta(id),
    isRunning: (id) => fastify.bots.isRunning(id),
    dir: BOT_CONFIG.backupsDir,
  });
}

function register(fastify: FastifyInstance, g: GameBackups) {
  const { game, perm, table, backups, schedules } = g;
  const base = `/api/${game}`;
  // Todo lo de backups y tareas exige nivel "Gestionar" sobre el servidor.
  // Las rutas por backup/tarea buscan primero a qué servidor pertenecen.
  const lookup = (table: string, param: string) => async (request: FastifyRequest) => {
    const id = parseInt((request.params as Record<string, string>)[param] ?? "");
    if (isNaN(id)) return null;
    const { rows } = await fastify.db.query(`SELECT instance_id FROM ${table} WHERE id = $1`, [id]);
    return rows[0]?.instance_id ?? null;
  };
  const manage = { preHandler: [fastify.requireServer(perm, "manage")] };
  const manageBackup = { preHandler: [fastify.requireServer(perm, "manage", lookup(`${table}_backups`, "backupId"))] };
  const manageSchedule = { preHandler: [fastify.requireServer(perm, "manage", lookup(`${table}_schedules`, "scheduleId"))] };

  const instanceOr404 = async (idStr: string, reply: FastifyReply) => {
    const id = parseInt(idStr);
    if (isNaN(id)) { reply.status(400).send({ error: "invalid_id" }); return null; }
    if (!(await g.exists(id))) { reply.status(404).send({ error: "not_found" }); return null; }
    return id;
  };

  // ── Backups ───────────────────────────────────────────

  fastify.get<IdParams>(`${base}/:id/backups`, manage, async (request, reply) => {
    const id = await instanceOr404(request.params.id, reply);
    if (id === null) return;
    return {
      backups: await backups.list(id),
      busy: backups.isBusy(id),
      last: backups.lastResult(id),
      disk: backups.diskInfo(),
      dir: g.dir,
    };
  });

  // Crea un backup. Responde al terminar (los mundos grandes pueden tardar)
  fastify.post<IdParams & { Body: { scope?: "world" | "full"; note?: string } }>(
    `${base}/:id/backups`,
    manage,
    async (request, reply) => {
      const id = await instanceOr404(request.params.id, reply);
      if (id === null) return;
      const scope = request.body?.scope === "full" ? "full" : "world";
      const note = request.body?.note?.slice(0, 200) || null;
      try {
        backups.runInBackground(id, "backup", async () => {
          const b = await backups.create(id, { scope, note });
          return `Backup creado (${(Number(b.size_bytes) / 1024 / 1024).toFixed(1)} MB)`;
        });
        return reply.status(202).send({ success: true, started: true });
      } catch (err) {
        return fail(reply, err, "backup_error");
      }
    },
  );

  fastify.post<{ Params: { backupId: string }; Body: { safetyBackup?: boolean } }>(
    `${base}/backups/:backupId/restore`,
    manageBackup,
    async (request, reply) => {
      const backupId = parseInt(request.params.backupId);
      const b = await backups.get(backupId);
      if (!b) return reply.status(404).send({ error: "not_found" });
      if (g.isRunning(b.instance_id)) {
        return reply.status(409).send({ error: "running", message: "Apaga el servidor antes de restaurar" });
      }
      try {
        backups.runInBackground(b.instance_id, "restore", async () => {
          await backups.restore(backupId, { safetyBackup: request.body?.safetyBackup !== false });
          return `Backup restaurado. Ya puedes encender ${game === "bots" ? "el bot" : "el servidor"}.`;
        });
        return reply.status(202).send({ success: true, started: true });
      } catch (err) {
        return fail(reply, err, "restore_error");
      }
    },
  );

  // Verifica que el backup se pueda leer entero y no haya cambiado
  fastify.post<{ Params: { backupId: string } }>(
    `${base}/backups/:backupId/verify`,
    manageBackup,
    async (request, reply) => {
      try { return await fastify.backupGuard.verify(game, parseInt(request.params.backupId)); }
      catch (err) { return fail(reply, err, "verify_error"); }
    },
  );

  // Enlace de descarga de un solo uso (2 min): el navegador descarga
  // directo, sin cargar el archivo (que puede pesar GB) en memoria.
  fastify.post<{ Params: { backupId: string } }>(
    `${base}/backups/:backupId/download-link`,
    manageBackup,
    async (request, reply) => {
      const b = await backups.get(parseInt(request.params.backupId));
      if (!b) return reply.status(404).send({ error: "not_found" });
      const token = fastify.jwt.sign({ dl: `${game}-backup`, backupId: b.id } as never, { expiresIn: "2m" });
      return { url: `${base}/backups/${b.id}/download?t=${encodeURIComponent(token)}` };
    },
  );

  fastify.get<{ Params: { backupId: string }; Querystring: { t?: string } }>(
    `${base}/backups/:backupId/download`,
    async (request, reply) => {
      const backupId = parseInt(request.params.backupId);
      try {
        const p = fastify.jwt.verify<{ dl?: string; backupId?: number }>(request.query.t ?? "");
        if (p.dl !== `${game}-backup` || p.backupId !== backupId) throw new Error("bad");
      } catch {
        return reply.status(401).send({ error: "invalid_link", message: "El enlace expiró, vuelve a intentarlo" });
      }
      const b = await backups.get(backupId);
      if (!b) return reply.status(404).send({ error: "not_found" });
      const file = backups.filePath(b);
      if (!fs.existsSync(file)) return reply.status(404).send({ error: "file_missing" });
      reply.header("Content-Type", "application/gzip");
      reply.header("Content-Length", fs.statSync(file).size);
      reply.header("Content-Disposition", `attachment; filename="${b.file_name}"`);
      return reply.send(fs.createReadStream(file));
    },
  );

  fastify.delete<{ Params: { backupId: string } }>(
    `${base}/backups/:backupId`,
    manageBackup,
    async (request) => {
      await backups.remove(parseInt(request.params.backupId));
      return { success: true };
    },
  );

  // ── Tareas programadas ────────────────────────────────

  fastify.get<IdParams>(`${base}/:id/schedules`, manage, async (request, reply) => {
    const id = await instanceOr404(request.params.id, reply);
    if (id === null) return;
    return { schedules: await schedules.list(id), timezone: MC_CONFIG.timezone };
  });

  fastify.post<IdParams & { Body: Partial<ScheduleRow> }>(
    `${base}/:id/schedules`,
    manage,
    async (request, reply) => {
      const id = await instanceOr404(request.params.id, reply);
      if (id === null) return;
      try {
        return { success: true, schedule: await schedules.create(id, request.body ?? {}) };
      } catch (err) {
        return fail(reply, err, "schedule_error");
      }
    },
  );

  fastify.put<{ Params: { scheduleId: string }; Body: Partial<ScheduleRow> }>(
    `${base}/schedules/:scheduleId`,
    manageSchedule,
    async (request, reply) => {
      try {
        const body = { ...(request.body ?? {}) };
        delete (body as Partial<ScheduleRow>).instance_id;
        return {
          success: true,
          schedule: await schedules.update(parseInt(request.params.scheduleId), body),
        };
      } catch (err) {
        return fail(reply, err, "schedule_error");
      }
    },
  );

  fastify.delete<{ Params: { scheduleId: string } }>(
    `${base}/schedules/:scheduleId`,
    manageSchedule,
    async (request) => {
      await schedules.remove(parseInt(request.params.scheduleId));
      return { success: true };
    },
  );

  fastify.post<{ Params: { scheduleId: string } }>(
    `${base}/schedules/:scheduleId/run`,
    manageSchedule,
    async (request, reply) => {
      try {
        await schedules.runNow(parseInt(request.params.scheduleId));
        return { success: true, message: "Tarea en ejecución" };
      } catch (err) {
        return fail(reply, err, "schedule_error");
      }
    },
  );
}
