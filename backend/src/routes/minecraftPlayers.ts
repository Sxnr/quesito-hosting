// =========================================================
// JUGADORES de Minecraft
//   GET  /api/minecraft/:id/players               → lista (ver)
//   GET  /api/minecraft/:id/players/ping          → ping por jugador (ver, necesita spark)
//   GET  /api/minecraft/:id/players/groups        → grupos de LuckPerms (ver)
//   GET  /api/minecraft/:id/players/detail/:uuid  → estadísticas y datos (ver)
//   POST /api/minecraft/:id/players/:name/action  → modo de juego, tp, curar… (operar)
//   POST /api/minecraft/:id/players/list          → whitelist, OP, baneos (gestionar)
//   PUT  /api/minecraft/:id/players/whitelist     → activar la whitelist (gestionar)
//   POST /api/minecraft/:id/players/say           → mensaje a todos (operar)
//   PUT  /api/minecraft/:id/players/graves        → tumbas al morir (archivos)
//   GET  /api/minecraft/skin/:kind/:name          → skin (proxy con caché)
// =========================================================

import { atLeast, type Access } from "../services/permissions";
import path from "path";
import type { FastifyInstance, FastifyReply } from "fastify";
import { MC_CONFIG } from "../config/minecraft";
import type { MinecraftInstance } from "../minecraft/MinecraftInstance";
import {
  PlayersError, assertName, commandsFor, editListOffline, gravesProject, listCommand,
  luckpermsGroups, luckpermsPrimary, pings, playerDetail, readProperties, snapshot, worldSpawn, writeProperties,
  type ActionBody, type ListAction,
} from "../minecraft/players";
import { AddonError, install, listInstalled, removeAddon, targetFor } from "../minecraft/addons";

type Id = { Params: { id: string } };

const LIST_ACTIONS = new Set<ListAction>(["whitelist-add", "whitelist-remove", "op", "deop", "ban", "pardon", "ban-ip", "pardon-ip"]);

// Skins: se piden a mc-heads.net y se guardan un rato en memoria
const SKIN_TTL = 6 * 3600_000;
const skinCache = new Map<string, { at: number; type: string; body: Buffer }>();

