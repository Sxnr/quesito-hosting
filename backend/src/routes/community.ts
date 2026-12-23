// =========================================================
// RUTAS — Comunidad: chat del panel y solicitudes de mods
//   GET    /api/chat?after=&before=          mensajes
//   POST   /api/chat                         { body }
//   DELETE /api/chat/:id                     borrar (propio o admin)
//   GET    /api/chat/unread                  mensajes nuevos
//   POST   /api/chat/read                    { id } marcar leído
//   GET    /api/mod-requests?status=         solicitudes de mis servidores
//   GET    /api/mod-requests/search          buscar mods (nivel "ver")
//   POST   /api/mod-requests                 { serverId, source, id, title, icon, url, note }
//   POST   /api/mod-requests/:id/approve     instalar (nivel "archivos")
//   POST   /api/mod-requests/:id/reject      { reply } (nivel "archivos")
//   DELETE /api/mod-requests/:id             cancelar la mía
// =========================================================

import path from "path";
import type { FastifyInstance, FastifyReply } from "fastify";
import { MC_CONFIG } from "../config/minecraft";
import { AddonError, install, search, targetFor, type Source } from "../minecraft/addons";
import { atLeast } from "../services/permissions";

type U = { id: number; username: string; role?: string };

export default async function communityRoutes(fastify: FastifyInstance) {
  const auth = { preHandler: [fastify.authenticate] };
  const fail = (reply: FastifyReply, err: unknown) => {
    const e = err as Error & { statusCode?: number; status?: number };
    const code = e instanceof AddonError ? e.status : e.statusCode ?? 500;
    if (code >= 500) fastify.log.error(`Comunidad: ${e.message}`);
    return reply.status(code).send({ error: "community", message: code >= 500 && !(e instanceof AddonError) ? "Algo falló" : e.message });
  };

  // ── Chat ───────────────────────────────────────────────
  fastify.get<{ Querystring: { after?: string; before?: string } }>("/api/chat", auth, async (request) =>
    ({ messages: await fastify.chat.list({ after: request.query.after, before: request.query.before }) }));

  fastify.post<{ Body: { body?: string } }>("/api/chat", { ...auth, config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (request, reply) => {
    try { return { message: await fastify.chat.post(request.user as U, request.body?.body) }; }
    catch (err) { return fail(reply, err); }
  });

  fastify.delete<{ Params: { id: string } }>("/api/chat/:id", auth, async (request, reply) => {
    if (!(await fastify.chat.remove(request.params.id, request.user as U))) return reply.status(404).send({ error: "not_found", message: "No se pudo borrar" });
    return { success: true };
  });

  const lastReadKey = "chat_last_read";
  fastify.get("/api/chat/unread", auth, async (request) => {
    const u = request.user as U;
    const { rows } = await fastify.db.query<{ value: unknown }>("SELECT value FROM user_prefs WHERE user_id = $1 AND key = $2", [u.id, lastReadKey]);
    return { unread: await fastify.chat.unread(u.id, rows[0] ? String(rows[0].value) : null) };
  });

  fastify.post<{ Body: { id?: string } }>("/api/chat/read", auth, async (request) => {
    const u = request.user as U;
    const id = String(request.body?.id ?? "");
    if (/^\d{1,18}$/.test(id)) {
      await fastify.db.query(
        `INSERT INTO user_prefs (user_id, key, value) VALUES ($1, $2, to_jsonb($3::text))
         ON CONFLICT (user_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
         WHERE (user_prefs.value #>> '{}')::bigint < $3::bigint`, [u.id, lastReadKey, id]);
    }
    return { success: true };
  });

  // ── Solicitudes de mods ────────────────────────────────
  const names = async () => new Map((await fastify.minecraft.listInstances()).map((s) => [s.id, s.name] as const));

  fastify.get<{ Querystring: { status?: string } }>("/api/mod-requests", auth, async (request) => {
    const u = request.user as U;
    const vis = await fastify.perms.visible(u, "minecraft");
    const items = await fastify.modRequests.list(vis === "all" ? "all" : [...vis.keys()], request.query.status);
    const n = await names();
    return {
      items: items.map((r) => ({
        ...r, serverName: n.get(r.serverId) ?? `Servidor #${r.serverId}`,
        canDecide: vis === "all" || atLeast(vis.get(r.serverId), "files"),
        mine: r.userId === u.id,
      })),
      servers: [...n.entries()].filter(([id]) => vis === "all" || vis.has(id)).map(([id, name]) => ({ id, name })),
    };
  });

  const serverTarget = async (serverId: number) => {
    const row = await fastify.minecraft.getInstance(serverId);
    if (!row) throw Object.assign(new Error("Servidor no encontrado"), { statusCode: 404 });
    return targetFor(row.software, row.version, path.join(MC_CONFIG.serversDir, row.folder_name));
  };
  const canSee = async (u: U, serverId: number) => !!(await fastify.perms.access(u, "minecraft", serverId));

  fastify.get<{ Querystring: { server?: string; source?: string; q?: string; offset?: string } }>(
    "/api/mod-requests/search", { ...auth, config: { rateLimit: { max: 40, timeWindow: "1 minute" } } }, async (request, reply) => {
      try {
        const sid = Number(request.query.server);
        if (!Number.isInteger(sid) || !(await canSee(request.user as U, sid))) return reply.status(404).send({ error: "not_found", message: "Servidor no encontrado" });
        const t = await serverTarget(sid);
        const src: Source = request.query.source === "hangar" ? "hangar" : "modrinth";
        const r = await search(t, src, String(request.query.q ?? "").slice(0, 100), Math.max(0, Math.min(500, Number(request.query.offset) || 0)));
        return { ...r, kind: t.kind };
      } catch (err) { return fail(reply, err); }
    });

  fastify.post<{ Body: Record<string, unknown> & { serverId?: number } }>(
    "/api/mod-requests", { ...auth, config: { rateLimit: { max: 15, timeWindow: "1 minute" } } }, async (request, reply) => {
      try {
        const u = request.user as U;
        const sid = Number(request.body?.serverId);
        if (!Number.isInteger(sid) || !(await canSee(u, sid))) return reply.status(404).send({ error: "not_found", message: "Servidor no encontrado" });
        const r = await fastify.modRequests.create(u, sid, request.body ?? {});
        const server = (await names()).get(sid) ?? `#${sid}`;
        void fastify.monitor.alert("mod_request", "info", `**${u.username}** pidió **${r.title}** para ${server}${r.note ? `: «${r.note}»` : ""}.`, { title: "Nueva solicitud de mod", link: "/comunidad" });
        return { request: r };
      } catch (err) { return fail(reply, err); }
    });

  const decider = async (request: { user: unknown; params: { id: string } }, reply: FastifyReply) => {
    const r = await fastify.modRequests.get(request.params.id);
    if (!r) { reply.status(404).send({ error: "not_found", message: "Esa solicitud no existe" }); return null; }
    const access = await fastify.perms.access(request.user as U, "minecraft", r.serverId);
    if (!atLeast(access, "files")) { reply.status(403).send({ error: "forbidden", message: "Necesitas permiso de Archivos en ese servidor" }); return null; }
    if (r.status !== "pending") { reply.status(409).send({ error: "decided", message: "Esa solicitud ya se resolvió" }); return null; }
    return r;
  };
  const tell = (userId: number | null, title: string, body: string) => {
    if (userId) void fastify.notifications.push({ kind: "mod_request", level: "info", userId, title, body, link: "/comunidad" });
  };

  fastify.post<{ Params: { id: string } }>("/api/mod-requests/:id/approve", { ...auth, config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request, reply) => {
    try {
      const r = await decider(request, reply);
      if (!r) return reply;
      const u = request.user as U;
      const t = await serverTarget(r.serverId);
      if (!fastify.mcBackups.isBusy(r.serverId)) await fastify.mcStability.preChange(r.serverId, "addons", `Antes de instalar ${r.title} (pedido por ${r.username ?? "un amigo"})`);
      const res = await install(t, r.source as Source, r.projectId);
      const inst = fastify.minecraft.getInstance_mem(r.serverId);
      for (const a of res.installed) inst?.log?.(`[Panel] Instalado ${a.title} ${a.version} (pedido por ${r.username ?? "un amigo"})`, "INFO");
      const done = await fastify.modRequests.decide(r.id, "installed", u.username, null);
      const restart = inst?.isRunning ?? false;
      tell(r.userId, `¡${r.title} quedó instalado!`, restart ? "Se verá después de reiniciar el servidor." : "Ya está en el servidor.");
      return { request: done, installed: res.installed, notes: res.notes, restart };
    } catch (err) { return fail(reply, err); }
  });

  fastify.post<{ Params: { id: string }; Body: { reply?: string } }>("/api/mod-requests/:id/reject", auth, async (request, reply) => {
    const r = await decider(request, reply);
    if (!r) return reply;
    const why = String(request.body?.reply ?? "").replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, 300) || null;
    const done = await fastify.modRequests.decide(r.id, "rejected", (request.user as U).username, why);
    tell(r.userId, `No se instaló ${r.title}`, why ?? "Sin motivo.");
    return { request: done };
  });

  fastify.delete<{ Params: { id: string } }>("/api/mod-requests/:id", auth, async (request, reply) => {
    if (!(await fastify.modRequests.cancel(request.params.id, (request.user as U).id))) return reply.status(404).send({ error: "not_found", message: "No se pudo cancelar" });
    return { success: true };
  });
}
