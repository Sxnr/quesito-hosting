// =========================================================
// MINECRAFT — importar modpacks, servidores ya armados y mundos
// =========================================================

import type { FastifyInstance, FastifyReply } from "fastify";
import path from "path";
import fs from "fs";
import type { Readable } from "stream";
import { CHUNK_MAX_BYTES, stagedPath, tmpDir, uploadChunk } from "../utils/fileManager";
import { downloadWorld, listWorldFiles, searchWorlds } from "../minecraft/worldStore";
import { curseforgeKey, ModpackError } from "../minecraft/modpacks";
import { importMinecraftWorld, validWorldName } from "../minecraft/worldImport";
import { MC_CONFIG } from "../config/minecraft";
import { asError } from "../utils/errors";

export default async function minecraftImportRoutes(fastify: FastifyInstance) {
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
      const { name, path: srcPath, ramMb, copy } = request.body ?? ({} as Partial<{ name: string; path: string; ramMb: number; copy: boolean }>);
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
      } catch (err) {
        const e = asError(err);
        fastify.log.error(err);
        return reply.status(e.statusCode || 500).send({ error: "import_error", message: e.message });
      }
    },
  );

  // Importar un servidor/modpack comprimido. Primero se sube por partes a
  // /import/upload (Cloudflare corta a los 100 MB) y luego se llama a /import/zip.
  fastify.post<{ Querystring: { id?: string; offset?: string; total?: string } }>(
    "/api/minecraft/import/upload",
    { preHandler: [fastify.requireAdmin], bodyLimit: CHUNK_MAX_BYTES + 1024 },
    async (request, reply) => {
      try {
        return await uploadChunk(MC_CONFIG.serversDir, {
          uploadId: String(request.query.id ?? ""),
          offset: Number(request.query.offset ?? 0),
          total: Number(request.query.total ?? 0),
          dest: "",
          stage: true,
          body: request.body as Readable,
        });
      } catch (err) {
        const e = err as Error & { statusCode?: number; received?: number };
        return reply.status(e.statusCode || 500).send({ error: "upload_error", message: e.message, received: e.received });
      }
    },
  );

  fastify.post<{ Body: { upload?: string; name?: string; ramMb?: number } }>(
    "/api/minecraft/import/zip",
    { preHandler: [fastify.requireAdmin] },
    async (request, reply) => {
      const user = request.user as { id: number };
      let archive: string;
      try {
        archive = stagedPath(MC_CONFIG.serversDir, String(request.body?.upload ?? ""));
      } catch (err) {
        return reply.status(404).send({ error: "import_error", message: (err as Error).message });
      }
      const name = String(request.body?.name || "Servidor importado").trim().slice(0, 80);
      try {
        const instance = await fastify.minecraft.importZip({
          name, zipPath: archive, ramMb: Number(request.body?.ramMb) || undefined, createdBy: user.id || undefined,
        });
        return { success: true, instance };
      } catch (err) {
        const e = err as Error & { statusCode?: number };
        fastify.log.error(e);
        return reply.status(e.statusCode && e.statusCode < 500 ? e.statusCode : 500).send({ error: "import_error", message: e.message });
      } finally {
        fs.rmSync(archive, { force: true });
      }
    },
  );

  // ── Importar un mundo (.zip/.tar.gz/.rar ya subido por partes) ──
  // Corre en segundo plano (un mundo grande puede tardar más que el
  // límite de 100 s de Cloudflare); el panel consulta el estado.
  const worldJobs = new Map<number, { running: boolean; ok?: boolean; message: string; at: string }>();

  fastify.get<{ Params: { id: string } }>(
    "/api/minecraft/:id/world/import",
    { preHandler: [fastify.requireServer("minecraft", "manage")] },
    async (request) => ({ job: worldJobs.get(parseInt(request.params.id)) ?? null }),
  );

  fastify.post<{ Params: { id: string }; Body: { upload?: string; worldName?: string; backup?: boolean } }>(
    "/api/minecraft/:id/world/import",
    { preHandler: [fastify.requireServer("minecraft", "manage")] },
    async (request, reply) => {
      const id = parseInt(request.params.id);
      const row = await fastify.minecraft.getInstance(id);
      if (!row) return reply.status(404).send({ error: "not_found" });
      if (fastify.minecraft.getInstance_mem(id).isRunning) {
        return reply.status(409).send({ error: "running", message: "Apaga el servidor antes de cambiar el mundo" });
      }
      if (worldJobs.get(id)?.running) return reply.status(409).send({ error: "busy", message: "Ya se está importando un mundo" });
      const baseDir = path.join(MC_CONFIG.serversDir, row.folder_name);
      let archive: string;
      let worldName: string;
      try {
        archive = stagedPath(baseDir, String(request.body?.upload ?? ""));
        worldName = validWorldName(String(request.body?.worldName || "world"));
      } catch (err) {
        const e = err as Error & { statusCode?: number };
        return reply.status(e.statusCode || 400).send({ error: "import_error", message: e.message });
      }
      const instance = fastify.minecraft.getInstance_mem(id);
      worldJobs.set(id, { running: true, message: "Importando mundo...", at: new Date().toISOString() });
      void (async () => {
        try {
          // Copia de seguridad del mundo actual, por si acaso
          if (request.body?.backup !== false && !fastify.mcBackups.isBusy(id)) {
            await fastify.mcBackups
              .create(id, { scope: "world", kind: "pre-restore", note: "Antes de subir un mundo" })
              .catch(() => null); // sin mundo previo: no hay nada que respaldar
          }
          const r = await importMinecraftWorld(baseDir, archive, worldName);
          instance.log(`[Panel] Mundo importado como "${r.worldName}" (${r.parts.join(", ")})`);
          worldJobs.set(id, { running: false, ok: true, message: `Mundo cargado como "${r.worldName}". Enciende el servidor para usarlo.`, at: new Date().toISOString() });
        } catch (err) {
          worldJobs.set(id, { running: false, ok: false, message: (err as Error).message, at: new Date().toISOString() });
        } finally {
          fs.rmSync(archive, { force: true });
        }
      })();
      return reply.status(202).send({ success: true, started: true });
    },
  );

  // ── Tienda de mundos (CurseForge) ──
  const storeFail = (reply: FastifyReply, err: unknown) => {
    const e = err as Error & { statusCode?: number };
    const status = err instanceof ModpackError ? err.status : e.statusCode || 500;
    return reply.status(status).send({ error: "world_store", message: e.message });
  };

  fastify.get<{ Params: { id: string }; Querystring: { q?: string; offset?: string; version?: string } }>(
    "/api/minecraft/:id/worlds/search",
    { preHandler: [fastify.requireServer("minecraft", "manage")] },
    async (request, reply) => {
      if (!curseforgeKey()) return { available: false, hits: [], total: 0 };
      try {
        const r = await searchWorlds(String(request.query.q ?? ""), parseInt(request.query.offset ?? "0") || 0, String(request.query.version ?? ""));
        return { available: true, ...r };
      } catch (err) {
        return storeFail(reply, err);
      }
    },
  );

  fastify.get<{ Params: { id: string; pid: string } }>(
    "/api/minecraft/:id/worlds/:pid/files",
    { preHandler: [fastify.requireServer("minecraft", "manage")] },
    async (request, reply) => {
      try {
        return { files: await listWorldFiles(request.params.pid) };
      } catch (err) {
        return storeFail(reply, err);
      }
    },
  );

  fastify.post<{ Params: { id: string }; Body: { projectId?: string; fileId?: string; backup?: boolean } }>(
    "/api/minecraft/:id/worlds/install",
    { preHandler: [fastify.requireServer("minecraft", "manage")] },
    async (request, reply) => {
      const id = parseInt(request.params.id);
      const row = await fastify.minecraft.getInstance(id);
      if (!row) return reply.status(404).send({ error: "not_found" });
      if (row.edition === "bedrock") return reply.status(400).send({ error: "bedrock", message: "Los mundos de la tienda son de Java" });
      if (!curseforgeKey()) return reply.status(412).send({ error: "no_key", message: "Falta CURSEFORGE_API_KEY en el .env del panel" });
      if (fastify.minecraft.getInstance_mem(id).isRunning) {
        return reply.status(409).send({ error: "running", message: "Apaga el servidor antes de cambiar el mundo" });
      }
      if (worldJobs.get(id)?.running) return reply.status(409).send({ error: "busy", message: "Ya se está cargando un mundo" });
      const projectId = String(request.body?.projectId ?? "");
      const fileId = String(request.body?.fileId ?? "");
      if (!/^\d{1,10}$/.test(projectId) || !/^\d{1,12}$/.test(fileId)) return reply.status(400).send({ error: "bad_request", message: "Mundo inválido" });
      const baseDir = path.join(MC_CONFIG.serversDir, row.folder_name);
      const instance = fastify.minecraft.getInstance_mem(id);
      const props = readLevelName(baseDir);
      worldJobs.set(id, { running: true, message: "Descargando el mundo…", at: new Date().toISOString() });
      void (async () => {
        let archive: string | null = null;
        try {
          const dl = await downloadWorld(projectId, fileId, tmpDir(baseDir));
          archive = dl.file;
          if (request.body?.backup !== false && !fastify.mcBackups.isBusy(id)) {
            worldJobs.set(id, { running: true, message: "Guardando un backup del mundo actual…", at: new Date().toISOString() });
            await fastify.mcBackups
              .create(id, { scope: "world", kind: "pre-restore", note: `Antes de cargar "${dl.title}" de la tienda` })
              .catch(() => null);
          }
          worldJobs.set(id, { running: true, message: "Descomprimiendo…", at: new Date().toISOString() });
          const r = await importMinecraftWorld(baseDir, archive, props);
          instance.log(`[Panel] Mundo "${dl.title}" (${dl.version}) cargado desde la tienda como "${r.worldName}"`);
          worldJobs.set(id, { running: false, ok: true, message: `"${dl.title}" listo. Enciende el servidor para jugarlo.`, at: new Date().toISOString() });
        } catch (err) {
          worldJobs.set(id, { running: false, ok: false, message: (err as Error).message, at: new Date().toISOString() });
        } finally {
          if (archive) fs.rmSync(archive, { force: true });
        }
      })();
      return reply.status(202).send({ success: true, started: true });
    },
  );
}

// level-name actual (para reemplazar ese mundo)
function readLevelName(dir: string): string {
  try {
    const m = fs.readFileSync(path.join(dir, "server.properties"), "utf8").match(/^level-name=(.*)$/m);
    const name = (m?.[1] ?? "").trim();
    return name && /^[A-Za-z0-9_\-. ]{1,64}$/.test(name) && !name.includes("..") ? name : "world";
  } catch {
    return "world";
  }
}