export default async function minecraftPlayersRoutes(fastify: FastifyInstance) {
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
    if (e instanceof PlayersError || e instanceof AddonError) return reply.status(e.status).send({ error: "players", message: e.message });
    fastify.log.error(`Jugadores: ${e.message}`);
    return reply.status(500).send({ error: "players", message: e.message });
  };

  // Rangos de LuckPerms: se consultan a lo más cada minuto
  const groupCache = new Map<number, { at: number; key: string; map: Map<string, string> }>();
  const groupsFor = async (id: number, inst: MinecraftInstance, names: string[]) => {
    const key = names.slice().sort().join(",");
    const hit = groupCache.get(id);
    if (hit && hit.key === key && Date.now() - hit.at < 60_000) return hit.map;
    const map = await luckpermsPrimary(inst, names);
    groupCache.set(id, { at: Date.now(), key, map });
    return map;
  };

  const gravesInstalled = (software: string, version: string, dir: string) => {
    const proj = gravesProject(software);
    if (!proj) return { supported: false, installed: false, file: null as string | null };
    try {
      const t = targetFor(software, version, dir);
      const hit = listInstalled(t).find((a) => a.id === proj.id);
      return { supported: true, installed: !!hit, file: hit?.file ?? null };
    } catch { return { supported: false, installed: false, file: null }; }
  };

  fastify.get<Id>("/api/minecraft/:id/players", need("view"), async (request, reply) => {
    try {
      const { row, dir, inst, online } = await load(request.params.id);
      const base = snapshot(dir, inst, { software: row.software, version: row.version });
      let groups: Map<string, string> | undefined;
      if (online && inst && base.luckperms) {
        const names = base.players.filter((p) => p.online).map((p) => p.name);
        if (names.length) groups = await groupsFor(row.id, inst, names);
      }
      const snap = groups ? snapshot(dir, inst, { software: row.software, version: row.version, groups }) : base;
      const isAdmin = atLeast((request as { access?: Access }).access, "owner");
      const graves = gravesInstalled(row.software, row.version, dir);
      return {
        ...snap,
        online,
        graves: graves.installed,
        gravesSupported: graves.supported,
        players: snap.players.map((p) => (isAdmin ? p : { ...p, ip: null })),
        ipBans: isAdmin ? snap.ipBans : [],
      };
    } catch (err) { return fail(reply, err); }
  });

  fastify.get<Id>("/api/minecraft/:id/players/ping", need("view"), async (request, reply) => {
    try {
      const { row, dir, inst, online } = await load(request.params.id);
      const snap = snapshot(dir, inst, { software: row.software, version: row.version });
      if (!online || !inst) return { available: false, reason: "offline", pings: {} };
      if (!snap.spark) return { available: false, reason: "spark", pings: {} };
      return { available: true, pings: await pings(inst) };
    } catch (err) { return fail(reply, err); }
  });

  fastify.get<Id>("/api/minecraft/:id/players/groups", need("view"), async (request, reply) => {
    try {
      const { dir, inst, online, row } = await load(request.params.id);
      const snap = snapshot(dir, inst, { software: row.software, version: row.version });
      if (!snap.luckperms || !online || !inst) return { groups: [] };
      return { groups: await luckpermsGroups(inst) };
    } catch (err) { return fail(reply, err); }
  });

  fastify.get<{ Params: { id: string; uuid: string } }>("/api/minecraft/:id/players/detail/:uuid", need("view"), async (request, reply) => {
    try {
      const { dir } = await load(request.params.id);
      return playerDetail(dir, request.params.uuid);
    } catch (err) { return fail(reply, err); }
  });

  fastify.post<{ Params: { id: string; name: string }; Body: ActionBody }>(
    "/api/minecraft/:id/players/:name/action",
    { ...need("operate"), config: { rateLimit: { max: 120, timeWindow: "1 minute" } } },
    async (request, reply) => {
      try {
        const name = assertName(request.params.name);
        const body = request.body ?? ({} as ActionBody);
        // Cambiar el rango es gestión del servidor, no solo operarlo
        if (body.action === "group" && !(await fastify.perms.can(request.user, "minecraft", Number(request.params.id), "manage"))) {
          return reply.status(403).send({ error: "forbidden", message: "Cambiar rangos requiere el nivel Gestionar" });
        }
        const { dir, inst, online } = await load(request.params.id);
        if (!online || !inst) throw new PlayersError("El servidor tiene que estar encendido", 409);
        // Mundo recién creado: level.dat no existe hasta el primer guardado
        if (body.action === "tp-spawn" && !worldSpawn(dir)) {
          await inst.capture("save-all", (t) => /Saved the game|Saving is already turned on/i.test(t), { timeoutMs: 10_000, hide: false });
        }
        const { commands, message } = commandsFor(name, body, dir);
        for (const c of commands) inst.sendCommand(c);
        inst.log(`[Panel] ${request.user.username ?? "Panel"}: ${commands.join(" · ")}`);
        if (body.action === "group") groupCache.delete(Number(request.params.id));
        return { success: true, message };
      } catch (err) { return fail(reply, err); }
    },
  );

  fastify.post<Id & { Body: { action: ListAction; name: string; reason?: string; level?: number } }>(
    "/api/minecraft/:id/players/list", need("manage"), async (request, reply) => {
      try {
        const { action, reason, level } = request.body ?? ({} as never);
        if (!LIST_ACTIONS.has(action)) throw new PlayersError("Acción inválida");
        const raw = String(request.body?.name ?? "").trim();
        const isIp = action === "pardon-ip" || (action === "ban-ip" && !/^[.*]?[A-Za-z0-9_]{1,16}$/.test(raw));
        // Banear por IP muestra y guarda IPs: solo admin o dueño
        if ((action === "ban-ip" || action === "pardon-ip") && !atLeast((request as { access?: Access }).access, "owner")) {
          return reply.status(403).send({ error: "forbidden", message: "Solo el administrador o el dueño del servidor manejan baneos por IP" });
        }
        const name = isIp ? raw : assertName(raw);
        const { dir, inst, online } = await load(request.params.id);
        if (online && inst) {
          inst.sendCommand(listCommand(action, name, reason));
          inst.log(`[Panel] ${request.user.username ?? "Panel"}: ${action} ${name}`);
        } else {
          await editListOffline(dir, action, name, { reason, level, by: `Panel (${request.user.username ?? "admin"})` });
        }
        return { success: true, message: online ? "Listo" : "Guardado: se aplica al encender el servidor" };
      } catch (err) { return fail(reply, err); }
    },
  );

  fastify.put<Id & { Body: { enabled: boolean; enforce?: boolean } }>(
    "/api/minecraft/:id/players/whitelist", need("manage"), async (request, reply) => {
      try {
        const enabled = request.body?.enabled === true;
        const { row, dir, inst, online } = await load(request.params.id);
        const patch: Record<string, string> = { "white-list": String(enabled) };
        if (typeof request.body?.enforce === "boolean") patch["enforce-whitelist"] = String(request.body.enforce);
        if (online && inst) inst.sendCommand(`whitelist ${enabled ? "on" : "off"}`);
        writeProperties(dir, patch);
        await fastify.db.query(`UPDATE minecraft_instances SET properties = properties || $1::jsonb WHERE id = $2`, [JSON.stringify(patch), row.id]);
        return { success: true, message: enabled ? "Whitelist activada: solo entran los de la lista" : "Whitelist desactivada" };
      } catch (err) { return fail(reply, err); }
    },
  );

  fastify.post<Id & { Body: { text: string } }>("/api/minecraft/:id/players/say", need("operate"), async (request, reply) => {
    try {
      const text = String(request.body?.text ?? "").replace(/[\r\n\u0000-\u001f]/g, " ").trim().slice(0, 256);
      if (!text) throw new PlayersError("Escribe un mensaje");
      const { inst, online } = await load(request.params.id);
      if (!online || !inst) throw new PlayersError("El servidor tiene que estar encendido", 409);
      inst.sendCommand(`say ${text}`);
      return { success: true, message: "Mensaje enviado a todos" };
    } catch (err) { return fail(reply, err); }
  });

  fastify.put<Id & { Body: { enabled: boolean } }>("/api/minecraft/:id/players/graves", need("files"), async (request, reply) => {
    try {
      const { row, dir } = await load(request.params.id);
      const proj = gravesProject(row.software);
      if (!proj) throw new PlayersError("Este servidor no admite plugins ni mods. Cambia a Paper o Fabric para usar tumbas.");
      const t = targetFor(row.software, row.version, dir);
      const state = gravesInstalled(row.software, row.version, dir);
      if (request.body?.enabled) {
        if (!state.installed) await install(t, "modrinth", proj.id);
      } else if (state.file) {
        removeAddon(t, state.file);
      }
      return { success: true, message: `${proj.title} ${request.body?.enabled ? "instalado" : "quitado"}. Reinicia el servidor para aplicarlo.` };
    } catch (err) { return fail(reply, err); }
  });

  // Ajustes rápidos de la lista de jugadores
  fastify.get<Id>("/api/minecraft/:id/players/settings", need("view"), async (request, reply) => {
    try {
      const { dir } = await load(request.params.id);
      const p = readProperties(dir);
      return { maxPlayers: Number(p["max-players"]) || 20, onlineMode: p["online-mode"] !== "false" };
    } catch (err) { return fail(reply, err); }
  });

  fastify.get<{ Params: { kind: string; name: string } }>(
    "/api/minecraft/skin/:kind/:name",
    { preHandler: [fastify.authenticate], config: { rateLimit: { max: 300, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const kind = ["avatar", "body", "head", "player"].includes(request.params.kind) ? request.params.kind : "avatar";
      const name = request.params.name.replace(/^[.*]/, "");
      if (!/^[A-Za-z0-9_]{1,16}$|^[0-9a-f-]{32,36}$/i.test(name)) return reply.status(400).send({ error: "invalid" });
      const key = `${kind}/${name.toLowerCase()}`;
      let hit = skinCache.get(key);
      if (!hit || Date.now() - hit.at > SKIN_TTL) {
        try {
          const size = kind === "avatar" ? 64 : 160;
          const res = await fetch(`https://mc-heads.net/${kind}/${encodeURIComponent(name)}/${size}`, { signal: AbortSignal.timeout(8000) });
          if (!res.ok) throw new Error(String(res.status));
          const body = Buffer.from(await res.arrayBuffer());
          if (body.length > 512 * 1024) throw new Error("grande");
          hit = { at: Date.now(), type: res.headers.get("content-type")?.startsWith("image/") ? res.headers.get("content-type")! : "image/png", body };
          skinCache.set(key, hit);
          if (skinCache.size > 1000) skinCache.delete(skinCache.keys().next().value as string);
        } catch {
          if (!hit) return reply.status(404).send({ error: "skin" });
        }
      }
      return reply.header("Content-Type", hit.type).header("Cache-Control", "private, max-age=3600").send(hit.body);
    },
  );
}
