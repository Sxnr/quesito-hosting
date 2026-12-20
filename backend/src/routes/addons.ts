// =========================================================
// PLUGINS Y MODS de Minecraft (Modrinth / Hangar)
//   GET    /api/minecraft/:id/addons                 → tipo + instalados
//   GET    /api/minecraft/:id/addons/search          → buscar
//   POST   /api/minecraft/:id/addons/install         → instalar (+ dependencias)
//   GET    /api/minecraft/:id/addons/updates         → qué tiene versión nueva
//   POST   /api/minecraft/:id/addons/update          → actualizar uno
//   DELETE /api/minecraft/:id/addons/:file           → quitar
// Instalar un plugin es instalar código: exige el nivel "Archivos".
// =========================================================

import path from "path";
import type { FastifyInstance, FastifyReply } from "fastify";
import { MC_CONFIG } from "../config/minecraft";
import {
  AddonError, checkUpdates, install, listInstalled, removeAddon, search, targetFor,
  type Source, type Target,
} from "../minecraft/addons";
import * as bedrock from "../minecraft/bedrock";
import * as tcpshield from "../minecraft/tcpshield";
import { cloudflareService } from "../services/cloudflare";
import { testMinecraft } from "../services/connectionTest";
import { tpsCommand } from "../minecraft/stats";

const MC_DOMAIN_BASE = () => MC_CONFIG.domain;

type Id = { Params: { id: string } };

