// =========================================================
// REGISTROS — Descargar la consola guardada en disco
//   GET /api/:game/:id/logs                 → lista (actual + rotados)
//   GET /api/:game/:id/logs/download?file=  → descarga un archivo
// Basta con poder ver el servidor (mismo nivel que la consola).
// =========================================================

import fs from "fs";
import type { FastifyInstance } from "fastify";
import { listLogs, resolveLog, type LogKind } from "../utils/diskLog";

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
  }
}
