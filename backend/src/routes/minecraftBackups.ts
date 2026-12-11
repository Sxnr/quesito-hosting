// =========================================================
// RUTAS — Backups y tareas programadas de Minecraft
// =========================================================

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import fs from "fs";
import type { ScheduleRow } from "../minecraft/scheduler";
import { MC_CONFIG } from "../config/minecraft";

type IdParams = { Params: { id: string } };

function fail(reply: FastifyReply, err: unknown, code = "error") {
  const e = err as Error & { statusCode?: number };
  return reply.status(e.statusCode || 500).send({ error: code, message: e.message });
}

export default async function minecraftBackupRoutes(fastify: FastifyInstance) {
  // Todo lo de backups y tareas exige nivel "Gestionar" sobre el servidor.
  // Las rutas por backup/tarea buscan primero a qué servidor pertenecen.
  const lookup = (table: string, param: string) => async (request: FastifyRequest) => {
    const id = parseInt((request.params as Record<string, string>)[param] ?? "");
    if (isNaN(id)) return null;
    const { rows } = await fastify.db.query(`SELECT instance_id FROM ${table} WHERE id = $1`, [id]);
    return rows[0]?.instance_id ?? null;
  };
  const manage = { preHandler: [fastify.requireServer("minecraft", "manage")] };
  const manageBackup = { preHandler: [fastify.requireServer("minecraft", "manage", lookup("minecraft_backups", "backupId"))] };
  const manageSchedule = { preHandler: [fastify.requireServer("minecraft", "manage", lookup("minecraft_schedules", "scheduleId"))] };

  const instanceOr404 = async (idStr: string, reply: FastifyReply) => {
    const id = parseInt(idStr);
    if (isNaN(id)) { reply.status(400).send({ error: "invalid_id" }); return null; }
    const row = await fastify.minecraft.getInstance(id);
    if (!row) { reply.status(404).send({ error: "not_found" }); return null; }
    return id;
  };

  // ── Backups ───────────────────────────────────────────

  fastify.get<IdParams>("/api/minecraft/:id/backups", manage, async (request, reply) => {
    const id = await instanceOr404(request.params.id, reply);
    if (id === null) return;
    return {
      backups: await fastify.mcBackups.list(id),
      busy: fastify.mcBackups.isBusy(id),
      last: fastify.mcBackups.lastResult(id),
      disk: fastify.mcBackups.diskInfo(),
      dir: MC_CONFIG.backupsDir,
    };
  });

  // Crea un backup. Responde al terminar (los mundos grandes pueden tardar)
  fastify.post<IdParams & { Body: { scope?: "world" | "full"; note?: string } }>(
    "/api/minecraft/:id/backups",
    manage,
    async (request, reply) => {
      const id = await instanceOr404(request.params.id, reply);
      if (id === null) return;
      const scope = request.body?.scope === "full" ? "full" : "world";
      const note = request.body?.note?.slice(0, 200) || null;
      try {
        fastify.mcBackups.runInBackground(id, "backup", async () => {
          const b = await fastify.mcBackups.create(id, { scope, note });
          return `Backup creado (${(Number(b.size_bytes) / 1024 / 1024).toFixed(1)} MB)`;
        });
        return reply.status(202).send({ success: true, started: true });
      } catch (err) {
        return fail(reply, err, "backup_error");
      }
    },
  );

  fastify.post<{ Params: { backupId: string }; Body: { safetyBackup?: boolean } }>(
    "/api/minecraft/backups/:backupId/restore",
    manageBackup,
    async (request, reply) => {
      const backupId = parseInt(request.params.backupId);
      const b = await fastify.mcBackups.get(backupId);
      if (!b) return reply.status(404).send({ error: "not_found" });
      if (fastify.minecraft.getInstance_mem(b.instance_id).isRunning) {
        return reply.status(409).send({ error: "running", message: "Apaga el servidor antes de restaurar" });
      }
      try {
        fastify.mcBackups.runInBackground(b.instance_id, "restore", async () => {
          await fastify.mcBackups.restore(backupId, { safetyBackup: request.body?.safetyBackup !== false });
          return "Backup restaurado. Ya puedes encender el servidor.";
        });
        return reply.status(202).send({ success: true, started: true });
      } catch (err) {
        return fail(reply, err, "restore_error");
      }
    },
  );

  // Enlace de descarga de un solo uso (2 min): el navegador descarga
  // directo, sin cargar el archivo (que puede pesar GB) en memoria.
  fastify.post<{ Params: { backupId: string } }>(
    "/api/minecraft/backups/:backupId/download-link",
    manageBackup,
    async (request, reply) => {
      const b = await fastify.mcBackups.get(parseInt(request.params.backupId));
      if (!b) return reply.status(404).send({ error: "not_found" });
      const token = fastify.jwt.sign({ dl: "mc-backup", backupId: b.id } as never, { expiresIn: "2m" });
      return { url: `/api/minecraft/backups/${b.id}/download?t=${encodeURIComponent(token)}` };
    },
  );

  fastify.get<{ Params: { backupId: string }; Querystring: { t?: string } }>(
    "/api/minecraft/backups/:backupId/download",
    async (request, reply) => {
      const backupId = parseInt(request.params.backupId);
      try {
        const p = fastify.jwt.verify<{ dl?: string; backupId?: number }>(request.query.t ?? "");
        if (p.dl !== "mc-backup" || p.backupId !== backupId) throw new Error("bad");
      } catch {
        return reply.status(401).send({ error: "invalid_link", message: "El enlace expiró, vuelve a intentarlo" });
      }
      const b = await fastify.mcBackups.get(backupId);
      if (!b) return reply.status(404).send({ error: "not_found" });
      const file = fastify.mcBackups.filePath(b);
      if (!fs.existsSync(file)) return reply.status(404).send({ error: "file_missing" });
      reply.header("Content-Type", "application/gzip");
      reply.header("Content-Length", fs.statSync(file).size);
      reply.header("Content-Disposition", `attachment; filename="${b.file_name}"`);
      return reply.send(fs.createReadStream(file));
    },
  );

  fastify.delete<{ Params: { backupId: string } }>(
    "/api/minecraft/backups/:backupId",
    manageBackup,
    async (request) => {
      await fastify.mcBackups.remove(parseInt(request.params.backupId));
      return { success: true };
    },
  );

  // ── Tareas programadas ────────────────────────────────

  fastify.get<IdParams>("/api/minecraft/:id/schedules", manage, async (request, reply) => {
    const id = await instanceOr404(request.params.id, reply);
    if (id === null) return;
    return { schedules: await fastify.mcSchedules.list(id), timezone: MC_CONFIG.timezone };
  });

  fastify.post<IdParams & { Body: Partial<ScheduleRow> }>(
    "/api/minecraft/:id/schedules",
    manage,
    async (request, reply) => {
      const id = await instanceOr404(request.params.id, reply);
      if (id === null) return;
      try {
        return { success: true, schedule: await fastify.mcSchedules.create(id, request.body ?? {}) };
      } catch (err) {
        return fail(reply, err, "schedule_error");
      }
    },
  );

  fastify.put<{ Params: { scheduleId: string }; Body: Partial<ScheduleRow> }>(
    "/api/minecraft/schedules/:scheduleId",
    manageSchedule,
    async (request, reply) => {
      try {
        const body = { ...(request.body ?? {}) };
        delete (body as Partial<ScheduleRow>).instance_id;
        return {
          success: true,
          schedule: await fastify.mcSchedules.update(parseInt(request.params.scheduleId), body),
        };
      } catch (err) {
        return fail(reply, err, "schedule_error");
      }
    },
  );

  fastify.delete<{ Params: { scheduleId: string } }>(
    "/api/minecraft/schedules/:scheduleId",
    manageSchedule,
    async (request) => {
      await fastify.mcSchedules.remove(parseInt(request.params.scheduleId));
      return { success: true };
    },
  );

  fastify.post<{ Params: { scheduleId: string } }>(
    "/api/minecraft/schedules/:scheduleId/run",
    manageSchedule,
    async (request, reply) => {
      try {
        await fastify.mcSchedules.runNow(parseInt(request.params.scheduleId));
        return { success: true, message: "Tarea en ejecución" };
      } catch (err) {
        return fail(reply, err, "schedule_error");
      }
    },
  );
}
