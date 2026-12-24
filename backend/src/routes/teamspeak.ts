// =========================================================
// RUTAS — Servidores de voz TeamSpeak
// =========================================================

import type { FastifyInstance, FastifyReply } from "fastify";
import { TS_CONFIG } from "../config/teamspeak";
import type { Access, Level } from "../services/permissions";

type Id = { Params: { id: string } };

function fail(reply: FastifyReply, err: unknown, code = "error") {
  const e = err as Error & { statusCode?: number; id?: number };
  // Errores de ServerQuery (id ≠ 0) son del usuario, no del panel
  const status = e.statusCode || (e.id ? 400 : 500);
  return reply.status(status).send({ error: code, message: e.message });
}

export default async function teamspeakRoutes(fastify: FastifyInstance) {
  const authed = { preHandler: [fastify.authenticate] };
  const admin = { preHandler: [fastify.requireAdmin] };
  const owner = { preHandler: [fastify.requireServer("teamspeak", "owner")] };
  const can = (level: Level) => ({ preHandler: [fastify.requireServer("teamspeak", level)] });
  const ts = () => fastify.teamspeak;
  const idOf = (s: string) => parseInt(s);

  fastify.get("/api/teamspeak", authed, async (request) => ({
    servers: await fastify.perms.filterList(request.user, "teamspeak", await ts().list()),
    limits: { maxSlots: TS_CONFIG.maxSlots, maxServers: TS_CONFIG.maxServers, version: TS_CONFIG.version },
    ports: {
      voice: [TS_CONFIG.voiceBase, TS_CONFIG.voiceBase + TS_CONFIG.maxServers - 1],
      files: [TS_CONFIG.fileBase, TS_CONFIG.fileBase + TS_CONFIG.maxServers - 1],
    },
  }));

  fastify.post<{ Body: Record<string, unknown> }>("/api/teamspeak", admin, async (request, reply) => {
    const b = request.body ?? {};
    const user = request.user as { id?: number };
    try {
      const row = await ts().create({
        name: String(b.name ?? ""),
        description: b.description ? String(b.description) : undefined,
        maxClients: Number(b.maxClients ?? 32),
        password: b.password ? String(b.password) : undefined,
        welcome: b.welcome ? String(b.welcome) : undefined,
        createdBy: user.id || undefined,
      });
      return { success: true, server: ts().withRuntime(row) };
    } catch (err) {
      return fail(reply, err, "create_error");
    }
  });

  fastify.get<Id>("/api/teamspeak/:id", can("view"), async (request, reply) => {
    const row = await ts().get(idOf(request.params.id));
    if (!row) return reply.status(404).send({ error: "not_found" });
    const access = (request as typeof request & { access?: Access }).access;
    return { server: { ...ts().withRuntime(row), access } };
  });

  fastify.put<Id & { Body: Record<string, unknown> }>("/api/teamspeak/:id", can("manage"), async (request, reply) => {
    const b = request.body ?? {};
    try {
      const { row, applied } = await ts().update(idOf(request.params.id), {
        name: b.name as string | undefined,
        description: b.description as string | null | undefined,
        maxClients: b.maxClients as number | undefined,
        password: b.password as string | null | undefined,
        welcome: b.welcome as string | null | undefined,
        publicListed: b.publicListed as boolean | undefined,
        autoRestart: b.autoRestart as boolean | undefined,
      });
      return {
        success: true,
        server: ts().withRuntime(row),
        message: applied ? "Guardado y aplicado al servidor." : "Guardado. Se aplica al encender el servidor.",
      };
    } catch (err) {
      return fail(reply, err, "update_error");
    }
  });

  fastify.delete<Id>("/api/teamspeak/:id", owner, async (request, reply) => {
    try {
      await ts().remove(idOf(request.params.id));
      fastify.tsBackups.removeAllFiles(idOf(request.params.id)); // las filas se borran en cascada
      await fastify.perms.removeServer("teamspeak", idOf(request.params.id));
      return { success: true };
    } catch (err) {
      return fail(reply, err, "delete_error");
    }
  });

  for (const action of ["start", "stop", "restart"] as const) {
    fastify.post<Id>(`/api/teamspeak/:id/${action}`, can("operate"), async (request, reply) => {
      try {
        const id = idOf(request.params.id);
        if (action === "start") await ts().start(id);
        else void ts()[action](id).catch((err) => ts().mem(id).log(`[Panel] ${(err as Error).message}`, "ERROR"));
        return { success: true };
      } catch (err) {
        return fail(reply, err, `${action}_error`);
      }
    });
  }

  fastify.post<Id>("/api/teamspeak/:id/reinstall", can("files"), async (request, reply) => {
    const row = await ts().get(idOf(request.params.id));
    if (!row) return reply.status(404).send({ error: "not_found" });
    if (ts().mem(row.id).isRunning) return reply.status(409).send({ error: "running", message: "Apaga el servidor primero" });
    void ts().install(row).catch((err) => ts().mem(row.id).log(`[Panel] Falló la instalación: ${(err as Error).message}`, "ERROR"));
    return { success: true };
  });

  fastify.put<Id & { Body: { subdomain: string | null } }>("/api/teamspeak/:id/subdomain", owner, async (request, reply) => {
    try {
      const row = await ts().setSubdomain(idOf(request.params.id), request.body?.subdomain || null);
      return { success: true, server: ts().withRuntime(row) };
    } catch (err) {
      return fail(reply, err, "dns_error");
    }
  });

  // ── En vivo: canales y usuarios ───────────────────────

  fastify.get<Id>("/api/teamspeak/:id/overview", can("view"), async (request, reply) => {
    try {
      return await ts().overview(idOf(request.params.id));
    } catch (err) {
      return fail(reply, err);
    }
  });

  fastify.post<Id & { Body: { clid?: number; reason?: string; channelOnly?: boolean } }>(
    "/api/teamspeak/:id/kick", can("operate"), async (request, reply) => {
      try {
        await ts().kick(idOf(request.params.id), Number(request.body?.clid), String(request.body?.reason ?? ""), !request.body?.channelOnly);
        return { success: true };
      } catch (err) {
        return fail(reply, err, "kick_error");
      }
    });

  fastify.post<Id & { Body: { clid?: number; minutes?: number; reason?: string } }>(
    "/api/teamspeak/:id/ban", can("manage"), async (request, reply) => {
      try {
        await ts().ban(idOf(request.params.id), Number(request.body?.clid), Number(request.body?.minutes ?? 60), String(request.body?.reason ?? ""));
        return { success: true };
      } catch (err) {
        return fail(reply, err, "ban_error");
      }
    });

  fastify.get<Id>("/api/teamspeak/:id/bans", can("manage"), async (request, reply) => {
    try {
      return { bans: await ts().bans(idOf(request.params.id)) };
    } catch (err) {
      return fail(reply, err);
    }
  });

  fastify.delete<{ Params: { id: string; banId: string } }>("/api/teamspeak/:id/bans/:banId", can("manage"), async (request, reply) => {
    try {
      await ts().unban(idOf(request.params.id), parseInt(request.params.banId));
      return { success: true };
    } catch (err) {
      return fail(reply, err, "unban_error");
    }
  });

  fastify.post<Id & { Body: { name?: string; parent?: number; password?: string; maxClients?: number } }>(
    "/api/teamspeak/:id/channels", can("manage"), async (request, reply) => {
      const b = request.body ?? {};
      try {
        await ts().createChannel(idOf(request.params.id), {
          name: String(b.name ?? ""), parent: Number(b.parent) || undefined,
          password: b.password ? String(b.password) : undefined, maxClients: Number(b.maxClients) || undefined,
        });
        return { success: true };
      } catch (err) {
        return fail(reply, err, "channel_error");
      }
    });

  fastify.delete<{ Params: { id: string; cid: string } }>("/api/teamspeak/:id/channels/:cid", can("manage"), async (request, reply) => {
    try {
      await ts().deleteChannel(idOf(request.params.id), parseInt(request.params.cid));
      return { success: true };
    } catch (err) {
      return fail(reply, err, "channel_error");
    }
  });

  // Llave de administrador (solo quien administra el servidor)
  fastify.get<Id>("/api/teamspeak/:id/token", can("manage"), async (request, reply) => {
    const row = await ts().get(idOf(request.params.id));
    if (!row) return reply.status(404).send({ error: "not_found" });
    reply.header("Cache-Control", "no-store");
    return { token: row.admin_token };
  });

  fastify.post<Id>("/api/teamspeak/:id/token", can("manage"), async (request, reply) => {
    try {
      reply.header("Cache-Control", "no-store");
      return { token: await ts().adminToken(idOf(request.params.id), true) };
    } catch (err) {
      return fail(reply, err, "token_error");
    }
  });

  // ── Registro en vivo (solo lectura: TeamSpeak no tiene consola) ──

  fastify.get<Id & { Querystring: { ticket?: string } }>("/api/teamspeak/:id/console/ws", { websocket: true }, (socket, request) => {
    const ws = socket;
    const id = idOf(request.params.id);
    void (async () => {
      const user = await fastify.userFromToken(request.query.ticket);
      const access = user && !Number.isNaN(id) ? await fastify.perms.access(user, "teamspeak", id) : null;
      if (!access) {
        ws.send(JSON.stringify({ type: "error", message: "No autorizado" }));
        ws.close();
        return;
      }
      if (ws.readyState !== ws.OPEN) return; // cerró mientras se validaba
      let inst;
      try {
        inst = ts().mem(id);
      } catch {
        ws.send(JSON.stringify({ type: "error", message: "Servidor no encontrado" }));
        ws.close();
        return;
      }
      const send = (o: unknown) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(o)); };
      const status = () => send({ type: "status", status: inst.status, players: inst.players, playerCount: inst.playerCount });
      send({ type: "history", lines: inst.consoleLog });
      status();
      const onLine = (line: unknown) => send({ type: "console", line });
      inst.on("console", onLine);
      inst.on("status", status);
      inst.on("players", status);
      const cleanup = () => {
        inst.off("console", onLine);
        inst.off("status", status);
        inst.off("players", status);
      };
      ws.on("close", cleanup);
      ws.on("error", cleanup);
    })();
  });
}
