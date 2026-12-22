// =========================================================
// RUTAS — Administrador de archivos (Minecraft, Terraria, TeamSpeak y Web)
// ---------------------------------------------------------
//   /api/<juego>/:id/fs/...   (nivel "Archivos" sobre el servidor)
// =========================================================

import type { FastifyInstance, FastifyReply } from "fastify";
import type { Readable } from "stream";
import path from "path";
import { MC_CONFIG } from "../config/minecraft";
import * as fm from "../utils/fileManager";

type Game = "minecraft" | "terraria" | "teamspeak" | "web";
type P = { Params: { id: string } };

function fail(reply: FastifyReply, err: unknown) {
  const e = err as Error & { statusCode?: number; received?: number };
  const code = e instanceof fm.FsError ? e.statusCode : e.statusCode && e.statusCode < 500 ? e.statusCode : 500;
  return reply.status(code).send({ error: "fs_error", message: e.message, ...(e.received !== undefined ? { received: e.received } : {}) });
}

const asList = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === "string" ? [v] : []);

export default async function fileRoutes(fastify: FastifyInstance) {
  register(fastify, "minecraft", async (id) => {
    const row = await fastify.minecraft.getInstance(id);
    return row ? path.join(MC_CONFIG.serversDir, row.folder_name) : null;
  });
  register(fastify, "terraria", async (id) => {
    const row = await fastify.terraria.get(id);
    return row ? fastify.terraria.dir(row) : null;
  });
  // TeamSpeak: la carpeta del servidor (base de datos, logs, iconos subidos)
  register(fastify, "teamspeak", async (id) => {
    const row = await fastify.teamspeak.get(id);
    return row ? path.join(fastify.teamspeak.dir(row), "server") : null;
  });
  // Web Hosting: la carpeta pública del sitio (solo admin)
  register(fastify, "web", async (id) => {
    const site = await fastify.web.getSite(id);
    return site ? site.root_dir : null;
  });
}

