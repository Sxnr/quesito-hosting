// =========================================================
// INDEX — Punto de entrada del servidor Fastify
// =========================================================

// El .env SIEMPRE primero: los archivos de config leen process.env al cargarse
import "dotenv/config";
import crypto from "crypto";
import { TpsMonitor } from "./minecraft/tpsMonitor";
import { LoadTestManager } from "./minecraft/loadTest";
import Fastify from "fastify";
import cors from "@fastify/cors";
import { corsOptions } from "./utils/corsOptions";
import jwt from "@fastify/jwt";
import websocket from "@fastify/websocket";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import helmet from "@fastify/helmet";
import { apiDocsEnabled, registerApiDocs } from "./plugins/apiDocs";
import { checkKey } from "./utils/secretBox";
import { flushAllLogsSync } from "./utils/diskLog";
import logsRoutes from "./routes/logs";
import addonsRoutes from "./routes/addons";
import minecraftPlayersRoutes from "./routes/minecraftPlayers";
import minecraftWorldRoutes from "./routes/minecraftWorld";
import minecraftMapRoutes from "./routes/minecraftMap";
import minecraftManageRoutes from "./routes/minecraftManage";
import minecraftEventsRoutes from "./routes/minecraftEvents";
import minecraftFriendsPackRoutes from "./routes/minecraftFriendsPack";
import minecraftProxyRoutes from "./routes/minecraftProxy";
import gamesRoutes from "./routes/games";
import { EventService } from "./minecraft/events";
import { StabilityService } from "./minecraft/stability";
import minecraftStabilityRoutes from "./routes/minecraftStability";
import { HeartbeatService } from "./services/heartbeat";
import { resumeRunning, saveRunning, shutdownAll, type Service } from "./services/lifecycle";
import type { FastifyRequest, FastifyReply } from "fastify";

import dbPlugin from "./plugins/db";
import authRoutes from "./routes/auth";
import { SessionService } from "./services/sessions";
import metricsRoutes from "./routes/metrics";
import processesRoutes from "./routes/processes";
import settingsRoutes from "./routes/settings";
import powerRoutes from "./routes/power";
import { BOT_CONFIG } from "./config/bots";
import { MC_CONFIG } from "./config/minecraft";
import { TR_CONFIG } from "./config/terraria";
import { TS_CONFIG } from "./config/teamspeak";
import { MinecraftManager } from "./minecraft/MinecraftManager";
import { DatabaseManager } from "./services/databases";
import { WebHostingManager } from "./services/webhosting";
import { BotManager } from "./bots/BotManager";
import { SharedSecrets } from "./services/sharedSecrets";
import botsExtraRoutes from "./routes/botsExtra";
import { DdnsService } from "./services/ddns";
import { BackupService } from "./minecraft/backups";
import { ScheduleService } from "./minecraft/scheduler";
import { TerrariaBackupService } from "./terraria/backups";
import { TeamSpeakBackupService } from "./teamspeak/backups";
import { BotBackupService } from "./bots/backups";
import { mirrorCatchUp, mirrorDir } from "./utils/backupMirror";
import { BackupGuard } from "./services/backupGuard";
import backupGuardRoutes from "./routes/backupGuard";
import storageRoutes from "./routes/storage";
import fleetRoutes from "./routes/fleet";
import notificationRoutes from "./routes/notifications";
import statsRoutes from "./routes/stats";
import hostRoutes from "./routes/host";
import modesRoutes from "./routes/modes";
import changesRoutes from "./routes/changes";
import communityRoutes from "./routes/community";
import { ChatService } from "./services/chat";
import { ModRequestService } from "./services/modRequests";
import { ChangeLog } from "./services/changes";
import { LimitsService } from "./services/limits";
import { treeUsage } from "./bots/processTree";
import { ModesService } from "./services/modes";
import { priv } from "./services/hostHealth";
import { powerOff } from "./services/power";
import { HostHealth } from "./services/hostHealth";
import { ServerStats } from "./services/serverStats";
import { Fleet, type FleetKind } from "./services/fleet";
import { NotificationService } from "./services/notifications";
import { WeeklySummary } from "./services/weekly";
import { MonitorService } from "./services/monitor";
import { RouterService } from "./minecraft/routerService";
import { TerrariaManager } from "./terraria/TerrariaManager";
import { TeamSpeakManager } from "./teamspeak/TeamSpeakManager";
import minecraftRoutes from "./routes/minecraft";
import minecraftImportRoutes from "./routes/minecraftImport";
import modpackRoutes from "./routes/modpacks";
import minecraftNetworkRoutes from "./routes/minecraftNetwork";
import databasesRoutes from "./routes/databases";
import dbConsoleRoutes from "./routes/dbConsole";
import adminerRoutes from "./routes/adminer";
import webhostingRoutes from "./routes/webhosting";
import webDeployRoutes from "./routes/webDeploy";
import botsRoutes from "./routes/bots";
import botWebhookRoutes from "./routes/botWebhook";
import backupRoutes from "./routes/backups";
import fileRoutes from "./routes/files";
import monitorRoutes from "./routes/monitor";
import eventsRoutes from "./routes/events";
import terrariaRoutes from "./routes/terraria";
import teamspeakRoutes from "./routes/teamspeak";
import publicRoutes from "./routes/public";
import { ChangelogService } from "./services/changelog";
import { registerActivityHooks } from "./services/activity";
import { registerAuditHook } from "./services/audit";
import auditRoutes from "./routes/audit";
import { PermissionService, atLeast, type Access, type DbUser, type Game, type Level } from "./services/permissions";

