// =========================================================
// EVENTOS PROGRAMADOS de Minecraft
//   GET    /api/minecraft/:id/events               → lista (ver)
//   POST   /api/minecraft/:id/events               → crear (gestionar)
//   PUT    /api/minecraft/:id/events/:eid          → editar (gestionar)
//   DELETE /api/minecraft/:id/events/:eid          → borrar (gestionar)
//   POST   /api/minecraft/:id/events/:eid/start    → empezar ya (gestionar)
//   POST   /api/minecraft/:id/events/:eid/end      → terminar ya (gestionar)
// =========================================================

import type { FastifyInstance, FastifyReply } from "fastify";
import { EventError, type EventRow } from "../minecraft/events";

type Id = { Params: { id: string } };
type Eid = { Params: { id: string; eid: string } };

export default async function minecraftEventsRoutes(fastify: FastifyInstance) {
  const need = (lvl: "view" | "manage") => ({ preHandler: [fastify.requireServer("minecraft", lvl)] });

  const fail = (reply: FastifyReply, err: unknown) => {
    const e = err as Error & { statusCode?: number };
    if (!(e instanceof EventError)) fastify.log.error(`Eventos: ${e.message}`);
    return reply.status(e.statusCode || 500).send({ error: "events", message: e.message });
  };

  // El evento tiene que ser de este servidor
  const own = async (id: string, eid: string) => {
    const ev = await fastify.mcEvents.get(Number(eid));
    if (!ev || ev.instance_id !== Number(id)) throw new EventError("Evento no encontrado", 404);
    return ev;
  };

  fastify.get<Id>("/api/minecraft/:id/events", need("view"), async (request, reply) => {
    try {
      return { events: await fastify.mcEvents.list(Number(request.params.id)) };
    } catch (err) { return fail(reply, err); }
  });

  fastify.post<Id & { Body: Partial<EventRow> }>("/api/minecraft/:id/events", need("manage"), async (request, reply) => {
    try {
      const row = await fastify.minecraft.getInstance(Number(request.params.id));
      if (!row) throw new EventError("Servidor no encontrado", 404);
      const ev = await fastify.mcEvents.create(row.id, request.body ?? {});
      return { success: true, message: `Evento "${ev.name}" creado`, event: ev };
    } catch (err) { return fail(reply, err); }
  });

  fastify.put<Eid & { Body: Partial<EventRow> }>("/api/minecraft/:id/events/:eid", need("manage"), async (request, reply) => {
    try {
      await own(request.params.id, request.params.eid);
      const ev = await fastify.mcEvents.update(Number(request.params.eid), request.body ?? {});
      return { success: true, message: "Evento guardado", event: ev };
    } catch (err) { return fail(reply, err); }
  });

  fastify.delete<Eid>("/api/minecraft/:id/events/:eid", need("manage"), async (request, reply) => {
    try {
      await own(request.params.id, request.params.eid);
      await fastify.mcEvents.remove(Number(request.params.eid));
      return { success: true, message: "Evento borrado" };
    } catch (err) { return fail(reply, err); }
  });

  fastify.post<Eid>("/api/minecraft/:id/events/:eid/start", need("manage"), async (request, reply) => {
    try {
      await own(request.params.id, request.params.eid);
      await fastify.mcEvents.runNow(Number(request.params.eid));
      return { success: true, message: "Empezando el evento…" };
    } catch (err) { return fail(reply, err); }
  });

  fastify.post<Eid>("/api/minecraft/:id/events/:eid/end", need("manage"), async (request, reply) => {
    try {
      await own(request.params.id, request.params.eid);
      await fastify.mcEvents.endNow(Number(request.params.eid));
      return { success: true, message: "Evento terminado" };
    } catch (err) { return fail(reply, err); }
  });
}