function register(fastify: FastifyInstance, game: Game, baseOf: (id: number) => Promise<string | null>) {
  const pre = { preHandler: [game === "web" ? fastify.requireAdmin : fastify.requireServer(game, "files")] };
  const url = (p: string) => `/api/${game}/:id/fs/${p}`;

  // Carpeta del servidor o 404 (ya respondido)
  const base = async (idStr: string, reply: FastifyReply) => {
    const dir = await baseOf(parseInt(idStr));
    if (!dir) { reply.status(404).send({ error: "not_found", message: "Servidor no encontrado" }); return null; }
    return dir;
  };

  fastify.get<P & { Querystring: { dir?: string } }>(url("list"), pre, async (req, reply) => {
    const b = await base(req.params.id, reply); if (!b) return;
    try {
      return { dir: req.query.dir ?? "", files: fm.list(b, req.query.dir ?? "") };
    } catch (err) { return fail(reply, err); }
  });

  fastify.get<P & { Querystring: { path?: string } }>(url("read"), pre, async (req, reply) => {
    const b = await base(req.params.id, reply); if (!b) return;
    try {
      return { path: req.query.path, ...fm.readText(b, req.query.path ?? "") };
    } catch (err) { return fail(reply, err); }
  });

  fastify.put<P & { Body: { path?: string; content?: string } }>(url("write"), { ...pre, bodyLimit: 6 * 1024 * 1024 }, async (req, reply) => {
    const b = await base(req.params.id, reply); if (!b) return;
    try {
      fm.writeText(b, String(req.body?.path ?? ""), String(req.body?.content ?? ""));
      return { success: true, message: "Guardado" };
    } catch (err) { return fail(reply, err); }
  });

  // Borrar: va a la papelera (7 días) salvo que se pida borrar para siempre
  fastify.post<P & { Body: { paths?: string[]; permanent?: boolean } }>(url("delete"), pre, async (req, reply) => {
    const b = await base(req.params.id, reply); if (!b) return;
    try {
      if (req.body?.permanent) {
        const n = fm.remove(b, asList(req.body?.paths));
        return { success: true, message: n === 1 ? "Eliminado para siempre" : `${n} elementos eliminados para siempre` };
      }
      const by = (req.user as { username?: string } | undefined)?.username ?? null;
      const r = fm.trash(b, asList(req.body?.paths), by);
      const total = r.trashed + r.deleted;
      const msg = r.deleted && !r.trashed
        ? (total === 1 ? "Eliminado (era muy grande para la papelera)" : `${total} elementos eliminados`)
        : `${total === 1 ? "Movido" : `${total} elementos movidos`} a la papelera: se pueden recuperar por ${fm.TRASH_DAYS} días`
          + (r.deleted ? ` (${r.deleted} muy grande${r.deleted === 1 ? "" : "s"} se borr${r.deleted === 1 ? "ó" : "aron"} directo)` : "");
      return { success: true, message: msg, trashed: r.trashed };
    } catch (err) { return fail(reply, err); }
  });

  // ── Papelera ──
  fastify.get<P>(url("trash"), pre, async (req, reply) => {
    const b = await base(req.params.id, reply); if (!b) return;
    try { return { items: fm.listTrash(b), days: fm.TRASH_DAYS }; } catch (err) { return fail(reply, err); }
  });
  fastify.post<P & { Body: { id?: string } }>(url("trash/restore"), pre, async (req, reply) => {
    const b = await base(req.params.id, reply); if (!b) return;
    try {
      const to = fm.restoreTrash(b, String(req.body?.id ?? ""));
      return { success: true, path: to, message: `Restaurado en ${to}` };
    } catch (err) { return fail(reply, err); }
  });
  fastify.post<P & { Body: { ids?: string[]; all?: boolean } }>(url("trash/purge"), pre, async (req, reply) => {
    const b = await base(req.params.id, reply); if (!b) return;
    try {
      const n = fm.purgeTrash(b, req.body?.all ? undefined : asList(req.body?.ids));
      return { success: true, message: n === 1 ? "Borrado para siempre" : `${n} elementos borrados para siempre` };
    } catch (err) { return fail(reply, err); }
  });

  // ── Historial de versiones de un archivo de texto ──
  fastify.get<P & { Querystring: { path?: string } }>(url("versions"), pre, async (req, reply) => {
    const b = await base(req.params.id, reply); if (!b) return;
    try { return { versions: fm.listVersions(b, req.query.path ?? "") }; } catch (err) { return fail(reply, err); }
  });
  fastify.get<P & { Querystring: { path?: string; v?: string } }>(url("version"), pre, async (req, reply) => {
    const b = await base(req.params.id, reply); if (!b) return;
    try { return { content: fm.readVersion(b, req.query.path ?? "", String(req.query.v ?? "")) }; } catch (err) { return fail(reply, err); }
  });
  fastify.post<P & { Body: { path?: string; v?: string } }>(url("versions/restore"), pre, async (req, reply) => {
    const b = await base(req.params.id, reply); if (!b) return;
    try {
      fm.restoreVersion(b, String(req.body?.path ?? ""), String(req.body?.v ?? ""));
      return { success: true, message: "Versión restaurada (la que había quedó en el historial)" };
    } catch (err) { return fail(reply, err); }
  });

  fastify.post<P & { Body: { path?: string } }>(url("mkdir"), pre, async (req, reply) => {
    const b = await base(req.params.id, reply); if (!b) return;
    try {
      fm.mkdir(b, String(req.body?.path ?? ""));
      return { success: true, message: "Carpeta creada" };
    } catch (err) { return fail(reply, err); }
  });

  // Renombrar o mover (from/to son rutas completas)
  fastify.post<P & { Body: { from?: string; to?: string; copy?: boolean } }>(url("rename"), pre, async (req, reply) => {
    const b = await base(req.params.id, reply); if (!b) return;
    try {
      const from = String(req.body?.from ?? "");
      const to = String(req.body?.to ?? "");
      if (req.body?.copy) fm.copy(b, from, to); else fm.rename(b, from, to);
      return { success: true, message: req.body?.copy ? "Copiado" : "Listo" };
    } catch (err) { return fail(reply, err); }
  });

  // Mover varios a otra carpeta
  fastify.post<P & { Body: { paths?: string[]; dest?: string; copy?: boolean } }>(url("move"), pre, async (req, reply) => {
    const b = await base(req.params.id, reply); if (!b) return;
    try {
      const dest = String(req.body?.dest ?? "").replace(/^\/+|\/+$/g, "");
      for (const p of asList(req.body?.paths)) {
        const to = (dest ? `${dest}/` : "") + path.posix.basename(p);
        if (req.body?.copy) fm.copy(b, p, to); else fm.rename(b, p, to);
      }
      return { success: true, message: req.body?.copy ? "Copiado" : "Movido" };
    } catch (err) { return fail(reply, err); }
  });

  fastify.post<P & { Body: { paths?: string[]; dest?: string } }>(url("compress"), pre, async (req, reply) => {
    const b = await base(req.params.id, reply); if (!b) return;
    try {
      const out = await fm.compress(b, asList(req.body?.paths), String(req.body?.dest || "archivo.zip"));
      return { success: true, path: out, message: `Creado ${path.posix.basename(out)}` };
    } catch (err) { return fail(reply, err); }
  });

  fastify.post<P & { Body: { path?: string; dest?: string } }>(url("extract"), pre, async (req, reply) => {
    const b = await base(req.params.id, reply); if (!b) return;
    try {
      const dest = await fm.extract(b, String(req.body?.path ?? ""), req.body?.dest);
      return { success: true, dest, message: `Descomprimido en /${dest}` };
    } catch (err) { return fail(reply, err); }
  });

  // Subida por partes: el cuerpo es la parte en bruto (application/octet-stream).
  // /world/upload sirve para subir un mundo con nivel "Gestionar" (queda en espera
  // en .qh-tmp hasta que se importa; no permite escribir en otras carpetas).
  const uploadHandler = (forceStage: boolean) =>
    async (req: { params: { id: string }; query: { id?: string; offset?: string; total?: string; path?: string; stage?: string }; body: unknown }, reply: FastifyReply) => {
      const b = await base(req.params.id, reply); if (!b) return;
      const body = req.body as Readable | undefined;
      if (!body || typeof (body as Readable).pipe !== "function") {
        return reply.status(415).send({ error: "fs_error", message: "Envía la parte como application/octet-stream" });
      }
      try {
        return await fm.uploadChunk(b, {
          uploadId: String(req.query.id ?? ""),
          offset: Number(req.query.offset ?? 0),
          total: Number(req.query.total ?? 0),
          dest: String(req.query.path ?? ""),
          stage: forceStage || req.query.stage === "1",
          body,
        });
      } catch (err) { return fail(reply, err); }
    };
  type UploadQ = P & { Querystring: { id?: string; offset?: string; total?: string; path?: string; stage?: string } };
  fastify.post<UploadQ>(url("upload"), { ...pre, bodyLimit: fm.CHUNK_MAX_BYTES + 1024 }, uploadHandler(false));
  // (TeamSpeak no tiene mundos)
  if (game !== "teamspeak" && game !== "web") fastify.post<UploadQ>(`/api/${game}/:id/world/upload`, {
    preHandler: [fastify.requireServer(game, "manage")],
    bodyLimit: fm.CHUNK_MAX_BYTES + 1024,
  }, uploadHandler(true));

  // Descarga con enlace de un solo uso (el navegador descarga directo)
  fastify.post<P & { Body: { path?: string } }>(url("download-link"), pre, async (req, reply) => {
    const b = await base(req.params.id, reply); if (!b) return;
    try {
      const rel = String(req.body?.path ?? "");
      fm.resolveIn(b, rel);
      const token = fastify.jwt.sign({ dl: `${game}-fs`, sid: parseInt(req.params.id), p: rel } as never, { expiresIn: "2m" });
      return { url: `/api/${game}/${parseInt(req.params.id)}/fs/download?t=${encodeURIComponent(token)}` };
    } catch (err) { return fail(reply, err); }
  });

  fastify.get<P & { Querystring: { t?: string } }>(url("download"), async (req, reply) => {
    let rel: string;
    try {
      const t = fastify.jwt.verify<{ dl?: string; sid?: number; p?: string }>(req.query.t ?? "");
      if (t.dl !== `${game}-fs` || t.sid !== parseInt(req.params.id)) throw new Error("bad");
      rel = t.p ?? "";
    } catch {
      return reply.status(401).send({ error: "invalid_link", message: "El enlace expiró, vuelve a intentarlo" });
    }
    const b = await base(req.params.id, reply); if (!b) return;
    try {
      const d = fm.downloadStream(b, rel);
      const safe = d.name.replace(/["\\\r\n]/g, "_");
      reply.header("Content-Type", d.zip ? "application/zip" : "application/octet-stream");
      if (d.size !== undefined) reply.header("Content-Length", d.size);
      reply.header("Content-Disposition", `attachment; filename="${safe}"; filename*=UTF-8''${encodeURIComponent(d.name)}`);
      return reply.send(d.stream);
    } catch (err) { return fail(reply, err); }
  });
}
