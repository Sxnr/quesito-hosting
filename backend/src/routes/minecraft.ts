// =========================================================
// MINECRAFT ROUTES — API REST completa del módulo
// =========================================================

import type { FastifyInstance } from "fastify";
import path from "path";
import fs from "fs";
import axios from "axios";
import { pipeline } from "stream/promises";
import AdmZip from "adm-zip";
import { MC_CONFIG } from "../config/minecraft";
import { safeResolve } from "../utils/safePath";
import { atLeast } from "../services/permissions";


// Propiedades que abren puertos o accesos remotos: solo un admin las toca
const ADMIN_ONLY_PROPS = /^(server-port|server-ip|query\.port|enable-query|enable-rcon|rcon\.|management-server|enable-jmx-monitoring)/;

function isTextFile(filePath: string) {
  return /\.(txt|properties|json|yml|yaml|toml|cfg|conf|ini|log|xml|csv|mcmeta)$/i.test(filePath);
}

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

  // ── Importar modpacks / servidores ya armados ─────────────

  // Java instalados en el host
  fastify.get(
    "/api/minecraft/java",
    { preHandler: [fastify.authenticate] },
    async () => ({ runtimes: fastify.minecraft.listJava(), default: MC_CONFIG.javaExecutable }),
  );

  // Carpetas del host que se pueden importar (MC_IMPORT_DIRS)
  fastify.get(
    "/api/minecraft/import/folders",
    { preHandler: [fastify.requireAdmin] },
    async () => ({ roots: MC_CONFIG.importDirs, folders: fastify.minecraft.listImportable() }),
  );

  fastify.post<{ Body: { name: string; path: string; ramMb?: number; copy?: boolean } }>(
    "/api/minecraft/import/folder",
    { preHandler: [fastify.requireAdmin] },
    async (request, reply) => {
      const user = request.user as { id: number };
      const { name, path: srcPath, ramMb, copy } = request.body ?? ({} as any);
      if (!name?.trim() || !srcPath) {
        return reply.status(400).send({ error: "missing_fields", message: "name y path son requeridos" });
      }
      try {
        const instance = await fastify.minecraft.importFolder({
          name: name.trim(),
          srcPath,
          ramMb: parseInt(String(ramMb)) || undefined,
          createdBy: user.id || undefined,
          copy: !!copy,
        });
        return { success: true, instance };
      } catch (err: any) {
        fastify.log.error(err);
        return reply.status(err.statusCode || 500).send({ error: "import_error", message: err.message });
      }
    },
  );

  // Subir un .zip con el servidor (campos name y ramMb ANTES del archivo)
  fastify.post(
    "/api/minecraft/import/zip",
    { preHandler: [fastify.requireAdmin] },
    async (request, reply) => {
      const user = request.user as { id: number };
      const data = await request.file();
      if (!data) return reply.status(400).send({ error: "missing_file" });
      const fields = data.fields as any;
      const name = String(fields?.name?.value || data.filename.replace(/\.zip$/i, "")).trim();
      const ramMb = parseInt(String(fields?.ramMb?.value)) || undefined;

      fs.mkdirSync(MC_CONFIG.serversDir, { recursive: true });
      const tempZip = path.join(MC_CONFIG.serversDir, `_import_${Date.now()}.zip`);
      try {
        await pipeline(data.file, fs.createWriteStream(tempZip));
        if (data.file.truncated) {
          return reply.status(413).send({ error: "too_large", message: "El archivo supera el límite de subida" });
        }
        const instance = await fastify.minecraft.importZip({
          name, zipPath: tempZip, ramMb, createdBy: user.id || undefined,
        });
        return { success: true, instance };
      } catch (err: any) {
        fastify.log.error(err);
        return reply.status(500).send({ error: "import_error", message: err.message });
      } finally {
        fs.rmSync(tempZip, { force: true });
      }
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
          createdBy: user.id
            ? parseInt(String(user.id)) || undefined
            : undefined,
        });
        return { success: true, instance };
      } catch (err: any) {
        fastify.log.error(err);
        return reply
          .status(500)
          .send({ error: "create_error", message: err.message });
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
      preHandler: [fastify.requireAdmin],
    },
    async (request, reply) => {

      const id = parseInt(request.params.id);
      if (isNaN(id)) return reply.status(400).send({ error: "invalid_id" });

      try {
        await fastify.minecraft.deleteInstance(id);
        fastify.mcBackups.removeAllFiles(id); // las filas se borran en cascada
        await fastify.perms.removeServer("minecraft", id);
        return { success: true };
      } catch (err: any) {
        return reply
          .status(500)
          .send({ error: "delete_error", message: err.message });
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
      } catch (err: any) {
        return reply
          .status(500)
          .send({ error: "start_error", message: err.message });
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
      } catch (err: any) {
        return reply
          .status(500)
          .send({ error: "stop_error", message: err.message });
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
      } catch (err: any) {
        return reply
          .status(500)
          .send({ error: "restart_error", message: err.message });
      }
    },
  );

  // ── Red y Dominio ──────────────────────────────────────

  // Estado global de red: modo, IP pública detectada y DDNS
  fastify.get(
    "/api/minecraft/ddns",
    { preHandler: [fastify.authenticate] },
    async () => ({
      ...fastify.ddns.getStatus(),
      domain: MC_CONFIG.domain,
      portRange: [MC_CONFIG.basePort, MC_CONFIG.basePort + MC_CONFIG.portScanLimit - 1],
    }),
  );

  // Fuerza una revisión inmediata de la IP pública
  fastify.post(
    "/api/minecraft/ddns/check",
    { preHandler: [fastify.requireAdmin] },
    async () => fastify.ddns.check(),
  );

  // Estado actual de red/dominio de la instancia (para el tab del frontend)
  fastify.get<{ Params: { id: string } }>(
    "/api/minecraft/:id/network",
    { preHandler: [fastify.requireServer("minecraft", "view")] },
    async (request, reply) => {
      const id = parseInt(request.params.id);
      if (isNaN(id)) return reply.status(400).send({ error: "invalid_id" });

      const info = await fastify.minecraft.getNetworkInfo(id);
      if (!info) return reply.status(404).send({ error: "not_found" });
      return info;
    },
  );

  // Publica el subdominio + DNS (CNAME/SRV) + túnel para la instancia
  fastify.post<{
    Params: { id: string };
    Body: { subdomain?: string };
  }>(
    "/api/minecraft/:id/network",
    { preHandler: [fastify.requireAdmin] },
    async (request, reply) => {

      const id = parseInt(request.params.id);
      if (isNaN(id)) return reply.status(400).send({ error: "invalid_id" });

      const subdomain = (request.body?.subdomain || "").trim();
      if (!subdomain) {
        return reply
          .status(400)
          .send({ error: "missing_subdomain", message: "Indica un subdominio" });
      }

      try {
        const info = await fastify.minecraft.provisionNetwork(id, subdomain);
        return { success: true, network: info };
      } catch (err: any) {
        fastify.log.error(err);
        // Mapeo de errores conocidos a códigos claros para el frontend
        if (err.code === "SUBDOMAIN_TAKEN") {
          return reply
            .status(400)
            .send({ error: "subdomain_taken", message: err.message });
        }
        if (err.code === "INVALID_SUBDOMAIN") {
          return reply
            .status(400)
            .send({ error: "invalid_subdomain", message: err.message });
        }
        // Cloudflare no configurado o fallo de red → 500 con detalle
        return reply
          .status(500)
          .send({ error: "network_error", message: err.message });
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
        return { success: true };
      } catch (err: any) {
        return reply
          .status(500)
          .send({ error: "command_error", message: err.message });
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

      const isAdmin = request.user.role === "admin";
      // RAM, Java y puertos afectan a todo el host: solo un admin los cambia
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
    Params: { id: string };
    Querystring: { dir?: string };
  }>(
    "/api/minecraft/:id/files",
    {
      preHandler: [fastify.requireServer("minecraft", "files")],
    },
    async (request, reply) => {
      const id = parseInt(request.params.id);
      if (isNaN(id)) return reply.status(400).send({ error: "invalid_id" });

      const row = await fastify.minecraft.getInstance(id);
      if (!row) return reply.status(404).send({ error: "not_found" });

      const baseDir = path.join(MC_CONFIG.serversDir, row.folder_name);
      const subDir = request.query.dir || "";

      try {
        const targetDir = safeResolve(baseDir, subDir);

        if (!fs.existsSync(targetDir)) {
          return reply.status(404).send({ error: "dir_not_found" });
        }

        const entries = fs.readdirSync(targetDir, { withFileTypes: true });
        const files = entries.map((entry) => ({
          name: entry.name,
          isDir: entry.isDirectory(),
          size: entry.isFile()
            ? fs.statSync(path.join(targetDir, entry.name)).size
            : null,
          modified: fs
            .statSync(path.join(targetDir, entry.name))
            .mtime.toISOString(),
        }));

        files.sort((a, b) => {
          if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
          return a.name.localeCompare(b.name);
        });

        return { path: subDir || "/", files };
      } catch (err: any) {
        return reply.status(403).send({ error: "forbidden", message: err.message });
      }
    },
  );

  fastify.get<{
    Params: { id: string };
    Querystring: { path: string };
  }>(
    "/api/minecraft/:id/file",
    { preHandler: [fastify.requireServer("minecraft", "files")] },
    async (request, reply) => {
      const id = parseInt(request.params.id);
      if (isNaN(id)) return reply.status(400).send({ error: "invalid_id" });

      const row = await fastify.minecraft.getInstance(id);
      if (!row) return reply.status(404).send({ error: "not_found" });

      const relPath = request.query.path || "";
      const baseDir = path.join(MC_CONFIG.serversDir, row.folder_name);

      try {
        const filePath = safeResolve(baseDir, relPath);
        if (!fs.existsSync(filePath)) {
          return reply.status(404).send({ error: "file_not_found" });
        }
        if (fs.statSync(filePath).isDirectory()) {
          return reply.status(400).send({ error: "is_directory" });
        }
        if (!isTextFile(filePath)) {
          return reply.status(400).send({
            error: "binary_file",
            message: "Solo se pueden editar archivos de texto desde la web",
          });
        }

        const content = fs.readFileSync(filePath, "utf8");
        return { path: relPath, content };
      } catch (err: any) {
        return reply.status(400).send({ error: "read_error", message: err.message });
      }
    },
  );

  fastify.put<{
    Params: { id: string };
    Body: { path: string; content: string };
  }>(
    "/api/minecraft/:id/file",
    { preHandler: [fastify.requireServer("minecraft", "files")] },
    async (request, reply) => {

      const id = parseInt(request.params.id);
      if (isNaN(id)) return reply.status(400).send({ error: "invalid_id" });

      const row = await fastify.minecraft.getInstance(id);
      if (!row) return reply.status(404).send({ error: "not_found" });

      const baseDir = path.join(MC_CONFIG.serversDir, row.folder_name);

      try {
        const filePath = safeResolve(baseDir, request.body.path || "");
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        fs.writeFileSync(filePath, request.body.content ?? "", "utf8");
        return { success: true, message: "Archivo guardado" };
      } catch (err: any) {
        return reply.status(400).send({ error: "write_error", message: err.message });
      }
    },
  );

  fastify.delete<{
    Params: { id: string };
    Querystring: { path: string };
  }>(
    "/api/minecraft/:id/file",
    { preHandler: [fastify.requireServer("minecraft", "files")] },
    async (request, reply) => {

      const id = parseInt(request.params.id);
      if (isNaN(id)) return reply.status(400).send({ error: "invalid_id" });

      const row = await fastify.minecraft.getInstance(id);
      if (!row) return reply.status(404).send({ error: "not_found" });

      const baseDir = path.join(MC_CONFIG.serversDir, row.folder_name);

      try {
        const target = safeResolve(baseDir, request.query.path || "");
        if (!fs.existsSync(target)) {
          return reply.status(404).send({ error: "file_not_found" });
        }
        fs.rmSync(target, { recursive: true, force: true });
        return { success: true, message: "Eliminado correctamente" };
      } catch (err: any) {
        return reply.status(400).send({ error: "delete_error", message: err.message });
      }
    },
  );

  fastify.post<{ Params: { id: string } }>(
    "/api/minecraft/:id/upload",
    { preHandler: [fastify.requireServer("minecraft", "files")] },
    async (request, reply) => {

      const id = parseInt(request.params.id);
      if (isNaN(id)) return reply.status(400).send({ error: "invalid_id" });

      const row = await fastify.minecraft.getInstance(id);
      if (!row) return reply.status(404).send({ error: "not_found" });

      const data = await request.file();
      if (!data) return reply.status(400).send({ error: "missing_file" });

      const baseDir = path.join(MC_CONFIG.serversDir, row.folder_name);
      const targetRel = ((data.fields as any)?.path?.value as string) || data.filename;
      const targetPath = safeResolve(baseDir, targetRel);

      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      await pipeline(data.file, fs.createWriteStream(targetPath));

      return { success: true, message: "Archivo subido", path: targetRel };
    },
  );

  fastify.post<{ Params: { id: string } }>(
    "/api/minecraft/:id/upload-world",
    { preHandler: [fastify.requireServer("minecraft", "manage")] },
    async (request, reply) => {

      const id = parseInt(request.params.id);
      if (isNaN(id)) return reply.status(400).send({ error: "invalid_id" });

      const row = await fastify.minecraft.getInstance(id);
      if (!row) return reply.status(404).send({ error: "not_found" });

      const data = await request.file();
      if (!data) return reply.status(400).send({ error: "missing_file" });

      const worldName = (((data.fields as any)?.worldName?.value as string) || "world").trim();
      const baseDir = path.join(MC_CONFIG.serversDir, row.folder_name);
      const tempZip = path.join(baseDir, `_upload_${Date.now()}.zip`);
      const worldDir = safeResolve(baseDir, worldName);

      await pipeline(data.file, fs.createWriteStream(tempZip));

      fs.rmSync(worldDir, { recursive: true, force: true });
      fs.mkdirSync(worldDir, { recursive: true });

      const zip = new AdmZip(tempZip);

      // Extrae a un directorio temporal intermedio para poder aplanar la
      // carpeta raíz que traen la mayoría de los .zip de mundos ("world/").
      const tmpDir = path.join(baseDir, `_tmp_${Date.now()}`);
      fs.mkdirSync(tmpDir, { recursive: true });
      zip.extractAllTo(tmpDir, true);
      fs.rmSync(tempZip, { force: true });

      // Si el zip tiene una única carpeta raíz que contiene un level.dat
      // (marca inequívoca de un mundo), usa su contenido directamente en
      // vez de crear worldDir/<carpeta>/... (duplicación).
      const tmpItems = fs.readdirSync(tmpDir);
      if (tmpItems.length === 1) {
        const only = path.join(tmpDir, tmpItems[0]);
        const onlyIsDir = fs.existsSync(only) && fs.statSync(only).isDirectory();
        const hasLevelDat = onlyIsDir && fs.existsSync(path.join(only, "level.dat"));
        if (hasLevelDat) {
          fs.rmSync(worldDir, { recursive: true, force: true });
          fs.mkdirSync(worldDir, { recursive: true });
          fs.cpSync(only, worldDir, { recursive: true });
          fs.rmSync(tmpDir, { recursive: true, force: true });
        } else {
          // Sin carpeta raíz reconocible: movemos lo extraído tal cual
          for (const item of tmpItems) {
            const src = path.join(tmpDir, item);
            const dst = path.join(worldDir, item);
            fs.rmSync(dst, { recursive: true, force: true });
            fs.cpSync(src, dst, { recursive: true });
          }
          fs.rmSync(tmpDir, { recursive: true, force: true });
        }
      } else {
        // Múltiples elementos en la raíz del zip: los copiamos todos
        for (const item of tmpItems) {
          const src = path.join(tmpDir, item);
          const dst = path.join(worldDir, item);
          fs.rmSync(dst, { recursive: true, force: true });
          fs.cpSync(src, dst, { recursive: true });
        }
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }

      const propsPath = path.join(baseDir, "server.properties");
      let props = fs.readFileSync(propsPath, "utf8");
      if (/^level-name=/m.test(props)) {
        props = props.replace(/^level-name=.*$/m, `level-name=${worldName}`);
      } else {
        props += `\nlevel-name=${worldName}\n`;
      }
      fs.writeFileSync(propsPath, props, "utf8");

      return {
        success: true,
        message: `Mundo subido como "${worldName}". Reinicia el servidor para aplicarlo.`,
        worldName,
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
        const versions = await _fetchVersions(software);
        return { versions };
      } catch (err: any) {
        return reply
          .status(500)
          .send({ error: "fetch_error", message: err.message });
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
      preHandler: [fastify.authenticate],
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
    Querystring: { token?: string };
  }>(
    "/api/minecraft/:id/console/ws",
    {
      websocket: true,
    },
    (socket, request) => {
      const ws = socket.socket;
      const token = (request.query as { token?: string }).token;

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
        attach(atLeast(access, "operate"));
      })();

      // Conecta la consola una vez verificado el acceso
      function attach(canCommand: boolean) {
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
              if (instance!.isRunning) instance!.sendCommand(msg.command.trim());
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

// Fill v3 (PaperMC) exige un User-Agent identificable
const PAPER_UA = "CompletosHosting/0.2 (https://quesitohosting.shop)";

// Listas de respaldo por si las APIs externas no son alcanzables
// (el servidor puede tener el egress restringido a internet).
const FALLBACK_VERSIONS: Record<string, string[]> = {
  vanilla: ["1.21.4", "1.21.3", "1.21.1", "1.20.6", "1.20.4", "1.20.1", "1.19.4", "1.18.2", "1.17.1", "1.16.5"],
  paper:   ["1.21.4", "1.21.3", "1.21.1", "1.20.6", "1.20.4", "1.20.1", "1.19.4", "1.18.2", "1.17.1", "1.16.5"],
  purpur:  ["1.21.4", "1.21.3", "1.21.1", "1.20.6", "1.20.4", "1.20.1", "1.19.4", "1.18.2", "1.17.1", "1.16.5"],
  fabric:  ["1.21.4", "1.21.3", "1.21.1", "1.20.6", "1.20.4", "1.20.1", "1.19.4", "1.18.2", "1.17.1", "1.16.5"],
  forge:   ["1.21.4", "1.20.6", "1.20.1", "1.19.4", "1.18.2", "1.16.5", "1.12.2"],
  neoforge:["1.21.4", "1.21.1", "1.20.6", "1.20.4", "1.20.1"],
  spigot:  ["1.21.4", "1.21.3", "1.21.1", "1.20.6", "1.20.4", "1.20.2", "1.20.1", "1.19.4", "1.18.2", "1.17.1", "1.16.5"],
  quilt:   ["1.21.4", "1.21.3", "1.21.1", "1.20.6", "1.20.4", "1.20.1", "1.19.4"],
  arclight:["1.21.4", "1.20.6", "1.20.1", "1.19.4", "1.18.2", "1.16.5"],
  bedrock: ["1.21.4", "1.21.3", "1.21.1", "1.20.6", "1.20.4", "1.20.1"],
  pocketmine: ["5.0.0", "4.0.0", "3.30.0"],
};

async function _fetchVersions(software: string): Promise<string[]> {
  try {
    switch (software) {
      case "vanilla":
      case "fabric":
      case "forge":
      case "neoforge": {
        // Todas las versiones estables (release), de más nueva a más vieja
        const res = await axios.get(
          "https://launchermeta.mojang.com/mc/game/version_manifest.json",
        );
        return res.data.versions
          .filter((v: any) => v.type === "release")
          .map((v: any) => v.id)
          .reverse();
      }

      case "paper": {
        // PaperMC retiró api.papermc.io/v2 -> Fill v3 (con User-Agent)
        const res = await axios.get(
          "https://fill.papermc.io/v3/projects/paper/versions",
          { headers: { "User-Agent": PAPER_UA } },
        );
        return (res.data.versions ?? []).map((v: any) => v.version.id);
      }

      case "purpur": {
        const res = await axios.get("https://api.purpurmc.org/v2/purpur");
        return [...res.data.versions].reverse();
      }

      default:
        return FALLBACK_VERSIONS[software] ?? FALLBACK_VERSIONS["paper"];
    }
  } catch {
    // Si alguna API externa falla (sin internet / bloqueado), usamos respaldo
    return FALLBACK_VERSIONS[software] ?? FALLBACK_VERSIONS["paper"];
  }
}