export default async function addonsRoutes(fastify: FastifyInstance) {
  const can = { preHandler: [fastify.requireServer("minecraft", "files")] };

  const target = async (id: string): Promise<Target> => {
    const row = await fastify.minecraft.getInstance(Number(id));
    if (!row) throw new AddonError("Servidor no encontrado", 404);
    return targetFor(row.software, row.version, path.join(MC_CONFIG.serversDir, row.folder_name));
  };

  const fail = (reply: FastifyReply, err: unknown) => {
    const e = err as Error & { status?: number };
    if (e instanceof AddonError) return reply.status(e.status).send({ error: "addons", message: e.message });
    const msg = /timeout|aborted/i.test(e.message) ? "El sitio de descargas no respondió a tiempo" : e.message;
    fastify.log.error(`Plugins/mods: ${e.message}`);
    return reply.status(502).send({ error: "addons", message: msg });
  };

  const source = (v: unknown): Source => (v === "hangar" ? "hangar" : "modrinth");

  // Backup de mods/plugins antes de tocarlos (solo si el servidor lo tiene activado)
  const preChange = async (id: string, note: string) => {
    if (fastify.mcBackups.isBusy(Number(id))) return;
    await fastify.mcStability.preChange(Number(id), "addons", note);
  };

  fastify.get<Id>("/api/minecraft/:id/addons", can, async (request, reply) => {
    try {
      const t = await target(request.params.id);
      return {
        kind: t.kind, folder: path.basename(t.folder), hangar: t.hangar, gameVersion: t.gameVersion,
        installed: listInstalled(t),
      };
    } catch (err) { return fail(reply, err); }
  });

  fastify.get<Id & { Querystring: { source?: string; q?: string; offset?: string } }>(
    "/api/minecraft/:id/addons/search",
    { ...can, config: { rateLimit: { max: 60, timeWindow: "1 minute" } } },
    async (request, reply) => {
      try {
        const t = await target(request.params.id);
        const offset = Math.max(0, Math.min(1000, Number(request.query.offset) || 0));
        return await search(t, source(request.query.source), String(request.query.q ?? ""), offset);
      } catch (err) { return fail(reply, err); }
    },
  );

  fastify.post<Id & { Body: { source?: string; id?: string } }>(
    "/api/minecraft/:id/addons/install",
    { ...can, config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (request, reply) => {
      try {
        const t = await target(request.params.id);
        await preChange(request.params.id, `Antes de instalar ${t.kind === "mod" ? "un mod" : "un plugin"}`);
        const r = await install(t, source(request.body?.source), String(request.body?.id ?? ""));
        const inst = fastify.minecraft.getInstance_mem(Number(request.params.id));
        for (const a of r.installed) inst?.log?.(`[Panel] Instalado ${a.title} ${a.version} (${a.file})`, "INFO");
        return { ...r, restart: inst?.isRunning ?? false };
      } catch (err) { return fail(reply, err); }
    },
  );

  fastify.get<Id>("/api/minecraft/:id/addons/updates", can, async (request, reply) => {
    try {
      return { updates: await checkUpdates(await target(request.params.id)) };
    } catch (err) { return fail(reply, err); }
  });

  fastify.post<Id & { Body: { file?: string } }>("/api/minecraft/:id/addons/update", can, async (request, reply) => {
    try {
      const t = await target(request.params.id);
      const item = listInstalled(t).find((a) => a.file === request.body?.file);
      if (!item?.source || !item.id) return reply.status(404).send({ error: "addons", message: "No se sabe de dónde vino este archivo" });
      await preChange(request.params.id, `Antes de actualizar ${item.file}`);
      if (item.source === "tcpshield") {
        const row = await fastify.minecraft.getInstance(Number(request.params.id));
        const r = await tcpshield.enable(t, row!.software);
        return { installed: r.installed.map((x) => ({ file: "", title: x, version: "" })), notes: r.notes };
      }
      if (item.source === "geysermc") {
        const row = await fastify.minecraft.getInstance(Number(request.params.id));
        const r = await bedrock.enable(t, row!.software);
        return { installed: r.installed.map((x) => ({ file: "", title: x, version: "" })), notes: r.notes };
      }
      return await install(t, item.source, item.id, { dependency: item.dependency });
    } catch (err) { return fail(reply, err); }
  });

  // ── Bedrock (Geyser + Floodgate) ───────────────────────
  fastify.get<Id>("/api/minecraft/:id/bedrock", { preHandler: [fastify.requireServer("minecraft", "view")] }, async (request, reply) => {
    try {
      const row = await fastify.minecraft.getInstance(Number(request.params.id));
      if (!row) return reply.status(404).send({ error: "not_found" });
      let t: Target | null = null;
      try { t = await target(request.params.id); } catch { /* vanilla, forge… */ }
      if (!t) return { supported: false, enabled: false, port: null, floodgate: false, note: "Geyser funciona con Paper, Purpur, Spigot, Fabric y NeoForge." };
      return bedrock.status(t, row.software, row.allocated_port ?? row.port);
    } catch (err) { return fail(reply, err); }
  });

  fastify.post<Id>("/api/minecraft/:id/bedrock", { ...can, config: { rateLimit: { max: 5, timeWindow: "1 minute" } } }, async (request, reply) => {
    try {
      const row = await fastify.minecraft.getInstance(Number(request.params.id));
      const t = await target(request.params.id);
      const r = await bedrock.enable(t, row!.software);
      fastify.minecraft.getInstance_mem(Number(request.params.id))?.log(`[Panel] Bedrock activado: ${r.installed.join(", ")}`, "INFO");
      return { ...r, status: bedrock.status(t, row!.software, row!.allocated_port ?? row!.port) };
    } catch (err) { return fail(reply, err); }
  });

  fastify.delete<Id>("/api/minecraft/:id/bedrock", can, async (request, reply) => {
    try {
      bedrock.disable(await target(request.params.id));
      return { success: true };
    } catch (err) { return fail(reply, err); }
  });

  // ── TCPShield (proxy anti-DDoS) ─────────────────────────
  // GET: modo + origen para pegar en TCPShield + si el plugin está puesto
  fastify.get<Id>("/api/minecraft/:id/tcpshield", { preHandler: [fastify.requireServer("minecraft", "view")] }, async (request, reply) => {
    const info = await fastify.minecraft.getNetworkInfo(Number(request.params.id));
    if (!info) return reply.status(404).send({ error: "not_found" });
    let plugin: tcpshield.TcpShieldStatus | null = null;
    try { plugin = tcpshield.status(await target(request.params.id)); } catch { /* vanilla: sin plugins */ }
    return { ...info.tcpshield, fqdn: info.dns_created ? info.fqdn : null, plugin };
  });

  // PUT: activar (con el destino del CNAME) o quitar. Cambia el DNS: solo admin.
  fastify.put<Id & { Body: { target?: string | null } }>(
    "/api/minecraft/:id/tcpshield",
    { preHandler: [fastify.requireAdmin] },
    async (request, reply) => {
      try {
        const t = request.body?.target;
        await fastify.minecraft.setTcpShield(Number(request.params.id), t ? String(t) : null);
        const info = await fastify.minecraft.getNetworkInfo(Number(request.params.id));
        return { success: true, ...info!.tcpshield };
      } catch (err) {
        const e = err as Error & { statusCode?: number };
        return reply.status(e.statusCode ?? 500).send({ error: "tcpshield", message: e.message });
      }
    },
  );

  // POST plugin: instala/actualiza el plugin (o mod) de IP real
  fastify.post<Id>("/api/minecraft/:id/tcpshield/plugin", { ...can, config: { rateLimit: { max: 5, timeWindow: "1 minute" } } }, async (request, reply) => {
    try {
      const row = await fastify.minecraft.getInstance(Number(request.params.id));
      const t = await target(request.params.id);
      const r = await tcpshield.enable(t, row!.software);
      fastify.minecraft.getInstance_mem(Number(request.params.id))?.log(`[Panel] TCPShield instalado: ${r.installed.join(", ")} (reinicia para activarlo)`, "INFO");
      return { ...r, plugin: tcpshield.status(t) };
    } catch (err) { return fail(reply, err); }
  });

  // ── Probar conexión (encendido, puerto, DNS y desde internet) ──
  fastify.post<Id>("/api/minecraft/:id/test-connection", {
    preHandler: [fastify.requireServer("minecraft", "view")],
    config: { rateLimit: { max: 6, timeWindow: "1 minute" } },
  }, async (request, reply) => {
    const id = Number(request.params.id);
    const row = await fastify.minecraft.getInstance(id);
    if (!row) return reply.status(404).send({ error: "not_found" });
    const mem = fastify.minecraft.getInstance_mem(id);
    let expectedIp = "";
    try { expectedIp = await cloudflareService.getPublicIp(); } catch { /* sin internet */ }
    let bedrockPort: number | null = null;
    try {
      const st = bedrock.status(await target(request.params.id), row.software, row.allocated_port ?? row.port);
      if (st.enabled) bedrockPort = st.port;
    } catch { /* sin plugins/mods */ }
    const steps = await testMinecraft({
      running: mem?.isRunning ?? false,
      online: mem?.status === "online",
      port: fastify.minecraft.configuredPort(row),
      publicPort: fastify.minecraft.routerPort ?? undefined,
      fqdn: row.subdomain && row.dns_created ? `${row.subdomain}.${MC_DOMAIN_BASE()}` : null,
      expectedIp,
      relay: !!MC_CONFIG.edgeIp,
      bedrockPort,
      tcpshieldTarget: row.tcpshield_target ?? null,
    });
    return { steps, at: new Date().toISOString() };
  });

  // Gráfica de TPS / RAM / CPU (puntos de 1 minuto, hasta 24 h)
  fastify.get<Id & { Querystring: { minutes?: string } }>(
    "/api/minecraft/:id/stats",
    { preHandler: [fastify.requireServer("minecraft", "view")] },
    async (request, reply) => {
      const row = await fastify.minecraft.getInstance(Number(request.params.id));
      if (!row) return reply.status(404).send({ error: "not_found" });
      const minutes = Math.min(1440, Math.max(10, Number(request.query.minutes) || 60));
      return {
        tpsSupported: tpsCommand(row.software) !== null,
        ramLimitMb: row.ram_mb,
        points: fastify.minecraft.stats.get(Number(request.params.id), minutes),
      };
    },
  );

  fastify.delete<Id & { Params: { id: string; file: string } }>("/api/minecraft/:id/addons/:file", can, async (request, reply) => {
    try {
      const t = await target(request.params.id);
      await preChange(request.params.id, `Antes de quitar ${path.basename(request.params.file)}`);
      removeAddon(t, request.params.file);
      return { success: true };
    } catch (err) { return fail(reply, err); }
  });
}
