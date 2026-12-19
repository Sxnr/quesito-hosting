// =========================================================
// MUNDO de Minecraft (pestaña "Mundo")
//   GET    /api/minecraft/:id/world                 → todo junto (ver)
//   PUT    /api/minecraft/:id/world                 → hora, clima, reglas, borde… (operar)
//   PUT    /api/minecraft/:id/world/motd            → texto de la lista de servidores (gestionar)
//   GET    /api/minecraft/:id/world/icon            → ícono actual (ver)
//   PUT    /api/minecraft/:id/world/icon            → subir ícono 64×64 (gestionar)
//   DELETE /api/minecraft/:id/world/icon            → quitar ícono (gestionar)
//   PUT    /api/minecraft/:id/world/welcome         → bienvenida y reglas (gestionar)
//   GET    /api/minecraft/:id/world/pregen          → avance del pre-generado (ver)
//   POST   /api/minecraft/:id/world/pregen/install  → instalar Chunky (archivos)
//   POST   /api/minecraft/:id/world/pregen          → empezar (gestionar)
//   POST   /api/minecraft/:id/world/pregen/control  → pausar / seguir / cancelar (gestionar)
// =========================================================

import fs from "fs";
import path from "path";
import type { FastifyInstance, FastifyReply } from "fastify";
import { MC_CONFIG } from "../config/minecraft";
import type { MinecraftInstance } from "../minecraft/MinecraftInstance";
import { PlayersError, readProperties, writeProperties } from "../minecraft/players";
import { DIFFICULTIES, applyChange, worldFromDisk, worldLive, type WorldChange } from "../minecraft/world";
import {
  iconPath, normalizeMotd, normalizeWelcome, readMotd, readWelcome, writeIcon, writeMotd, writeWelcome, type Welcome,
} from "../minecraft/branding";
import {
  CHUNKY_PROJECT, chunkyInstalled, controlPregen, estimateChunks, pregenStates, refreshProgress, startPregen, tuneChunky, worldName,
  type PregenRequest,
} from "../minecraft/pregen";
import { AddonError, install, targetFor } from "../minecraft/addons";

type Id = { Params: { id: string } };

