// =========================================================
// MINECRAFT ROUTES — API REST completa del módulo
// =========================================================

import type { FastifyInstance } from "fastify";
import path from "path";
import fs from "fs";
import { fetchVersions } from "../minecraft/jars";
import { PlayersError } from "../minecraft/players";
import type { WizardSettings } from "../minecraft/manage";
import { expiryFrom } from "./minecraftManage";
import { MC_CONFIG } from "../config/minecraft";
import { atLeast, type Access } from "../services/permissions";
import { asError, errMsg } from '../utils/errors';


// Propiedades que abren puertos o accesos remotos: solo un admin las toca
const ADMIN_ONLY_PROPS = /^(server-port|server-ip|query\.port|enable-query|enable-rcon|rcon\.|management-server|enable-jmx-monitoring)/;

export default async function minecraftRoutes(fastify: FastifyInstance) {

  fastify.get(
    "/api/minecraft",
    {
      preHandler: [fastify.authenticate],
    },
    async (request) => {
      const all = await fastify.minecraft.listInstances();
      const instances = await fastify.perms.filterList(request.user, "minecraft", all);
      return { instances };
    },
  );


  fastify.post<{
    Body: {
      name: string;
      description?: string;
      software: string;
      version: string;
      edition: string;
      port?: number;
      ramMb?: number;
      settings?: WizardSettings;
      hours?: number | null;
      download?: boolean;
    };
  }>(
    "/api/minecraft",
    {
      preHandler: [fastify.requireAdmin],
    },
    async (request, reply) => {
      const user = request.user as { id: number };
      const { name, description, software, version, edition } = request.body;
      const port = request.body.port
        ? parseInt(String(request.body.port)) || undefined
        : undefined;
      const ramMb = request.body.ramMb
        ? parseInt(String(request.body.ramMb)) || 1024
        : 1024;

      if (!name || !software || !version || !edition) {
        return reply.status(400).send({
          error: "missing_fields",
          message: "name, software, version y edition son requeridos",
        });
      }

      try {
        const instance = await fastify.minecraft.createInstance({
          name,
          description,
          software,
          version,
          edition,
          port,
          ramMb,
          settings: request.body.settings,
          expiresAt: expiryFrom(request.body.hours),
          createdBy: user.id
            ? parseInt(String(user.id)) || undefined
            : undefined,
        });
        // El asistente pide bajar el servidor de una vez (queda listo para encender)
        if (request.body.download) {
          fastify.minecraft.downloadJar(software, version).catch((e) => fastify.log.error(`JAR: ${(e as Error).message}`));
        }
        return { success: true, instance };
      } catch (err) {
        if (err instanceof PlayersError) return reply.status(err.status).send({ error: "create_error", message: err.message });
        const e = asError(err);
        fastify.log.error(err);
        return reply
          .status(e.statusCode || 500)
          .send({ error: "create_error", message: e.message });
      }
    },
  );

  fastify.get<{ Params: { id: string } }>(
    "/api/minecraft/:id",
    {
      preHandler: [fastify.requireServer("minecraft", "view")],
    },
    async (request, reply) => {
      const id = parseInt(request.params.id);
      if (isNaN(id)) return reply.status(400).send({ error: "invalid_id" });

      const row = await fastify.minecraft.getInstance(id);
      if (!row) return reply.status(404).send({ error: "not_found" });

      let status = "offline";
      let playerCount = 0;
      let players: string[] = [];

      try {
        const mem = fastify.minecraft.getInstance_mem(id);
        status = mem.status;
        playerCount = mem.playerCount;
        players = mem.players;
      } catch {}

      const access = (request as typeof request & { access?: string }).access;
      return { ...row, status, playerCount, players, access };
    },
  );

  fastify.delete<{ Params: { id: string } }>(
    "/api/minecraft/:id",
    {
      preHandler: [fastify.requireServer("minecraft", "owner")],
    },
    async (request, reply) => {

      const id = parseInt(request.params.id);
      if (isNaN(id)) return reply.status(400).send({ error: "invalid_id" });

      try {
        await fastify.minecraft.deleteInstance(id);
        fastify.mcBackups.removeAllFiles(id); // las filas se borran en cascada
        await fastify.perms.removeServer("minecraft", id);
        return { success: true };
      } catch (err) {
        return reply
          .status(500)
          .send({ error: "delete_error", message: errMsg(err) });
      }
    },
  );

  fastify.post<{ Params: { id: string } }>(
    "/api/minecraft/:id/start",
    {
      preHandler: [fastify.requireServer("minecraft", "operate")],
    },
    async (request, reply) => {
      const id = parseInt(request.params.id);
      if (isNaN(id)) return reply.status(400).send({ error: "invalid_id" });

      try {
        await fastify.minecraft.startInstance(id);
        return { success: true, message: "Servidor iniciando..." };
      } catch (err) {
        const e = asError(err);
        return reply
          .status(e.statusCode || 500)
          .send({ error: "start_error", message: e.message });
      }
    },
  );

  fastify.post<{ Params: { id: string } }>(
    "/api/minecraft/:id/stop",
    {
      preHandler: [fastify.requireServer("minecraft", "operate")],
    },
    async (request, reply) => {
      const id = parseInt(request.params.id);
      if (isNaN(id)) return reply.status(400).send({ error: "invalid_id" });

      try {
        await fastify.minecraft.stopInstance(id);
        return { success: true, message: "Servidor deteniéndose..." };
      } catch (err) {
        return reply
          .status(500)
          .send({ error: "stop_error", message: errMsg(err) });
      }
    },
  );

  fastify.post<{ Params: { id: string } }>(
    "/api/minecraft/:id/restart",
    {
      preHandler: [fastify.requireServer("minecraft", "operate")],
    },
    async (request, reply) => {
      const id = parseInt(request.params.id);
      if (isNaN(id)) return reply.status(400).send({ error: "invalid_id" });

      try {
        await fastify.minecraft.restartInstance(id);
        return { success: true, message: "Servidor reiniciando..." };
      } catch (err) {
        return reply
          .status(500)
          .send({ error: "restart_error", message: errMsg(err) });
      }
    },
  );


  fastify.post<{
    Params: { id: string };
    Body: { command: string };
  }>(
    "/api/minecraft/:id/command",
    {
      preHandler: [fastify.requireServer("minecraft", "operate")],
    },
    async (request, reply) => {
      const id = parseInt(request.params.id);
      if (isNaN(id)) return reply.status(400).send({ error: "invalid_id" });

      const { command } = request.body;
      if (!command?.trim()) {
        return reply.status(400).send({ error: "missing_command" });
      }

      try {
        const instance = fastify.minecraft.getInstance_mem(id);
        if (!instance.isRunning) {
          return reply.status(400).send({
            error: "not_running",
            message: "El servidor no está corriendo",
          });
        }

        instance.sendCommand(command);
        void fastify.mcStability.recordCommand(id, request.user as { id?: number; username?: string }, command).catch(() => {});
        return { success: true };
      } catch (err) {
        return reply
          .status(500)
          .send({ error: "command_error", message: errMsg(err) });
      }
    },
  );

  fastify.get<{ Params: { id: string } }>(
    "/api/minecraft/:id/console",
    {
      preHandler: [fastify.requireServer("minecraft", "view")],
    },
    async (request, reply) => {
      const id = parseInt(request.params.id);
      if (isNaN(id)) return reply.status(400).send({ error: "invalid_id" });

      try {
        const instance = fastify.minecraft.getInstance_mem(id);
        return { lines: instance.consoleLog };
      } catch {
        return { lines: [] };
      }
    },
  );

  fastify.put<{
    Params: { id: string };
    Body: {
      properties: Record<string, unknown>;
      ramMb?: number;
      javaFlags?: string;
      javaPath?: string | null;
      publicListed?: boolean;
      autoRestart?: boolean;
    };
  }>(
    "/api/minecraft/:id/config",
    {
      preHandler: [fastify.requireServer("minecraft", "manage")],
    },
    async (request, reply) => {

      const id = parseInt(request.params.id);
      if (isNaN(id)) return reply.status(400).send({ error: "invalid_id" });

      // RAM, Java y puertos afectan a todo el host: solo el admin o el dueño del servidor
      const isAdmin = atLeast((request as { access?: Access }).access, "owner");
      const { properties, publicListed, autoRestart } = request.body;
      const ramMb = isAdmin ? request.body.ramMb : undefined;
      const javaFlags = isAdmin ? request.body.javaFlags : undefined;
      const javaPath = isAdmin ? request.body.javaPath : undefined;
      // Solo se acepta un Java detectado en el host ("" = automático)
      if (javaPath !== undefined && javaPath !== null && javaPath !== "") {
        const known = fastify.minecraft.listJava().some((j) => j.path === javaPath);
        if (!known) return reply.status(400).send({ error: "invalid_java", message: "Java no reconocido" });
      }
      const row = await fastify.minecraft.getInstance(id);
      if (!row) return reply.status(404).send({ error: "not_found" });

      // Lee las propiedades ya existentes en el archivo para no perder las
      // claves que Minecraft agrega al iniciar (level-seed, etc.)
      const propsPath = path.join(MC_CONFIG.serversDir, row.folder_name, "server.properties");
      const existing: Record<string, string> = {};
      try {
        const content = fs.readFileSync(propsPath, "utf8");
        for (const line of content.split("\n")) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith("#")) continue;
          const idx = trimmed.indexOf("=");
          if (idx === -1) continue;
          existing[trimmed.slice(0, idx).trim()] = trimmed.slice(idx + 1).trim();
        }
      } catch {
        // El archivo aún no existe: se crea desde cero
      }

      const coerced = Object.fromEntries(
        Object.entries(properties ?? {})
          .filter(([k]) => isAdmin || !ADMIN_ONLY_PROPS.test(k))
          .map(([k, v]) => [k, v == null ? "" : String(v).replace(/[\r\n]/g, " ")]),
      );
      const merged = { ...existing, ...coerced };

      await fastify.db.query(
        `UPDATE minecraft_instances
         SET properties = $1,
             ram_mb = COALESCE($2, ram_mb),
             java_flags = COALESCE($3, java_flags),
             java_path = CASE WHEN $5::boolean THEN NULLIF($6, '') ELSE java_path END,
             public_listed = COALESCE($7, public_listed),
             auto_restart = COALESCE($8, auto_restart)
         WHERE id = $4`,
        [JSON.stringify(merged), ramMb || null, javaFlags ?? null, id,
         javaPath !== undefined, javaPath ?? "", typeof publicListed === "boolean" ? publicListed : null,
         typeof autoRestart === "boolean" ? autoRestart : null],
      );

      const instanceDir = path.join(MC_CONFIG.serversDir, row.folder_name);
      const lines = [
        "#Minecraft server properties",
        "#Edited via ServerOS Dashboard",
        "",
        ...Object.entries(merged).map(([k, v]) => `${k}=${v}`),
      ];
      fs.writeFileSync(
        path.join(instanceDir, "server.properties"),
        lines.join("\n"),
      );

      return {
        success: true,
        message: "Configuración guardada. Reinicia el servidor para aplicar cambios.",
      };
    },
  );


  fastify.get<{
    Querystring: { software: string };
  }>(
    "/api/minecraft/software/versions",
    {
      preHandler: [fastify.authenticate],
    },
    async (request, reply) => {
      const { software } = request.query;
      try {
        const versions = await fetchVersions(software);
        return { versions };
      } catch (err) {
        return reply
          .status(500)
          .send({ error: "fetch_error", message: errMsg(err) });
      }
    },
  );

  fastify.post<{
    Params: { id: string };
  }>(
    "/api/minecraft/:id/download-jar",
    {
      preHandler: [fastify.requireServer("minecraft", "manage")],
    },
    async (request, reply) => {

      const id = parseInt(request.params.id);
      if (isNaN(id)) return reply.status(400).send({ error: "invalid_id" });

      const row = await fastify.minecraft.getInstance(id);
      if (!row) return reply.status(404).send({ error: "not_found" });

      fastify.minecraft
        .downloadJar(row.software, row.version)
        .then(() =>
          fastify.log.info(`JAR ${row.software} ${row.version} descargado`),
        )
        .catch((err) =>
          fastify.log.error(`Error descargando JAR: ${err.message}`),
        );

      return {
        success: true,
        message: `Descargando ${row.software} ${row.version}...`,
      };
    },
  );

  fastify.get<{
    Params: { id: string };
    Querystring: { software: string; version: string };
  }>(
    "/api/minecraft/:id/download-progress",
    {
      // EventSource no manda cabeceras: se usa un ticket de un solo uso
      preHandler: [async (request, reply) => {
        const user = await fastify.userFromToken((request.query as { ticket?: string }).ticket);
        if (!user) return reply.status(401).send({ error: "unauthorized" });
      }],
    },
    async (request, reply) => {
      const { software, version } = request.query;

      reply.raw.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      });

      const send = (data: object) =>
        reply.raw.write(`data: ${JSON.stringify(data)}\n\n`);
      let closed = false;

      request.raw.on("close", () => {
        closed = true;
      });

      const interval = setInterval(() => {
        if (closed) {
          clearInterval(interval);
          return;
        }

        const progress = fastify.minecraft.getDownloadProgress(
          software,
          version,
        );

        if (!progress) {
          send({
            percent: 0,
            status: "downloading",
            message: "Iniciando descarga...",
          });
          return;
        }

        send(progress);

        if (progress.status === "done" || progress.status === "error") {
          clearInterval(interval);
          reply.raw.end();
        }
      }, 500);
    },
  );

  fastify.get<{
    Params: { id: string };
    Querystring: { ticket?: string };
  }>(
    "/api/minecraft/:id/console/ws",
    {
      websocket: true,
    },
    (socket, request) => {
      const ws = socket;
      const token = (request.query as { ticket?: string }).ticket;

      if (!token) {
        ws.send(JSON.stringify({ type: "error", message: "No autorizado" }));
        ws.close();
        return;
      }

      const id = parseInt(request.params.id);
      void (async () => {
        const user = await fastify.userFromToken(token);
        const access = user && !isNaN(id) ? await fastify.perms.access(user, "minecraft", id) : null;
        if (!access) {
          ws.send(JSON.stringify({ type: "error", message: "No autorizado" }));
          ws.close();
          return;
        }
        if (ws.readyState !== ws.OPEN) return; // cerró mientras se validaba
        attach(atLeast(access, "operate"), user!);
      })();

      // Conecta la consola una vez verificado el acceso
      function attach(canCommand: boolean, user: { id?: number; username?: string }) {
        let instance: ReturnType<typeof fastify.minecraft.getInstance_mem> | null = null;

        try {
          instance = fastify.minecraft.getInstance_mem(id);
        } catch {
          ws.send(JSON.stringify({ type: "error", message: "Instancia no encontrada" }));
          ws.close();
          return;
        }

        if (instance.consoleLog.length > 0) {
          ws.send(JSON.stringify({ type: "history", lines: instance.consoleLog }));
        }

        ws.send(
          JSON.stringify({
            type: "status",
            status: instance.status,
            playerCount: instance.playerCount,
            players: instance.players,
          }),
        );

        const onConsole = (msg: unknown) => {
          if (ws.readyState !== ws.OPEN) return;
          ws.send(JSON.stringify({ type: "console", line: msg }));
        };

        const onStatus = (status: string) => {
          if (ws.readyState !== ws.OPEN) return;
          ws.send(
            JSON.stringify({
              type: "status",
              status,
              playerCount: instance!.playerCount,
              players: instance!.players,
            }),
          );
        };

        const onPlayerJoin = (name: string) => {
          if (ws.readyState !== ws.OPEN) return;
          ws.send(
            JSON.stringify({
              type: "playerJoin",
              player: name,
              playerCount: instance!.playerCount,
              players: instance!.players,
            }),
          );
        };

        const onPlayerLeave = (name: string) => {
          if (ws.readyState !== ws.OPEN) return;
          ws.send(
            JSON.stringify({
              type: "playerLeave",
              player: name,
              playerCount: instance!.playerCount,
              players: instance!.players,
            }),
          );
        };

        instance.on("console", onConsole);
        instance.on("status", onStatus);
        instance.on("playerJoin", onPlayerJoin);
        instance.on("playerLeave", onPlayerLeave);

        ws.on("message", (raw: Buffer) => {
          try {
            const msg = JSON.parse(raw.toString());
            // Solo quien puede operar el servidor manda comandos
            if (msg.type === "command" && canCommand && msg.command?.trim()) {
              if (instance!.isRunning) {
                instance!.sendCommand(msg.command.trim());
                void fastify.mcStability.recordCommand(id, user, msg.command).catch(() => {});
              }
            }
            if (msg.type === "ping") {
              ws.send(JSON.stringify({ type: "pong" }));
            }
          } catch {}
        });

        const cleanup = () => {
          instance!.off("console", onConsole);
          instance!.off("status", onStatus);
          instance!.off("playerJoin", onPlayerJoin);
          instance!.off("playerLeave", onPlayerLeave);
        };

        ws.on("close", cleanup);
        ws.on("error", cleanup);
      }
    },
  );
}
