// =========================================================
// MAPA DEL MUNDO (BlueMap) dentro del panel
//   GET  /api/minecraft/:id/world/map           → estado (ver)
//   POST /api/minecraft/:id/world/map/install   → instalar BlueMap (archivos)
//   POST /api/minecraft/:id/world/map/session   → cookie para ver el mapa (ver)
//   GET  /api/minecraft/:id/map/*               → el mapa (con la cookie)
//
// El navegador no puede mandar el token del panel dentro de un
// <iframe>, así que se pide una cookie HttpOnly que solo viaja a
// /api/minecraft/:id/map/ y dura 2 horas. Cada petición vuelve a
// comprobar que el usuario sigue teniendo permiso para ver el servidor.
// =========================================================

import crypto from "crypto";
import http from "http";
import path from "path";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { MC_CONFIG } from "../config/minecraft";
import type { MinecraftInstance } from "../minecraft/MinecraftInstance";
import { PlayersError } from "../minecraft/players";
import { BLUEMAP_PROJECT, bluemapInstalled, configureMap, mapPort, readMapConfig, safeMapPath } from "../minecraft/bluemap";
import { AddonError, install, targetFor } from "../minecraft/addons";

type Id = { Params: { id: string } };

const COOKIE = "quesito_map";
const TTL_MS = 2 * 3600_000;
const MAX_SESSIONS = 500;
interface Session { userId: number; serverId: number; expires: number; checkedAt: number }
const sessions = new Map<string, Session>();

