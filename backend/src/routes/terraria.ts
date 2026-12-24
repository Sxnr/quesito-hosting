// =========================================================
// RUTAS — Servidores de Terraria
// =========================================================

import type { FastifyInstance, FastifyReply } from "fastify";
import fs from "fs";
import { extractToTemp, isArchiveName, stagedPath } from "../utils/fileManager";
import path from "path";
import * as plugins from "../terraria/plugins";
import { pipeline } from "stream/promises";
import { TR_CONFIG, type TerrariaFlavor } from "../config/terraria";
import type { TerrariaInstance } from "../terraria/TerrariaInstance";
import { atLeast, type Access, type Level } from "../services/permissions";

type Id = { Params: { id: string } };

function fail(reply: FastifyReply, err: unknown, code = "error") {
  const e = err as Error & { statusCode?: number };
  return reply.status(e.statusCode || 500).send({ error: code, message: e.message });
}

export default async function terrariaRoutes(fastify: FastifyInstance) {
  const authed = { preHandler: [fastify.authenticate] };
  const admin = { preHandler: [fastify.requireAdmin] };
  const owner = { preHandler: [fastify.requireServer("terraria", "owner")] };
  const can = (level: Level) => ({ preHandler: [fastify.requireServer("terraria", level)] });
  const tr = () => fastify.terraria;

  const rowOr404 = async (idStr: string, reply: FastifyReply) => {
    const id = parseInt(idStr);
    const row = Number.isNaN(id) ? null : await tr().get(id);
    if (!row) { reply.status(404).send({ error: "not_found" }); return null; }
    return row;
  };

  fastify.get("/api/terraria", authed, async (request) => ({
    servers: await fastify.perms.filterList(request.user, "terraria", await tr().list()),
    flavors: TR_CONFIG.flavors,
    portRange: [TR_CONFIG.basePort, TR_CONFIG.basePort + TR_CONFIG.portScanLimit - 1],
  }));

  fastify.get<{ Querystring: { flavor?: string } }>("/api/terraria/versions", admin, async (request) => ({
    versions: await tr().versions(request.query.flavor === "tshock" ? "tshock" : "vanilla"),
  }));

  fastify.post<{ Body: Record<string, unknown> }>("/api/terraria", admin, async (request, reply) => {
    const b = request.body ?? {};
    const user = request.user as { id?: number };
    try {
      const row = await tr().create({
        name: String(b.name ?? ""),
        description: b.description ? String(b.description) : undefined,
        flavor: (b.flavor === "tshock" ? "tshock" : "vanilla") as TerrariaFlavor,
        version: String(b.version ?? ""),
        maxPlayers: Number(b.maxPlayers ?? 8),
        password: b.password ? String(b.password) : undefined,
        worldName: b.worldName ? String(b.worldName) : undefined,
        worldSize: Number(b.worldSize ?? 2),
        difficulty: Number(b.difficulty ?? 0),
        seed: b.seed ? String(b.seed) : undefined,
        motd: b.motd ? String(b.motd) : undefined,
        createdBy: user.id || undefined,
      });
      return { success: true, server: tr().withRuntime(row) };
    } catch (err) {
      return fail(reply, err, "create_error");
    }
  });

  fastify.get<Id>("/api/terraria/:id", can("view"), async (request, reply) => {
    const row = await rowOr404(request.params.id, reply);
    if (!row) return;
    const access = (request as typeof request & { access?: Access }).access;
    return { server: { ...tr().withRuntime(row), access }, worlds: tr().listWorlds(row) };
  });

  fastify.put<Id & { Body: Record<string, unknown> }>("/api/terraria/:id", can("manage"), async (request, reply) => {
    const b = request.body ?? {};
    try {
      const row = await tr().update(parseInt(request.params.id), {
        name: b.name as string | undefined,
        description: b.description as string | null | undefined,
        maxPlayers: b.maxPlayers as number | undefined,
        password: b.password as string | null | undefined,
        worldName: b.worldName as string | undefined,
        worldSize: b.worldSize as number | undefined,
        difficulty: b.difficulty as number | undefined,
        seed: b.seed as string | null | undefined,
        motd: b.motd as string | null | undefined,
        publicListed: b.publicListed as boolean | undefined,
        autoRestart: b.autoRestart as boolean | undefined,
      });
      return { success: true, server: tr().withRuntime(row), message: "Guardado. Reinicia el servidor para aplicar los cambios." };
    } catch (err) {
      return fail(reply, err, "update_error");
    }
  });

  fastify.delete<Id>("/api/terraria/:id", owner, async (request, reply) => {
    try {
      await tr().remove(parseInt(request.params.id));
      fastify.trBackups.removeAllFiles(parseInt(request.params.id)); // las filas se borran en cascada
      await fastify.perms.removeServer("terraria", parseInt(request.params.id));
      return { success: true };
    } catch (err) {
      return fail(reply, err, "delete_error");
    }
  });

  for (const action of ["start", "stop", "restart"] as const) {
    fastify.post<Id>(`/api/terraria/:id/${action}`, can("operate"), async (request, reply) => {
      try {
        const id = parseInt(request.params.id);
        // restart/stop esperan a que el proceso guarde y cierre: no se bloquea la respuesta
        if (action === "start") await tr().start(id);
        else void tr()[action](id).catch((err) => tr().mem(id).log(`[Panel] ${(err as Error).message}`, "ERROR"));
        return { success: true };
      } catch (err) {
        return fail(reply, err, `${action}_error`);
      }
    });
  }

  fastify.post<Id>("/api/terraria/:id/reinstall", can("files"), async (request, reply) => {
    const row = await rowOr404(request.params.id, reply);
    if (!row) return;
    if (tr().mem(row.id).isRunning) return reply.status(409).send({ error: "running", message: "Apaga el servidor primero" });
    void tr().install(row).catch((err) => tr().mem(row.id).log(`[Panel] Falló la instalación: ${(err as Error).message}`, "ERROR"));
    return { success: true };
  });

  fastify.put<Id & { Body: { subdomain: string | null } }>("/api/terraria/:id/subdomain", owner, async (request, reply) => {
    try {
      const row = await tr().setSubdomain(parseInt(request.params.id), request.body?.subdomain || null);
      return { success: true, server: tr().withRuntime(row) };
    } catch (err) {
      return fail(reply, err, "dns_error");
    }
  });

  // ── Mundos ────────────────────────────────────────────

  fastify.get<Id & { Querystring: { file?: string } }>("/api/terraria/:id/world/download", can("manage"), async (request, reply) => {
    const row = await rowOr404(request.params.id, reply);
    if (!row) return;
    try {
      const file = tr().worldPath(row, request.query.file || "");
      reply.header("Content-Type", "application/octet-stream");
      reply.header("Content-Disposition", `attachment; filename="${path.basename(file)}"`);
      return reply.send(fs.createReadStream(file));
    } catch (err) {
      return fail(reply, err);
    }
  });

  // Importa un mundo ya subido por partes: un .wld suelto o un .zip/.rar que lo traiga
  fastify.post<Id & { Body: { upload?: string; fileName?: string } }>("/api/terraria/:id/world/import", can("manage"), async (request, reply) => {
    const row = await rowOr404(request.params.id, reply);
    if (!row) return;
    const base = tr().dir(row);
    let staged: string;
    try {
      staged = stagedPath(base, String(request.body?.upload ?? ""));
    } catch (err) {
      return fail(reply, err, "upload_error");
    }
    let tmp: string | null = null;
    try {
      let wld = staged;
      let name = String(request.body?.fileName || "Mundo.wld");
      if (isArchiveName(name)) {
        tmp = await extractToTemp(base, staged);
        const found: string[] = [];
        const walk = (d: string) => {
          for (const e of fs.readdirSync(d, { withFileTypes: true })) {
            const p = path.join(d, e.name);
            if (e.isDirectory()) walk(p);
            else if (/\.wld$/i.test(e.name)) found.push(p);
          }
        };
        walk(tmp);
        if (!found.length) throw Object.assign(new Error("No hay ningún .wld dentro del archivo"), { statusCode: 400 });
        // Si trae varios, el más pesado (normalmente el mundo principal)
        found.sort((a, b) => fs.statSync(b).size - fs.statSync(a).size);
        wld = found[0];
        name = path.basename(wld);
      } else if (!/\.wld$/i.test(name)) {
        throw Object.assign(new Error("Sube un mundo .wld (o un .zip que lo contenga)"), { statusCode: 400 });
      }
      await tr().importWorld(row, wld, name);
      return { success: true, message: `Mundo "${path.basename(name, ".wld")}" cargado. Enciende el servidor para usarlo.` };
    } catch (err) {
      return fail(reply, err, "upload_error");
    } finally {
      fs.rmSync(staged, { force: true });
      if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  // ── Plugins de TShock ─────────────────────────────────
  // Instalar un plugin es instalar código: nivel "Archivos".
  const pluginFail = (reply: FastifyReply, err: unknown) => {
    if (err instanceof plugins.PluginError) return reply.status(err.status).send({ error: "plugins", message: err.message });
    const e = err as Error & { statusCode?: number };
    const msg = /timeout|aborted/i.test(e.message) ? "GitHub no respondió a tiempo" : e.message;
    return reply.status(e.statusCode || 500).send({ error: "plugins", message: msg });
  };
  const tshockRow = async (idStr: string, reply: FastifyReply) => {
    const row = await rowOr404(idStr, reply);
    if (row && row.flavor !== "tshock") { reply.status(400).send({ error: "plugins", message: "Los plugins son solo para servidores TShock" }); return null; }
    return row;
  };

  fastify.get<Id>("/api/terraria/:id/plugins", can("files"), async (request, reply) => {
    const row = await tshockRow(request.params.id, reply);
    if (!row) return;
    return { plugins: plugins.list(tr().dir(row)) };
  });

  fastify.get<Id>("/api/terraria/:id/plugins/updates", { ...can("files"), config: { rateLimit: { max: 6, timeWindow: "1 minute" } } }, async (request, reply) => {
    const row = await tshockRow(request.params.id, reply);
    if (!row) return;
    return { updates: await plugins.checkUpdates(tr().dir(row)) };
  });

  fastify.post<Id & { Body: { repo?: string; upload?: string; fileName?: string } }>(
    "/api/terraria/:id/plugins",
    { ...can("files"), config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const row = await tshockRow(request.params.id, reply);
      if (!row) return;
      const dir = tr().dir(row);
      const running = tr().mem(row.id).isRunning;
      const later = running ? " Reinicia el servidor para cargarlo." : "";
      try {
        if (request.body?.repo) {
          const r = await plugins.installGithub(dir, String(request.body.repo));
          return { files: r.files, message: `Instalado ${r.files.join(", ")} (${r.tag}).${later}` };
        }
        const staged = stagedPath(dir, String(request.body?.upload ?? ""));
        try {
          const files = await plugins.installUpload(dir, staged, String(request.body?.fileName ?? ""));
          return { files, message: `Instalado ${files.join(", ")}.${later}` };
        } finally {
          fs.rmSync(staged, { force: true });
        }
      } catch (err) {
        return pluginFail(reply, err);
      }
    },
  );

  fastify.delete<{ Params: { id: string; file: string } }>("/api/terraria/:id/plugins/:file", can("files"), async (request, reply) => {
    const row = await tshockRow(request.params.id, reply);
    if (!row) return;
    try {
      plugins.remove(tr().dir(row), request.params.file);
      return { success: true };
    } catch (err) {
      return pluginFail(reply, err);
    }
  });

  // ── Consola en vivo ───────────────────────────────────

  fastify.get<Id & { Querystring: { ticket?: string } }>("/api/terraria/:id/console/ws", { websocket: true }, (socket, request) => {
    const ws = socket;
    const id = parseInt(request.params.id);
    void (async () => {
      const user = await fastify.userFromToken(request.query.ticket);
      const access = user && !Number.isNaN(id) ? await fastify.perms.access(user, "terraria", id) : null;
      if (!access) {
        ws.send(JSON.stringify({ type: "error", message: "No autorizado" }));
        ws.close();
        return;
      }
      if (ws.readyState !== ws.OPEN) return; // cerró mientras se validaba
      attach(atLeast(access, "operate"));
    })();

    function attach(canCommand: boolean) {
      let inst: TerrariaInstance;
      try {
        inst = tr().mem(id);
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
      ws.on("message", (raw: Buffer) => {
        try {
          const msg = JSON.parse(raw.toString());
          // Solo quien puede operar el servidor manda comandos
          if (msg.type === "command" && canCommand && typeof msg.command === "string" && msg.command.trim()) {
            inst.sendCommand(msg.command.trim());
          }
        } catch { /* mensaje inválido */ }
      });
      const cleanup = () => {
        inst.off("console", onLine);
        inst.off("status", status);
        inst.off("players", status);
      };
      ws.on("close", cleanup);
      ws.on("error", cleanup);
    }
  });
}