export default async function minecraftWorldRoutes(fastify: FastifyInstance) {
  const need = (lvl: "view" | "operate" | "manage" | "files") => ({ preHandler: [fastify.requireServer("minecraft", lvl)] });

  const load = async (id: string) => {
    const row = await fastify.minecraft.getInstance(Number(id));
    if (!row) throw new PlayersError("Servidor no encontrado", 404);
    const dir = path.join(MC_CONFIG.serversDir, row.folder_name);
    let inst: MinecraftInstance | null = null;
    try { inst = fastify.minecraft.getInstance_mem(row.id); } catch { /* no cargado */ }
    return { row, dir, inst, online: inst?.status === "online" };
  };

  const fail = (reply: FastifyReply, err: unknown) => {
    const e = err as Error;
    if (e instanceof PlayersError || e instanceof AddonError) return reply.status(e.status).send({ error: "world", message: e.message });
    fastify.log.error(`Mundo: ${e.message}`);
    return reply.status(500).send({ error: "world", message: e.message });
  };

  const saveProps = async (rowId: number, dir: string, patch: Record<string, string>) => {
    writeProperties(dir, patch);
    await fastify.db.query(`UPDATE minecraft_instances SET properties = properties || $1::jsonb WHERE id = $2`, [JSON.stringify(patch), rowId]);
  };

  const pregenInfo = (row: { id: number; software: string; version: string }, dir: string) => {
    let kind: "plugin" | "mod" | null = null;
    try { kind = targetFor(row.software, row.version, dir).kind; } catch { /* vanilla u otro */ }
    return {
      supported: kind !== null,
      installed: kind !== null && chunkyInstalled(dir),
      worlds: kind ? { overworld: worldName(dir, kind, "overworld"), nether: worldName(dir, kind, "nether"), end: worldName(dir, kind, "end") } : null,
      tasks: pregenStates(row.id),
    };
  };

  fastify.get<Id>("/api/minecraft/:id/world", need("view"), async (request, reply) => {
    try {
      const { row, dir, inst, online } = await load(request.params.id);
      const props = readProperties(dir);
      let world = worldFromDisk(dir, { version: row.version, properties: props });
      if (online && inst) world = await worldLive(inst, world);
      return {
        world,
        motd: readMotd(dir),
        maxPlayers: Number(props["max-players"] ?? 20),
        hasIcon: fs.existsSync(iconPath(dir)),
        welcome: readWelcome(dir),
        pregen: pregenInfo(row, dir),
        running: !!inst?.isRunning,
      };
    } catch (err) { return fail(reply, err); }
  });

  fastify.put<Id & { Body: WorldChange }>("/api/minecraft/:id/world", need("operate"), async (request, reply) => {
    try {
      const change = request.body ?? {};
      const { row, dir, inst, online } = await load(request.params.id);
      // La dificultad también se guarda para el próximo arranque
      if (change.difficulty) {
        if (!(DIFFICULTIES as readonly string[]).includes(change.difficulty)) throw new PlayersError("Dificultad inválida");
        await saveProps(row.id, dir, { difficulty: change.difficulty });
        if (!online || !inst) return { success: true, message: "Dificultad guardada: se aplica al encender" };
      }
      if (!online || !inst) throw new PlayersError("Enciende el servidor para cambiar esto", 409);
      const res = await applyChange(inst, change, row.version);
      return { success: true, message: res.message };
    } catch (err) { return fail(reply, err); }
  });

  fastify.put<Id & { Body: { motd: string } }>("/api/minecraft/:id/world/motd", need("manage"), async (request, reply) => {
    try {
      const motd = normalizeMotd(request.body?.motd);
      const { row, dir, inst } = await load(request.params.id);
      const encoded = writeMotd(dir, motd);
      await fastify.db.query(`UPDATE minecraft_instances SET properties = properties || $1::jsonb WHERE id = $2`, [JSON.stringify({ motd: encoded }), row.id]);
      return { success: true, message: inst?.isRunning ? "MOTD guardado: se ve después de reiniciar" : "MOTD guardado", motd };
    } catch (err) { return fail(reply, err); }
  });

  fastify.get<Id>("/api/minecraft/:id/world/icon", need("view"), async (request, reply) => {
    try {
      const { dir } = await load(request.params.id);
      const file = iconPath(dir);
      if (!fs.existsSync(file)) return reply.status(404).send({ error: "world", message: "Sin ícono" });
      reply.header("Cache-Control", "no-store");
      return reply.type("image/png").send(fs.readFileSync(file));
    } catch (err) { return fail(reply, err); }
  });

  fastify.put<Id & { Body: { png: string } }>("/api/minecraft/:id/world/icon", { ...need("manage"), bodyLimit: 512 * 1024 }, async (request, reply) => {
    try {
      const b64 = String(request.body?.png ?? "").replace(/^data:image\/png;base64,/, "");
      if (!/^[A-Za-z0-9+/=]+$/.test(b64)) throw new PlayersError("Imagen inválida");
      const { dir, inst } = await load(request.params.id);
      writeIcon(dir, Buffer.from(b64, "base64"));
      return { success: true, message: inst?.isRunning ? "Ícono guardado: se ve después de reiniciar" : "Ícono guardado" };
    } catch (err) { return fail(reply, err); }
  });

  fastify.delete<Id>("/api/minecraft/:id/world/icon", need("manage"), async (request, reply) => {
    try {
      const { dir } = await load(request.params.id);
      fs.rmSync(iconPath(dir), { force: true });
      return { success: true, message: "Ícono quitado" };
    } catch (err) { return fail(reply, err); }
  });

  fastify.put<Id & { Body: Partial<Welcome> }>("/api/minecraft/:id/world/welcome", need("manage"), async (request, reply) => {
    try {
      const w = normalizeWelcome(request.body ?? {});
      const { dir } = await load(request.params.id);
      writeWelcome(dir, w);
      return { success: true, message: w.enabled ? "Bienvenida activada" : "Bienvenida guardada (desactivada)", welcome: w };
    } catch (err) { return fail(reply, err); }
  });

  // ── Pre-generar ─────────────────────────────────────────

  fastify.get<Id>("/api/minecraft/:id/world/pregen", need("view"), async (request, reply) => {
    try {
      const { row, dir, inst, online } = await load(request.params.id);
      if (online && inst && chunkyInstalled(dir)) await refreshProgress(inst);
      return pregenInfo(row, dir);
    } catch (err) { return fail(reply, err); }
  });

  fastify.post<Id>("/api/minecraft/:id/world/pregen/install", need("files"), async (request, reply) => {
    try {
      const { row, dir, inst } = await load(request.params.id);
      const t = targetFor(row.software, row.version, dir);
      if (chunkyInstalled(dir)) return { success: true, message: "Chunky ya estaba instalado" };
      await install(t, "modrinth", CHUNKY_PROJECT);
      tuneChunky(dir, t.kind);
      return { success: true, message: inst?.isRunning ? "Chunky instalado: reinicia el servidor para activarlo" : "Chunky instalado" };
    } catch (err) { return fail(reply, err); }
  });

  fastify.post<Id & { Body: PregenRequest }>("/api/minecraft/:id/world/pregen", need("manage"), async (request, reply) => {
    try {
      const { row, dir, inst, online } = await load(request.params.id);
      if (!online || !inst) throw new PlayersError("Enciende el servidor para pre-generar", 409);
      const info = pregenInfo(row, dir);
      if (!info.installed || !info.worlds) throw new PlayersError("Primero instala Chunky");
      const body = request.body ?? ({} as PregenRequest);
      const world = info.worlds[body.dimension];
      if (!world) throw new PlayersError("Dimensión inválida");
      const kind = targetFor(row.software, row.version, dir).kind;
      const res = await startPregen(inst, world, body, { reload: tuneChunky(dir, kind) });
      if (!res.ok) return reply.status(409).send({ error: "world", reason: res.reason, message: res.message });
      return { success: true, message: res.message, chunks: estimateChunks(body.shape, Number(body.radius)) };
    } catch (err) { return fail(reply, err); }
  });

  fastify.post<Id & { Body: { action: "pause" | "continue" | "cancel" | "confirm" } }>(
    "/api/minecraft/:id/world/pregen/control", need("manage"), async (request, reply) => {
      try {
        const { inst, online } = await load(request.params.id);
        if (!online || !inst) throw new PlayersError("Enciende el servidor primero", 409);
        await controlPregen(inst, request.body?.action);
        const msg = { pause: "Pre-generado en pausa", continue: "Pre-generado reanudado", cancel: "Pre-generado cancelado", confirm: "Confirmado" };
        return { success: true, message: msg[request.body.action] };
      } catch (err) { return fail(reply, err); }
    },
  );
}