function readCookie(req: FastifyRequest, name: string): string | null {
  const raw = req.headers.cookie;
  if (!raw) return null;
  for (const part of raw.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

function sweep(): void {
  const now = Date.now();
  for (const [k, s] of sessions) if (s.expires < now) sessions.delete(k);
  while (sessions.size > MAX_SESSIONS) sessions.delete(sessions.keys().next().value as string);
}

// El mapa se muestra dentro del panel: se permite enmarcarlo desde el
// mismo sitio (y desde el panel de desarrollo, si se configuró CORS_ORIGIN).
function frameAncestors(): string {
  const extra = (process.env.CORS_ORIGIN || "").split(",").map((o) => o.trim()).filter((o) => /^https?:\/\/[\w.:-]+$/.test(o));
  return ["'self'", ...extra].join(" ");
}

const HOP = new Set(["connection", "keep-alive", "transfer-encoding", "set-cookie", "server", "x-powered-by"]);

export default async function minecraftMapRoutes(fastify: FastifyInstance) {
  const need = (lvl: "view" | "files") => ({ preHandler: [fastify.requireServer("minecraft", lvl)] });

  const load = async (id: string) => {
    const row = await fastify.minecraft.getInstance(Number(id));
    if (!row) throw new PlayersError("Servidor no encontrado", 404);
    const dir = path.join(MC_CONFIG.serversDir, row.folder_name);
    let inst: MinecraftInstance | null = null;
    try { inst = fastify.minecraft.getInstance_mem(row.id); } catch { /* no cargado */ }
    let kind: "plugin" | "mod" | null = null;
    try { kind = targetFor(row.software, row.version, dir).kind; } catch { /* vanilla */ }
    return { row, dir, inst, kind, online: inst?.status === "online" };
  };

  const fail = (reply: FastifyReply, err: unknown) => {
    const e = err as Error;
    if (e instanceof PlayersError || e instanceof AddonError) return reply.status(e.status).send({ error: "map", message: e.message });
    fastify.log.error(`Mapa: ${e.message}`);
    return reply.status(500).send({ error: "map", message: e.message });
  };

  // ¿Responde BlueMap en su puerto?
  const reachable = (port: number) => new Promise<boolean>((resolve) => {
    const req = http.request({ host: "127.0.0.1", port, path: "/settings.json", method: "GET", timeout: 1500 }, (res) => {
      res.resume();
      resolve((res.statusCode ?? 500) < 500);
    });
    req.on("error", () => resolve(false));
    req.on("timeout", () => { req.destroy(); resolve(false); });
    req.end();
  });

  fastify.get<Id>("/api/minecraft/:id/world/map", need("view"), async (request, reply) => {
    try {
      const { row, dir, kind, online } = await load(request.params.id);
      if (!kind) return { supported: false, installed: false };
      const installed = bluemapInstalled(dir);
      const config = readMapConfig(dir, kind);
      const ready = installed && online && config.port !== null && config.localOnly && await reachable(config.port);
      return { supported: true, installed, online, config, ready, expectedPort: mapPort(row.id) };
    } catch (err) { return fail(reply, err); }
  });

  fastify.post<Id>("/api/minecraft/:id/world/map/install", need("files"), async (request, reply) => {
    try {
      const { row, dir, kind, inst, online } = await load(request.params.id);
      if (!kind) throw new PlayersError("El mapa necesita Paper, Purpur, Spigot, Fabric, Forge o NeoForge");
      if (!bluemapInstalled(dir)) await install(targetFor(row.software, row.version, dir), "modrinth", BLUEMAP_PROJECT);
      const changed = configureMap(dir, kind, row.id);
      if (changed && online && inst) inst.sendCommand("bluemap reload");
      const config = readMapConfig(dir, kind);
      const message = !config.generated
        ? (inst?.isRunning ? "BlueMap instalado: reinicia el servidor para activarlo" : "BlueMap instalado: enciende el servidor para activarlo")
        : changed ? "Mapa configurado: empieza a dibujarse en unos segundos" : "El mapa ya estaba listo";
      return { success: true, message };
    } catch (err) { return fail(reply, err); }
  });

  fastify.post<Id>("/api/minecraft/:id/world/map/session", need("view"), async (request, reply) => {
    sweep();
    const serverId = Number(request.params.id);
    const token = crypto.randomBytes(32).toString("base64url");
    sessions.set(token, { userId: (request.user as { id: number }).id, serverId, expires: Date.now() + TTL_MS, checkedAt: Date.now() });
    const secure = String(request.headers.origin || request.headers.referer || "").startsWith("https://") || request.headers["x-forwarded-proto"] === "https";
    reply.header("Set-Cookie",
      `${COOKIE}=${token}; Path=/api/minecraft/${serverId}/map/; HttpOnly; SameSite=Strict; Max-Age=${TTL_MS / 1000}${secure ? "; Secure" : ""}`);
    return { url: `/api/minecraft/${serverId}/map/` };
  });

  const proxy = async (request: FastifyRequest<{ Params: { id: string; "*": string } }>, reply: FastifyReply) => {
    const serverId = Number(request.params.id);
    const token = readCookie(request, COOKIE);
    const s = token ? sessions.get(token) : undefined;
    if (!token || !s || s.expires < Date.now() || s.serverId !== serverId) {
      if (token && s && s.expires < Date.now()) sessions.delete(token);
      return reply.status(401).type("text/plain; charset=utf-8").send("La sesión del mapa venció: vuelve a abrir la pestaña Mundo.");
    }
    // Se revisa el permiso cada minuto (si te lo quitan, se corta)
    if (Date.now() - s.checkedAt > 60_000) {
      const user = await fastify.perms.user(s.userId);
      if (!user || !(await fastify.perms.can(user, "minecraft", serverId, "view"))) {
        sessions.delete(token);
        return reply.status(403).send();
      }
      s.checkedAt = Date.now();
    }

    const row = await fastify.minecraft.getInstance(serverId);
    if (!row) return reply.status(404).send();
    const dir = path.join(MC_CONFIG.serversDir, row.folder_name);
    let kind: "plugin" | "mod" = "plugin";
    try { kind = targetFor(row.software, row.version, dir).kind; } catch { /* plugin */ }
    const cfg = readMapConfig(dir, kind);
    if (!cfg.port || !cfg.localOnly) return reply.status(503).type("text/plain; charset=utf-8").send("El mapa todavía no está listo.");

    const rest = safeMapPath(request.params["*"] ?? "");
    if (rest === null) return reply.status(400).send();
    const q = request.url.indexOf("?");
    const search = q >= 0 ? request.url.slice(q) : "";

    return new Promise<void>((resolve) => {
      const upstream = http.request({
        host: "127.0.0.1", port: cfg.port as number, method: request.method === "HEAD" ? "HEAD" : "GET",
        path: rest + search, timeout: 15_000,
        headers: {
          accept: request.headers.accept ?? "*/*",
          "accept-encoding": request.headers["accept-encoding"] ?? "gzip",
          ...(request.headers["if-none-match"] ? { "if-none-match": request.headers["if-none-match"] } : {}),
          ...(request.headers["if-modified-since"] ? { "if-modified-since": request.headers["if-modified-since"] } : {}),
        },
      }, (res) => {
        reply.status(res.statusCode ?? 502);
        for (const [k, v] of Object.entries(res.headers)) if (v !== undefined && !HOP.has(k.toLowerCase())) reply.header(k, v);
        reply.header("Content-Security-Policy",
          `default-src 'self'; script-src 'self' 'unsafe-eval' blob:; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors ${frameAncestors()}`);
        reply.header("X-Frame-Options", "SAMEORIGIN");
        reply.header("Cross-Origin-Resource-Policy", "same-origin");
        reply.header("Referrer-Policy", "no-referrer");
        reply.send(res);
        res.on("end", resolve);
        res.on("error", () => resolve());
      });
      upstream.on("timeout", () => upstream.destroy(new Error("timeout")));
      upstream.on("error", () => {
        if (!reply.sent) reply.status(502).type("text/plain; charset=utf-8").send("El mapa no responde. ¿Está encendido el servidor?");
        resolve();
      });
      upstream.end();
    });
  };

  fastify.get<{ Params: { id: string; "*": string } }>("/api/minecraft/:id/map/*", proxy);
  // la portada del mapa (/map/ sin nada más)
  fastify.get<{ Params: { id: string; "*": string } }>("/api/minecraft/:id/map", proxy);
}
