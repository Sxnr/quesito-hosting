// =========================================================
// RED DE SERVIDORES (proxy Velocity)
//   GET    /api/minecraft/:id/proxy                 → estado (ver)
//   POST   /api/minecraft/:id/proxy/servers         → conectar un servidor (admin)
//   PUT    /api/minecraft/:id/proxy/servers/:bid    → renombrar dentro del proxy (admin)
//   DELETE /api/minecraft/:id/proxy/servers/:bid    → sacarlo de la red (admin)
//   PUT    /api/minecraft/:id/proxy/order           → orden de entrada (admin)
// En un servidor normal, GET dice a qué red pertenece.
// =========================================================

import type { FastifyInstance, FastifyReply } from "fastify";
import { ProxyError, backendProblem, isProxy } from "../minecraft/proxy";

type Id = { Params: { id: string } };
type Bid = { Params: { id: string; bid: string } };

export default async function minecraftProxyRoutes(fastify: FastifyInstance) {
  const admin = { preHandler: [fastify.requireAdmin] };

  const fail = (reply: FastifyReply, err: unknown) => {
    const e = err as Error & { statusCode?: number };
    if (e instanceof ProxyError) return reply.status(e.status).send({ error: "proxy", message: e.message });
    fastify.log.error(`Red de servidores: ${e.message}`);
    return reply.status(e.statusCode || 500).send({ error: "proxy", message: e.message });
  };

  const proxyRow = async (id: string) => {
    const row = await fastify.minecraft.getInstance(Number(id));
    if (!row || !isProxy(row.software)) throw new ProxyError("Proxy no encontrado", 404);
    return row;
  };

  fastify.get<Id>("/api/minecraft/:id/proxy", { preHandler: [fastify.requireServer("minecraft", "view")] }, async (request, reply) => {
    try {
      const row = await fastify.minecraft.getInstance(Number(request.params.id));
      if (!row) throw new ProxyError("Servidor no encontrado", 404);
      if (!isProxy(row.software)) return { role: "server", proxy: await fastify.minecraft.proxyOf(row.id) };
      const links = await fastify.minecraft.proxyLinks(row.id);
      const user = request.user as { role?: string };
      // Servidores que se podrían agregar (solo el admin puede conectarlos)
      let candidates: Array<{ id: number; name: string; software: string; version: string; problem: string | null; network: string | null; running: boolean }> = [];
      if (user.role === "admin") {
        const all = await fastify.minecraft.listInstances();
        const linked = new Set(links.map((l) => l.backend_id));
        for (const r of all as Array<{ id: number; name: string; software: string; version: string; edition: string; launch_type?: string | null; status?: string }>) {
          if (r.id === row.id || linked.has(r.id) || isProxy(r.software)) continue;
          const other = await fastify.minecraft.proxyOf(r.id);
          let running = false;
          try { running = fastify.minecraft.getInstance_mem(r.id).isRunning; } catch { /* no cargado */ }
          candidates.push({ id: r.id, name: r.name, software: r.software, version: r.version, problem: backendProblem(r), network: other?.name ?? null, running });
        }
      }
      return { role: "proxy", port: fastify.minecraft.configuredPort(row), links, candidates };
    } catch (err) { return fail(reply, err); }
  });

  fastify.post<Id & { Body: { backendId?: number; key?: string } }>("/api/minecraft/:id/proxy/servers", admin, async (request, reply) => {
    try {
      const proxy = await proxyRow(request.params.id);
      const r = await fastify.minecraft.linkToProxy(proxy.id, Number(request.body?.backendId), request.body?.key || undefined);
      return { success: true, message: `Conectado como "${r.server_key}"${r.reloaded ? " (proxy recargado)" : ""}`, ...r };
    } catch (err) { return fail(reply, err); }
  });

  fastify.put<Bid & { Body: { key?: string } }>("/api/minecraft/:id/proxy/servers/:bid", admin, async (request, reply) => {
    try {
      await proxyRow(request.params.id);
      const link = await fastify.minecraft.proxyOf(Number(request.params.bid));
      if (!link || link.proxy_id !== Number(request.params.id)) throw new ProxyError("Ese servidor no está en esta red", 404);
      const r = await fastify.minecraft.renameInProxy(Number(request.params.bid), String(request.body?.key ?? ""));
      return { success: true, message: "Nombre cambiado", ...r };
    } catch (err) { return fail(reply, err); }
  });

  fastify.delete<Bid>("/api/minecraft/:id/proxy/servers/:bid", admin, async (request, reply) => {
    try {
      await proxyRow(request.params.id);
      const link = await fastify.minecraft.proxyOf(Number(request.params.bid));
      if (!link || link.proxy_id !== Number(request.params.id)) throw new ProxyError("Ese servidor no está en esta red", 404);
      const r = await fastify.minecraft.unlinkFromProxy(Number(request.params.bid));
      return { success: true, message: "Sacado de la red: vuelve a ser un servidor normal", ...r };
    } catch (err) { return fail(reply, err); }
  });

  fastify.put<Id & { Body: { ids?: number[] } }>("/api/minecraft/:id/proxy/order", admin, async (request, reply) => {
    try {
      const proxy = await proxyRow(request.params.id);
      const ids = Array.isArray(request.body?.ids) ? request.body!.ids!.map(Number) : [];
      const r = await fastify.minecraft.reorderProxy(proxy.id, ids);
      return { success: true, message: "Orden guardado", ...r };
    } catch (err) { return fail(reply, err); }
  });
}
