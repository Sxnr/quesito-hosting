// =========================================================
// ADMINISTRAR un servidor de Minecraft (pestaña "Administrar")
//   POST   /api/minecraft/:id/clone             → copiar (admin)
//   GET    /api/minecraft/:id/version/check     → ¿es seguro cambiar? (ver)
//   PUT    /api/minecraft/:id/version           → cambiar versión/software (admin)
//   PUT    /api/minecraft/:id/expiry            → temporal: alargar o volver permanente (admin)
//   GET    /api/minecraft/:id/seasons           → temporadas guardadas (ver)
//   POST   /api/minecraft/:id/seasons           → nueva temporada (gestionar)
//   POST   /api/minecraft/:id/seasons/:sid/restore → volver a una (gestionar)
//   DELETE /api/minecraft/:id/seasons/:sid      → borrar una (gestionar)
// =========================================================

import path from "path";
import type { FastifyInstance, FastifyReply } from "fastify";
import { MC_CONFIG } from "../config/minecraft";
import { PlayersError } from "../minecraft/players";
import fs from "fs";
import { applyEventMode, restoreEventMode, eventStatus, anyEventActive, BACKUP_DIR } from "../minecraft/eventMode";
import { priv } from "../services/hostHealth";
import { foliaCheck, FOLIA_FAMILY } from "../minecraft/folia";
import { archiveSeason, checkVersionChange, deleteSeason, listSeasons, restoreSeason } from "../minecraft/manage";

type Id = { Params: { id: string } };
type Sid = { Params: { id: string; sid: string } };

const MAX_HOURS = 24 * 30;

// Horas → fecha (null = permanente)
export function expiryFrom(hours: unknown): Date | null {
  if (hours === null || hours === undefined || hours === "" || hours === 0) return null;
  const h = Number(hours);
  if (!Number.isFinite(h) || h < 0.5 || h > MAX_HOURS) throw new PlayersError(`La duración tiene que ser entre 30 minutos y ${MAX_HOURS / 24} días`);
  return new Date(Date.now() + h * 3600_000);
}

