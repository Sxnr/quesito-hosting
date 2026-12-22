// =========================================================
// REGISTROS — Descargar la consola guardada en disco
//   GET /api/:game/:id/logs                 → lista (actual + rotados)
//   GET /api/:game/:id/logs/download?file=  → descarga un archivo
//   GET /api/:game/:id/logs/search          → buscar por texto, tipo y fechas
//                                             (&download=1 baja lo filtrado)
// Basta con poder ver el servidor (mismo nivel que la consola).
// =========================================================

import fs from "fs";
import type { FastifyInstance } from "fastify";
import path from "path";
import { listLogs, resolveLog, type LogKind } from "../utils/diskLog";
import { searchLogs, type LogLevel } from "../utils/logSearch";

const LEVELS = new Set<LogLevel>(["error", "warn", "info", "panel"]);

interface SearchQuery {
  q?: string; regex?: string; levels?: string; from?: string; to?: string; limit?: string; download?: string;
}

type Game = "minecraft" | "terraria" | "teamspeak" | "bot";
const GAMES: Array<{ prefix: string; game: Game; kind: LogKind }> = [
  { prefix: "minecraft", game: "minecraft", kind: "minecraft" },
  { prefix: "terraria", game: "terraria", kind: "terraria" },
  { prefix: "teamspeak", game: "teamspeak", kind: "teamspeak" },
  { prefix: "bots", game: "bot", kind: "bots" },
];

export default async function logsRoutes(fastify: FastifyInstance) {
  for (const { prefix, game, kind } of GAMES) {
    fastify.get<{ Params: { id: string } }>(`/api/${prefix}/:id/logs`, {
      preHandler: [fastify.requireServer(game, "view")],
    }, async (request) => {
      return { files: listLogs(kind, Number(request.params.id)) };
    });

    fastify.get<{ Params: { id: string }; Querystring: { file?: string } }>(`/api/${prefix}/:id/logs/download`, {
      preHandler: [fastify.requireServer(game, "view")],
    }, async (request, reply) => {
      const id = Number(request.params.id);
      const file = resolveLog(kind, id, request.query.file || `${id}.log`);
      if (!file || !fs.existsSync(file)) {
        return reply.status(404).send({ error: "not_found", message: "Todavía no hay registros guardados" });
      }
      return reply
        .header("Content-Type", "text/plain; charset=utf-8")
        .header("Content-Disposition", `attachment; filename="${prefix}-${request.params.id}-${request.query.file || "actual.log"}"`)
        .send(fs.createReadStream(file));
    });

    fastify.get<{ Params: { id: string }; Querystring: SearchQuery }>(`/api/${prefix}/:id/logs/search`, {
      preHandler: [fastify.requireServer(game, "view")],
    }, async (request, reply) => {
      const id = Number(request.params.id);
      const qs = request.query;
      const user = request.user as { role?: string };
      const parseDate = (v?: string) => {
        if (!v) return null;
        const d = new Date(v);
        return Number.isNaN(d.getTime()) ? null : d;
      };
      const levels = (qs.levels || "").split(",").filter((l): l is LogLevel => LEVELS.has(l as LogLevel));
      // Del más viejo al más nuevo: .5 … .1, actual
      const files = listLogs(kind, id).map((f) => path.join(path.dirname(resolveLog(kind, id, `${id}.log`)!), f.name)).reverse();
      const download = qs.download === "1";
      try {
        const res = await searchLogs(files, {
          q: qs.q?.slice(0, 300),
          // Expresiones regulares solo para el admin (una mal hecha puede trabar el panel)
          regex: qs.regex === "1" && user?.role === "admin",
          levels,
          from: parseDate(qs.from),
          to: parseDate(qs.to),
          limit: download ? 20000 : Number(qs.limit) || 500,
        });
        if (download) {
          return reply
            .header("Content-Type", "text/plain; charset=utf-8")
            .header("Content-Disposition", `attachment; filename="${prefix}-${id}-filtrado.log"`)
            .send(res.hits.map((h) => h.text).join("\n") + "\n");
        }
        return res;
      } catch (err) {
        return reply.status(400).send({ error: "bad_query", message: (err as Error).message });
      }
    });
  }
}