const fastify = Fastify({
  routerOptions: { ignoreTrailingSlash: true },
  logger: {
    transport: {
      target: "pino-pretty",
      options: { colorize: true },
    },
  },
});

declare module "fastify" {
  interface FastifyInstance {
    authenticate: (
      request: FastifyRequest,
      reply: FastifyReply,
    ) => Promise<void>;
    requireAdmin: (
      request: FastifyRequest,
      reply: FastifyReply,
    ) => Promise<void>;
    requireServer: (
      game: Game,
      need: Level,
      resolve?: (request: FastifyRequest) => Promise<number | null>,
    ) => (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
    userFromToken: (token: string | undefined) => Promise<DbUser | null>;
    perms: PermissionService;
    sessions: SessionService;
    chat: ChatService;
    modRequests: ModRequestService;
    minecraft: MinecraftManager;
    mcRouter: RouterService;
    ddns: DdnsService;
    mcBackups: BackupService;
    backupGuard: BackupGuard;
    mcSchedules: ScheduleService;
    mcEvents: EventService;
    mcStability: StabilityService;
    trBackups: TerrariaBackupService;
    trSchedules: ScheduleService;
    tsBackups: TeamSpeakBackupService;
    tsSchedules: ScheduleService;
    botBackups: BotBackupService;
    botSchedules: ScheduleService;
    monitor: MonitorService;
    changelog: ChangelogService;
    notifications: NotificationService;
    weekly: WeeklySummary;
    serverStats: ServerStats;
    hostHealth: HostHealth;
    mcTps: TpsMonitor;
    mcLoad: LoadTestManager;
    modes: ModesService;
    changes: ChangeLog;
    limits: LimitsService;
    fleet: Fleet;
    terraria: TerrariaManager;
    teamspeak: TeamSpeakManager;
    databases: DatabaseManager;
    web: WebHostingManager;
    bots: BotManager;
    sharedSecrets: SharedSecrets;
  }
}

async function bootstrap() {
  // Llave de cifrado de secretos (se crea sola la primera vez)
  try {
    checkKey();
  } catch (err) {
    fastify.log.error(`❌ Llave de cifrado: ${(err as Error).message}`);
    process.exit(1);
  }

  // Cabeceras de seguridad de la API (la CSP del panel la pone Nginx)
  await fastify.register(helmet, {
    contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
    crossOriginResourcePolicy: { policy: "same-site" },
    crossOriginEmbedderPolicy: false,
    // HTTPS lo termina Cloudflare
    strictTransportSecurity: false,
  });

  // Documentación de la API (/api/docs) solo con API_DOCS=1
  if (apiDocsEnabled()) await registerApiDocs(fastify);

  await fastify.register(cors, corsOptions());

  // Un DELETE/POST sin cuerpo pero con Content-Type JSON no es un error:
  // se toma como cuerpo vacío (el parser de Fastify sigue cuidando __proto__)
  const jsonParser = fastify.getDefaultJsonParser("error", "error");
  fastify.removeContentTypeParser("application/json");
  fastify.addContentTypeParser("application/json", { parseAs: "string" }, (req, body, done) => {
    if (typeof body === "string" && body.trim() === "") return done(null, undefined);
    jsonParser(req, String(body), done);
  });

  // Secreto JWT obligatorio: con un secreto por defecto cualquiera podría
  // firmar tokens de admin. En producción se exige uno largo.
  const jwtSecret = process.env.JWT_SECRET || "";
  if (jwtSecret.length < 32 || jwtSecret.startsWith("cambia_esto")) {
    if (process.env.NODE_ENV === "production") {
      fastify.log.fatal(
        "JWT_SECRET falta o es inseguro (mínimo 32 caracteres). Genera uno con: openssl rand -hex 48",
      );
      process.exit(1);
    }
    fastify.log.warn("⚠️ JWT_SECRET inseguro: solo se permite en desarrollo");
  }

  // Límite de peticiones: solo se aplica a las rutas que lo piden
  // (login), para frenar ataques de fuerza bruta.
  await fastify.register(rateLimit, {
    global: false,
    // Detrás de Cloudflare Tunnel + Nginx todas las peticiones llegan desde
    // 127.0.0.1: se usa la IP real del visitante que envía Cloudflare.
    keyGenerator: (req) =>
      (req.headers["cf-connecting-ip"] as string | undefined) || req.ip,
  });

  await fastify.register(jwt, {
    secret: jwtSecret || "dev-only-secret-no-usar-en-produccion",
    sign: { expiresIn: process.env.JWT_EXPIRES_IN || "8h" },
  });

  await fastify.register(websocket);

  await fastify.register(multipart, {
    limits: {
      fileSize: 1024 * 1024 * 1024,
    },
  });

  // Subidas por partes del administrador de archivos: el cuerpo llega como
  // stream (no se carga en memoria); el límite lo controla la propia ruta.
  fastify.addContentTypeParser("application/octet-stream", (_req, payload, done) => done(null, payload));

  await fastify.register(dbPlugin);

  // Permisos por servidor + usuario vigente según la base de datos
  const perms = new PermissionService(fastify.db);
  fastify.decorate("perms", perms);

  // Sesiones abiertas (cerrar a distancia, aviso de red nueva)
  const sessions = new SessionService(fastify.db, process.env.JWT_EXPIRES_IN || "8h");
  fastify.decorate("sessions", sessions);
  setInterval(() => { void sessions.prune(); }, 24 * 3600_000).unref();

  const unauthorized = (reply: FastifyReply) =>
    reply.status(401).send({ error: "unauthorized", message: "Token inválido o expirado" });

  // Verifica el JWT y que el usuario siga existiendo; el rol se toma de la
  // base de datos (así un cambio de rol o un borrado aplica al instante)
  const loadUser = async (request: FastifyRequest): Promise<DbUser | null> => {
    try {
      await request.jwtVerify();
    } catch {
      return null;
    }
    const payload = request.user as unknown as { id?: number; dl?: string; sid?: string };
    // Los enlaces de descarga firmados no sirven como sesión
    if (payload.dl || typeof payload.id !== "number") return null;
    // Sesión cerrada a distancia (o vencida) = fuera
    if (payload.sid) {
      if (!(await sessions.valid(payload.sid, payload.id))) return null;
      sessions.touch(payload.sid, ((request.headers["cf-connecting-ip"] as string | undefined) || request.ip || "").slice(0, 64) || null);
    }
    const user = await perms.user(payload.id);
    if (!user) return null;
    request.user = { id: user.id, username: user.username, role: user.role, ...(payload.sid ? { sid: payload.sid } : {}) } as never;
    return user;
  };

  fastify.decorate("authenticate", async (request: FastifyRequest, reply: FastifyReply) => {
    if (!(await loadUser(request))) return unauthorized(reply);
  });

  // Igual que authenticate, pero además exige rol admin. Usar en toda
  // acción que escriba archivos, ejecute procesos o reinicie servicios.
  fastify.decorate("requireAdmin", async (request: FastifyRequest, reply: FastifyReply) => {
    const user = await loadUser(request);
    if (!user) return unauthorized(reply);
    if (user.role !== "admin") {
      return reply.status(403).send({ error: "forbidden", message: "Solo un administrador puede hacer esto" });
    }
  });

  // Exige un nivel mínimo sobre un servidor. Por defecto el id sale de
  // :id; `resolve` permite sacarlo de otra parte (p. ej. un backup).
  fastify.decorate(
    "requireServer",
    (game: Game, need: Level, resolve?: (request: FastifyRequest) => Promise<number | null>) =>
      async (request: FastifyRequest, reply: FastifyReply) => {
        const user = await loadUser(request);
        if (!user) return unauthorized(reply);
        const serverId = resolve
          ? await resolve(request)
          : parseInt((request.params as { id?: string }).id ?? "");
        if (serverId === null || isNaN(serverId)) {
          return reply.status(404).send({ error: "not_found", message: "No encontrado" });
        }
        const access = await perms.access(user, game, serverId);
        if (!access) return reply.status(404).send({ error: "not_found", message: "No encontrado" });
        if (!atLeast(access, need)) {
          return reply.status(403).send({ error: "forbidden", message: "No tienes permiso para hacer esto en este servidor" });
        }
        (request as FastifyRequest & { access?: Access }).access = access;
      },
  );

  // WebSockets: el navegador no puede mandar cabeceras, así que pide antes
  // un ticket de un solo uso (30 s) y lo pone en la URL. La sesión (JWT)
  // nunca viaja en la URL ni queda en los registros de Nginx/Cloudflare.
  const wsTickets = new Map<string, { userId: number; exp: number }>();
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of wsTickets) if (v.exp < now) wsTickets.delete(k);
  }, 60_000).unref();

  fastify.post("/api/ws-ticket", { preHandler: [fastify.authenticate] }, async (request) => {
    const user = request.user as { id: number };
    const ticket = crypto.randomBytes(24).toString("base64url");
    wsTickets.set(ticket, { userId: user.id, exp: Date.now() + 30_000 });
    return { ticket };
  });

  fastify.decorate("userFromToken", async (ticket: string | undefined): Promise<DbUser | null> => {
    const t = ticket ? wsTickets.get(ticket) : undefined;
    if (!t || !ticket) return null;
    wsTickets.delete(ticket);
    if (t.exp < Date.now()) return null;
    return perms.user(t.userId);
  });

  const minecraft = new MinecraftManager(fastify.db);
  try {
    await minecraft.init();
    minecraft.stats.start();
    fastify.log.info("✅ MinecraftManager inicializado");
  } catch (err) {
    // Si la DB no está disponible al arrancar, el manager queda vacío
    // pero el servidor sigue operativo (métricas, auth si hay DB, etc.)
    fastify.log.error(`⚠️ No se pudo inicializar MinecraftManager: ${(err as Error).message}`);
  }
  fastify.decorate("minecraft", minecraft);

  // Enrutador por dominio: un solo puerto para todos los servidores Java
  const mcRouter = new RouterService(fastify.db, minecraft, {
    info: (m) => fastify.log.info(m), error: (m) => fastify.log.error(m),
  });
  try { await mcRouter.init(); } catch (err) { fastify.log.error(`⚠️ Enrutador de Minecraft: ${(err as Error).message}`); }
  fastify.decorate("mcRouter", mcRouter);

  // DDNS: mantiene los subdominios de Minecraft apuntando a la IP pública
  const ddns = new DdnsService(fastify.db, {
    info: (m) => fastify.log.info(m),
    error: (m) => fastify.log.error(m),
  });
  minecraft.getPublicIp = () => process.env.EDGE_IP || ddns.getStatus().ip || process.env.PUBLIC_IP || null;
  fastify.decorate("ddns", ddns);
  ddns.start();

  // Backups y tareas programadas de Minecraft
  const mcBackups = new BackupService(fastify.db, minecraft);
  const mcSchedules = new ScheduleService(fastify.db, {
    table: "minecraft_schedules",
    label: "Minecraft",
    inst: (id) => minecraft.getInstance_mem(id),
    start: (id) => minecraft.startInstance(id),
    stop: (id) => minecraft.stopInstance(id),
    restart: (id) => minecraft.restartInstance(id),
  }, mcBackups, {
    info: (m) => fastify.log.info(m),
    error: (m) => fastify.log.error(m),
  });
  try {
    await mcSchedules.init();
  } catch (err) {
    fastify.log.error(`⚠️ No se pudieron cargar las tareas programadas: ${(err as Error).message}`);
  }
  fastify.decorate("mcBackups", mcBackups);
  fastify.decorate("mcSchedules", mcSchedules);

  // Estabilidad: apagado por inactividad, encender al entrar, crasheos,
  // arranque seguro y backup antes de cambios (minecraft/stability.ts)
  const mcStability = new StabilityService(fastify.db, minecraft, mcBackups, {
    info: (m) => fastify.log.info(m),
    error: (m) => fastify.log.error(m),
  });
  mcStability.init();
  fastify.decorate("mcStability", mcStability);

  const databases = new DatabaseManager(fastify.db);
  try {
    await databases.init();
  } catch (err) {
    fastify.log.error(`⚠️ No se pudo inicializar DatabaseManager: ${(err as Error).message}`);
  }
  fastify.decorate("databases", databases);

  const web = new WebHostingManager(fastify.db);
  try {
    await web.init();
  } catch (err) {
    fastify.log.error(`⚠️ No se pudo inicializar WebHostingManager: ${(err as Error).message}`);
  }
  fastify.decorate("web", web);

  const bots = new BotManager(BOT_CONFIG.baseDir);
  // Secretos compartidos entre bots (se cargan antes de arrancarlos)
  const sharedSecrets = new SharedSecrets(fastify.db);
  try {
    await sharedSecrets.load();
  } catch (err) {
    fastify.log.error(`⚠️ No se pudieron cargar los secretos compartidos: ${(err as Error).message}`);
  }
  bots.sharedEnv = (names) => sharedSecrets.envFor(names);
  fastify.decorate("sharedSecrets", sharedSecrets);
  try {
    await bots.init();
    bots.autoStartAll();
    fastify.log.info("✅ BotManager inicializado");
  } catch (err) {
    fastify.log.error(`⚠️ No se pudo inicializar BotManager: ${(err as Error).message}`);
  }
  fastify.decorate("bots", bots);

  // Backups y tareas programadas de los bots (sin avisos: no hay chat)
  const botBackups = new BotBackupService(fastify.db, bots);
  const botSchedules = new ScheduleService(fastify.db, {
    table: "bot_schedules",
    label: "bots",
    actions: ["backup", "restart", "stop", "start"],
    noWarnings: true,
    inst: (id) => {
      const rt = bots.getRuntime(id);
      return { status: rt?.status ?? "offline", isRunning: bots.isRunning(id), sendCommand: () => {} };
    },
    start: async (id) => { bots.startBot(id); },
    stop: async (id) => { bots.stopBot(id); await botBackups.waitStopped(id); },
    restart: async (id) => { bots.stopBot(id); await botBackups.waitStopped(id); bots.startBot(id); },
  }, botBackups, {
    info: (m) => fastify.log.info(m),
    error: (m) => fastify.log.error(m),
  });
  try {
    await botSchedules.init();
  } catch (err) {
    fastify.log.error(`⚠️ No se pudieron cargar las tareas de los bots: ${(err as Error).message}`);
  }
  fastify.decorate("botBackups", botBackups);
  fastify.decorate("botSchedules", botSchedules);

  const terraria = new TerrariaManager(fastify.db);
  try {
    await terraria.init();
  } catch (err) {
    fastify.log.error(`⚠️ No se pudo inicializar TerrariaManager: ${(err as Error).message}`);
  }
  fastify.decorate("terraria", terraria);

  const teamspeak = new TeamSpeakManager(fastify.db);
  try {
    await teamspeak.init();
  } catch (err) {
    fastify.log.error(`⚠️ No se pudo inicializar TeamSpeakManager: ${(err as Error).message}`);
  }
  fastify.decorate("teamspeak", teamspeak);

  // Backups y tareas programadas de TeamSpeak (los avisos van como mensaje global)
  const tsBackups = new TeamSpeakBackupService(fastify.db, teamspeak);
  const tsSchedules = new ScheduleService(fastify.db, {
    table: "teamspeak_schedules",
    label: "TeamSpeak",
    actions: ["backup", "restart", "stop", "start"],
    inst: (id) => {
      const i = teamspeak.mem(id);
      return {
        status: i.status,
        isRunning: i.isRunning,
        sendCommand: (c: string) => { if (c.startsWith("say ")) void teamspeak.broadcast(id, c.slice(4)); },
      };
    },
    start: (id) => teamspeak.start(id),
    stop: (id) => teamspeak.stop(id),
    restart: (id) => teamspeak.restart(id),
  }, tsBackups, {
    info: (m) => fastify.log.info(m),
    error: (m) => fastify.log.error(m),
  });
  try {
    await tsSchedules.init();
  } catch (err) {
    fastify.log.error(`⚠️ No se pudieron cargar las tareas de TeamSpeak: ${(err as Error).message}`);
  }
  fastify.decorate("tsBackups", tsBackups);
  fastify.decorate("tsSchedules", tsSchedules);

  // Backups y tareas programadas de Terraria (mismo programador que Minecraft)
  const trBackups = new TerrariaBackupService(fastify.db, terraria);
  const trSchedules = new ScheduleService(fastify.db, {
    table: "terraria_schedules",
    label: "Terraria",
    inst: (id) => terraria.mem(id),
    start: (id) => terraria.start(id),
    stop: (id) => terraria.stop(id),
    restart: (id) => terraria.restart(id),
  }, trBackups, {
    info: (m) => fastify.log.info(m),
    error: (m) => fastify.log.error(m),
  });
  try {
    await trSchedules.init();
  } catch (err) {
    fastify.log.error(`⚠️ No se pudieron cargar las tareas de Terraria: ${(err as Error).message}`);
  }
  fastify.decorate("trBackups", trBackups);
  fastify.decorate("trSchedules", trSchedules);

  // Copia al otro disco los backups que falten (en segundo plano)
  if (mirrorDir()) {
    void mirrorCatchUp({
      minecraft: MC_CONFIG.backupsDir,
      terraria: TR_CONFIG.backupsDir,
      teamspeak: TS_CONFIG.backupsDir,
      bots: BOT_CONFIG.backupsDir,
    }).then((n) => { if (n) fastify.log.info(`💾 ${n} backup(s) copiados a ${mirrorDir()}`); });
  }

  // Monitoreo: historial de métricas + alertas a Discord
  const monitor = new MonitorService(fastify.db, minecraft, bots, terraria, teamspeak, {
    info: (m) => fastify.log.info(m),
    error: (m) => fastify.log.error(m),
  });
  try {
    await monitor.start();
  } catch (err) {
    fastify.log.error(`⚠️ No se pudo iniciar el monitor: ${(err as Error).message}`);
  }
  fastify.decorate("monitor", monitor);

  // Campanita de avisos (cada alerta del monitor deja una copia)
  const notifications = new NotificationService(fastify.db, (u, g) => perms.visible(u, g));
  sessions.onNewPlace = (u, s) => {
    void (async () => {
      const dbu = await perms.user(u.id);
      // Admins y Discord: sin la IP (no hace falta para saber que pasó algo raro)
      await monitor.alert("login_new", "info", `**${u.username}** entró desde una red que no había usado antes (${s.device}).`, { title: "Inicio de sesión desde un lugar nuevo", link: "/settings" });
      if (dbu && dbu.role !== "admin") {
        await notifications.push({
          kind: "login_new", level: "info", userId: u.id, link: "/settings",
          title: "Entraron a tu cuenta desde un lugar nuevo",
          body: `${s.device}${s.ip ? `, IP ${s.ip}` : ""}. Si no fuiste tú, cierra esa sesión en Configuración y cambia tu contraseña.`,
        });
      }
    })().catch(() => {});
  };
  monitor.notify = (n) => notifications.push(n);
  setInterval(() => { void notifications.prune(); }, 6 * 60 * 60_000).unref();
  fastify.decorate("notifications", notifications);
  bots.onMemory = (id, info) => monitor.botMemory(id, info);

  // Backups: verificación semanal y copia fuera de casa (rclone)
  const backupGuard = new BackupGuard(fastify.db, {
    minecraft: MC_CONFIG.backupsDir, terraria: TR_CONFIG.backupsDir, teamspeak: TS_CONFIG.backupsDir, bots: BOT_CONFIG.backupsDir,
  });
  backupGuard.notify = (_level, message) => monitor.backupProblem(message);
  backupGuard.start();
  fastify.decorate("backupGuard", backupGuard);

  // Avisos de cambios a Discord: actualizaciones del panel + actividad
  const changelog = new ChangelogService(fastify.db, monitor, {
    info: (m) => fastify.log.info(m),
    error: (m) => fastify.log.error(m),
  });
  fastify.decorate("changelog", changelog);

  // Resumen semanal (lunes 9:00) a Discord y a la campanita
  const weekly = new WeeklySummary(fastify.db, monitor, {
    info: (m) => fastify.log.info(m),
    error: (m) => fastify.log.error(m),
  });
  weekly.notify = (n) => notifications.push(n);
  weekly.start();
  fastify.decorate("weekly", weekly);

  // Estadísticas por servidor: calendario, ranking, disco y electricidad
  const fleet = new Fleet(fastify);
  fastify.decorate("fleet", fleet);
  const serverStats = new ServerStats(fastify.db, fleet, (kind, id) =>
    kind === "minecraft" ? minecraft.pidOf(id)
      : kind === "terraria" ? terraria.pidOf(id)
        : kind === "teamspeak" ? teamspeak.pidOf(id)
          : bots.getRuntime(id)?.proc?.pid ?? null);
  serverStats.alert = (kind, level, message, meta) => monitor.alert(kind, level, message, meta);
  serverStats.start();
  fastify.decorate("serverStats", serverStats);

  // Equipo y red: velocidad de internet, salud de discos y actualizaciones
  const hostHealth = new HostHealth(fastify.db, {
    info: (m) => fastify.log.info(m),
    error: (m) => fastify.log.error(m),
  });
  hostHealth.alert = (kind, level, message, meta) => monitor.alert(kind, level, message, meta);

  // TPS en vivo de los servidores de Minecraft (con Spark), con aviso si hay lag
  const mcTps = new TpsMonitor(minecraft);
  mcTps.alert = (kind, level, message, meta) => monitor.alert(kind, level, message, meta);
  mcTps.start();
  fastify.decorate("mcTps", mcTps);
  const mcLoad = new LoadTestManager({
    getInstance: (id) => minecraft.getInstance(id),
    getInstance_mem: (id) => minecraft.getInstance_mem(id),
    measureTps: (id) => mcTps.measure(id),
  });
  fastify.decorate("mcLoad", mcLoad);
  hostHealth.start();
  fastify.decorate("hostHealth", hostHealth);

  // Modos y horarios: mantenimiento, ahorro nocturno, apagado/encendido por horario
  const modesFleet = fleet;
  const modes = new ModesService(fastify.db, {
    fleet: () => modesFleet.raw(),
    stop: (kind, id) => modesFleet.act(kind as FleetKind, id, "stop"),
    start: (kind, id) => modesFleet.act(kind as FleetKind, id, "start"),
    helper: (args) => priv(args, 30_000),
    powerOff: () => powerOff(),
    alert: (kind, level, message, meta) => monitor.alert(kind, level, message, meta),
    log: (m) => fastify.log.info(m),
  });
  await modes.init();
  modes.start();
  monitor.tempLimit = () => modes.tempLimit();
  fastify.decorate("modes", modes);

  // Límites de CPU/RAM por servidor
  const limits = new LimitsService(fastify.db, {
    pidOf: (kind, id) => kind === "minecraft" ? minecraft.pidOf(id) : kind === "terraria" ? terraria.pidOf(id) : kind === "teamspeak" ? teamspeak.pidOf(id) : null,
    usage: async (pid) => treeUsage(pid),
    restart: (kind, id) => fleet.act(kind as FleetKind, id, "restart"),
    name: async (kind, id) => (await fleet.raw()).find((s) => s.kind === kind && s.id === id)?.name ?? `${kind} #${id}`,
    alert: (kind, level, message, meta) => monitor.alert(kind, level, message, meta as Parameters<typeof monitor.alert>[3]),
    log: (m) => fastify.log.info(m),
  });
  await limits.init();
  limits.start();
  fastify.decorate("limits", limits);

  // Bitácora de cambios: cómo deshacer cada tipo de ajuste
  const changes = new ChangeLog(fastify.db);
  changes.register("monitor", { label: "Monitoreo", read: async () => monitor.getSettings(), write: (_t, v) => monitor.saveSettings(v as never) });
  changes.register("modes", { label: "Modos y horarios", read: async () => structuredClone(modes.settings), write: (_t, v) => modes.saveSettings(v as never) });
  changes.register("energy", { label: "Consumo eléctrico", read: () => serverStats.energySettings(), write: (_t, v) => serverStats.saveEnergy(v as never) });
  changes.register("host", { label: "Equipo y red", read: () => hostHealth.settings(), write: (_t, v) => hostHealth.saveSettings(v as never) });
  changes.register("limits", {
    label: "Límites",
    read: async (t) => { const [k, id] = t.split(":"); return limits.get(k, Number(id)); },
    write: (t, v) => { const [k, id] = t.split(":"); return limits.set(k, Number(id), v as never); },
    targetName: async (t) => { const [k, id] = t.split(":"); return (await fleet.raw()).find((s) => s.kind === k && s.id === Number(id))?.name ?? null; },
  });
  changes.register("mc_stability", {
    label: "Estabilidad",
    read: (t) => fastify.mcStability.settings(Number(t)),
    write: (t, v) => fastify.mcStability.update(Number(t), v as never),
    targetName: async (t) => (await minecraft.getInstance(Number(t)).catch(() => null))?.name ?? null,
  });
  fastify.decorate("changes", changes);

  // Comunidad: chat del panel y solicitudes de mods
  const chat = new ChatService(fastify.db);
  chat.notify = (userId, title, body) => { void notifications.push({ kind: "chat_mention", level: "info", userId, title, body, link: "/comunidad" }); };
  setInterval(() => { void chat.prune(); }, 24 * 3600_000).unref();
  fastify.decorate("chat", chat);
  fastify.decorate("modRequests", new ModRequestService(fastify.db));

  // Eventos programados de Minecraft (usan Discord para anunciar)
  const mcEvents = new EventService(fastify.db, {
    inst: (id) => minecraft.getInstance_mem(id),
    version: async (id) => (await minecraft.getInstance(id))?.version ?? null,
    start: (id) => minecraft.startInstance(id),
    stop: (id) => minecraft.stopInstance(id),
    announce: (e) => changelog.announce(e),
  }, {
    info: (m) => fastify.log.info(m),
    error: (m) => fastify.log.error(m),
  });
  try {
    await mcEvents.init();
  } catch (err) {
    fastify.log.error(`⚠️ No se pudieron cargar los eventos: ${(err as Error).message}`);
  }
  fastify.decorate("mcEvents", mcEvents);
  registerActivityHooks(fastify);
  registerAuditHook(fastify);
  await fastify.register(auditRoutes);

  await fastify.register(authRoutes);
  await fastify.register(metricsRoutes);
  await fastify.register(processesRoutes);
  await fastify.register(settingsRoutes);
  await fastify.register(powerRoutes);
  await fastify.register(minecraftRoutes);
  await fastify.register(minecraftImportRoutes);
  await fastify.register(modpackRoutes);
  await fastify.register(minecraftNetworkRoutes);
  await fastify.register(backupRoutes);
  await fastify.register(fileRoutes);
  await fastify.register(monitorRoutes);
  await fastify.register(eventsRoutes);
  await fastify.register(terrariaRoutes);
  await fastify.register(teamspeakRoutes);
  await fastify.register(publicRoutes);
  await fastify.register(databasesRoutes);
  await fastify.register(dbConsoleRoutes);
  await fastify.register(backupGuardRoutes);
  await fastify.register(storageRoutes);
  await fastify.register(fleetRoutes);
  await fastify.register(notificationRoutes);
  await fastify.register(statsRoutes);
  await fastify.register(hostRoutes);
  await fastify.register(modesRoutes);
  await fastify.register(changesRoutes);
  await fastify.register(communityRoutes);
  await fastify.register(adminerRoutes);
  await fastify.register(webhostingRoutes);
  await fastify.register(webDeployRoutes);
  await fastify.register(botsRoutes);
  await fastify.register(botsExtraRoutes);
  await fastify.register(botWebhookRoutes);
  await fastify.register(logsRoutes);
  await fastify.register(addonsRoutes);
  await fastify.register(minecraftPlayersRoutes);
  await fastify.register(minecraftWorldRoutes);
  await fastify.register(minecraftMapRoutes);
  await fastify.register(minecraftManageRoutes);
  await fastify.register(minecraftStabilityRoutes);
  await fastify.register(minecraftEventsRoutes);
  await fastify.register(minecraftFriendsPackRoutes);
  await fastify.register(minecraftProxyRoutes);
  await fastify.register(gamesRoutes);

  // Salud del panel (sin datos privados): /health local y /api/health
  // desde afuera (UptimeRobot u otro monitor, pasa por Nginx)
  const health = async () => ({ status: "ok", timestamp: new Date().toISOString() });
  fastify.get("/health", health);
  fastify.get("/api/health", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, health);

  const heartbeat = new HeartbeatService(undefined, undefined, (m) => fastify.log.info(m));

  // Lo que se apaga/reenciende solo al reiniciar el panel
  const gameServices: Service[] = [
    { game: "minecraft", running: () => minecraft.runningIds(), shutdown: () => minecraft.shutdownAll(), start: (id) => minecraft.startInstance(id) },
    { game: "terraria", running: () => terraria.runningIds(), shutdown: () => terraria.stopAll(), start: (id) => terraria.start(id) },
    { game: "teamspeak", running: () => teamspeak.runningIds(), shutdown: () => teamspeak.stopAll(), start: (id) => teamspeak.start(id) },
  ];
  const dbServices: Service[] = [
    { game: "database", running: () => databases.runningIds(), shutdown: () => databases.shutdownAll(), start: (id) => databases.startInstance(id) },
  ];

  let closing = false;
  const shutdown = async (signal: string) => {
    if (closing) return;
    closing = true;
    fastify.log.info(`${signal} recibido — apagando servidores y cerrando el panel...`);
    heartbeat.stop();
    ddns.stop();
    mcSchedules.stopAll();
    mcEvents.stopAll();
    await mcStability.stopAll().catch(() => {});
    trSchedules.stopAll();
    tsSchedules.stopAll();
    botSchedules.stopAll();
    monitor.stop();
    weekly.stop();
    serverStats.stop();
    hostHealth.stop();
    mcTps.stop();
    await mcLoad.stopAll().catch(() => {});
    modes.stop();
    limits.stop();
    backupGuard.stop();
    await mcRouter.stop().catch(() => {});
    // Que nada se reencienda solo mientras se apaga
    minecraft.stopAutoRestarts();
    terraria.stopAutoRestarts();
    teamspeak.stopAutoRestarts();
    try {
      const n = await saveRunning(fastify.db, [...gameServices, ...dbServices]);
      if (n) fastify.log.info(`Se reencenderán ${n} servidor(es) al volver`);
    } catch (err) {
      fastify.log.error(`No se pudo anotar qué estaba encendido: ${(err as Error).message}`);
    }
    await bots.stopAll().catch(() => {});
    await shutdownAll(gameServices, dbServices, (m) => fastify.log.warn(m));
    // Manda los avisos de actividad que estaban en cola
    await Promise.race([changelog.flush(), new Promise((r) => setTimeout(r, 3000))]).catch(() => {});
    flushAllLogsSync();
    await fastify.close();
    fastify.log.info("Panel cerrado limpio");
    process.exit(0);
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));

  const port = parseInt(process.env.PORT || "3001");
  const host = process.env.HOST || "0.0.0.0";

  try {
    await fastify.listen({ port, host });
    fastify.log.info(`🚀 Backend corriendo en http://${host}:${port}`);
    heartbeat.start();
    // Prende lo que estaba encendido antes del último reinicio del panel
    setTimeout(() => {
      resumeRunning(fastify.db, [...dbServices, ...gameServices], (m) => fastify.log.info(m))
        .catch((err) => fastify.log.error(`Reencendido: ${(err as Error).message}`));
    }, 3_000);
    // Avisa en Discord los commits nuevos desde la última actualización
    setTimeout(() => {
      changelog.announceUpdate().catch((err) => fastify.log.error(`Changelog: ${(err as Error).message}`));
      changelog.notifyUpdate((n) => notifications.push(n)).catch(() => {});
    }, 10_000);
  } catch (err) {
    fastify.log.error(err);
    process.exit(1);
  }
}

bootstrap();