export default async function minecraftManageRoutes(fastify: FastifyInstance) {
  const need = (lvl: "view" | "manage") => ({ preHandler: [fastify.requireServer("minecraft", lvl)] });

  const fail = (reply: FastifyReply, err: unknown) => {
    const e = err as Error & { statusCode?: number };
    if (e instanceof PlayersError) return reply.status(e.status).send({ error: "manage", message: e.message });
    fastify.log.error(`Administrar: ${e.message}`);
    return reply.status(e.statusCode || 500).send({ error: "manage", message: e.message });
  };

  const load = async (id: string) => {
    const row = await fastify.minecraft.getInstance(Number(id));
    if (!row) throw new PlayersError("Servidor no encontrado", 404);
    let running = false;
    try { running = fastify.minecraft.getInstance_mem(row.id).isRunning; } catch { /* no cargado */ }
    return { row, dir: path.join(MC_CONFIG.serversDir, row.folder_name), running };
  };

  // ── ¿Funcionan los plugins en Folia? ────────────────────
  fastify.get<Id>("/api/minecraft/:id/folia-check", need("view"), async (request, reply) => {
    try {
      const { row, dir } = await load(request.params.id);
      if (row.edition !== "java" || !FOLIA_FAMILY.includes(row.software)) return { supported: false };
      return { supported: true, software: row.software, ...foliaCheck(dir) };
    } catch (err) { return fail(reply, err); }
  });

  // ── Modo evento (muchos jugadores) ──────────────────────
  const GOV = "/sys/devices/system/cpu/cpu0/cpufreq/scaling_governor";
  fastify.get<Id>("/api/minecraft/:id/event-mode", need("view"), async (request, reply) => {
    try {
      const { row, dir } = await load(request.params.id);
      let governor: string | null = null;
      try { governor = fs.readFileSync(GOV, "utf8").trim(); } catch { /* sin cpufreq */ }
      return { ...eventStatus(dir, row.software), software: row.software, governor };
    } catch (err) { return fail(reply, err); }
  });

  fastify.post<Id & { Body: { maxPlayers?: number | null } }>("/api/minecraft/:id/event-mode", need("manage"), async (request, reply) => {
    try {
      const { row, dir, running } = await load(request.params.id);
      if (row.edition !== "java") throw new PlayersError("El modo evento es para servidores Java");
      const max = request.body?.maxPlayers;
      if (max !== undefined && max !== null && (!Number.isInteger(max) || max < 1 || max > 1000)) throw new PlayersError("Jugadores máximos: entre 1 y 1000");
      const wasActive = eventStatus(dir, row.software).active;
      const st = applyEventMode(dir, row.software, { maxPlayers: max ?? null });
      // La CPU a todo lo que da (solo el admin: afecta a todo el equipo)
      let cpu = false;
      if ((request.user as { role?: string }).role === "admin") {
        try {
          const before = fs.readFileSync(GOV, "utf8").trim();
          if (before !== "performance") {
            if (!wasActive) fs.writeFileSync(path.join(dir, BACKUP_DIR, "governor"), before);
            await priv(["cpu-governor", "performance"], 30_000);
          }
          cpu = true;
        } catch { /* sin cpufreq o sin helper: no pasa nada */ }
      }
      return { success: true, ...st, cpu, restart: running };
    } catch (err) { return fail(reply, err); }
  });

  fastify.delete<Id>("/api/minecraft/:id/event-mode", need("manage"), async (request, reply) => {
    try {
      const { row, dir, running } = await load(request.params.id);
      let governor: string | null = null;
      try { governor = fs.readFileSync(path.join(dir, BACKUP_DIR, "governor"), "utf8").trim() || null; } catch { /* no se cambió */ }
      const st = restoreEventMode(dir, row.software);
      // La CPU vuelve a como estaba si ya no queda ningún evento
      if (governor && /^[a-z]+$/.test(governor) && !anyEventActive(MC_CONFIG.serversDir)) {
        await priv(["cpu-governor", governor], 30_000).catch(() => {});
      }
      return { success: true, ...st, restart: running };
    } catch (err) { return fail(reply, err); }
  });

  fastify.post<Id & { Body: { name: string; withWorld?: boolean; hours?: number | null } }>(
    "/api/minecraft/:id/clone", { preHandler: [fastify.requireAdmin] }, async (request, reply) => {
      try {
        const expiresAt = expiryFrom(request.body?.hours);
        const copy = await fastify.minecraft.cloneInstance(Number(request.params.id), {
          name: String(request.body?.name ?? ""),
          withWorld: request.body?.withWorld !== false,
          expiresAt,
          createdBy: (request.user as { id: number }).id,
        });
        return { success: true, message: `Copia "${copy.name}" creada`, instance: copy };
      } catch (err) { return fail(reply, err); }
    },
  );

  fastify.get<Id & { Querystring: { software: string; version: string } }>(
    "/api/minecraft/:id/version/check", need("view"), async (request, reply) => {
      try {
        const { row } = await load(request.params.id);
        return checkVersionChange(row, { software: String(request.query.software ?? ""), version: String(request.query.version ?? "") });
      } catch (err) { return fail(reply, err); }
    },
  );

  fastify.put<Id & { Body: { software: string; version: string; backup?: boolean; force?: boolean } }>(
    "/api/minecraft/:id/version", { preHandler: [fastify.requireServer("minecraft", "owner")] }, async (request, reply) => {
      try {
        const id = Number(request.params.id);
        const { row, running } = await load(request.params.id);
        if (running) throw new PlayersError("Apaga el servidor antes de cambiar la versión", 409);
        const to = { software: String(request.body?.software ?? row.software), version: String(request.body?.version ?? ""), force: request.body?.force === true };
        const check = checkVersionChange(row, to);
        if (!check.ok) throw new PlayersError(check.error ?? "Cambio no permitido");
        if (check.downgrade && !to.force) throw new PlayersError("Bajar de versión puede romper el mundo: confírmalo si de verdad quieres hacerlo", 409);
        // Backup antes del cambio (opcional)
        // (si se marcó, o si el servidor tiene "backup antes de cambios")
        await fastify.mcStability.preChange(id, "full", `Antes de pasar de ${row.software} ${row.version} a ${to.software} ${to.version}`,
          typeof request.body?.backup === "boolean" ? request.body.backup : undefined);
        const res = await fastify.minecraft.changeVersion(id, to);
        return { success: true, message: `Listo: ahora es ${to.software} ${to.version}. Se descarga solo y se usa al encender.`, warnings: res.warnings };
      } catch (err) { return fail(reply, err); }
    },
  );

  fastify.put<Id & { Body: { hours: number | null } }>("/api/minecraft/:id/expiry", { preHandler: [fastify.requireServer("minecraft", "owner")] }, async (request, reply) => {
    try {
      await load(request.params.id);
      const at = expiryFrom(request.body?.hours);
      await fastify.minecraft.setExpiry(Number(request.params.id), at);
      return { success: true, message: at ? "Duración actualizada" : "Ahora es permanente (ya no se borra solo)", expires_at: at };
    } catch (err) { return fail(reply, err); }
  });

  // ── Temporadas ──────────────────────────────────────────

  fastify.get<Id>("/api/minecraft/:id/seasons", need("view"), async (request, reply) => {
    try {
      const { dir } = await load(request.params.id);
      return { seasons: listSeasons(dir) };
    } catch (err) { return fail(reply, err); }
  });

  fastify.post<Id & { Body: { name: string; seed?: string } }>("/api/minecraft/:id/seasons", need("manage"), async (request, reply) => {
    try {
      const { row, dir, running } = await load(request.params.id);
      if (running) throw new PlayersError("Apaga el servidor para empezar una temporada nueva", 409);
      const season = archiveSeason(dir, { name: String(request.body?.name ?? ""), version: row.version, newSeed: request.body?.seed || undefined });
      return { success: true, message: `"${season.name}" guardada. Al encender se crea un mundo nuevo.`, season };
    } catch (err) { return fail(reply, err); }
  });

  fastify.post<Sid>("/api/minecraft/:id/seasons/:sid/restore", need("manage"), async (request, reply) => {
    try {
      const { row, dir, running } = await load(request.params.id);
      if (running) throw new PlayersError("Apaga el servidor para cambiar de temporada", 409);
      const { saved } = restoreSeason(dir, request.params.sid, row.version);
      return { success: true, message: saved ? `Listo. El mundo que había quedó guardado como "${saved.name}".` : "Listo: temporada recuperada" };
    } catch (err) { return fail(reply, err); }
  });

  fastify.delete<Sid>("/api/minecraft/:id/seasons/:sid", need("manage"), async (request, reply) => {
    try {
      const { dir } = await load(request.params.id);
      deleteSeason(dir, request.params.sid);
      return { success: true, message: "Temporada borrada" };
    } catch (err) { return fail(reply, err); }
  });
}
