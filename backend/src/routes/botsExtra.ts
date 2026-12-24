// =========================================================
// BOTS (H2) — Ajustes, lenguajes y versiones, memoria y
// secretos compartidos
//   PUT    /api/bots/:id/settings          → nombre, comando, lenguaje, límite de RAM, secretos
//   GET    /api/bots/:id/stats             → memoria y lenguaje en uso
//   GET    /api/bots/runtimes              → lenguajes, versiones instaladas y descargables
//   POST   /api/bots/runtimes/:kind/install → descarga una versión (en segundo plano)
//   DELETE /api/bots/runtimes/:kind/:version
//   GET/POST/PUT/DELETE /api/bots/secrets   → secretos compartidos (solo admin)
//   GET    /api/bots/:id/discord           → panel de Discord (servidores, comandos)
//   GET    /api/bots/:id/discord/guilds/:gid → un servidor: miembros, roles, comandos
//   DELETE /api/bots/:id/discord/guilds/:gid → sacar al bot de un servidor
//   DELETE /api/bots/:id/discord/commands/:cid?guild= → borrar un comando registrado
// =========================================================

import { atLeast, type Access } from '../services/permissions'
import type { FastifyInstance } from 'fastify'
import {
  RUNTIMES, RUNTIME_KINDS, runtimeInfo, resolveKind, validVersion,
  type BotRuntimeChoice, type RuntimeKind,
} from '../bots/runtimes'
import { SECRET_NAME } from '../services/sharedSecrets'
import { errMsg } from '../utils/errors'
import { DiscordClient, DiscordError, findToken } from '../bots/discord'

interface SettingsBody {
  name?: string
  runCommand?: string
  autostart?: boolean
  runtime?: BotRuntimeChoice
  memoryLimitMb?: number
  sharedSecrets?: string[]
}

export default async function botsExtraRoutes(fastify: FastifyInstance) {
  const jobs = new Map<string, { state: 'running' | 'error'; message?: string }>()

  // ── Ajustes del bot ───────────────────────────────────
  fastify.put<{ Params: { id: string }; Body: SettingsBody }>('/api/bots/:id/settings', {
    preHandler: [fastify.requireServer('bot', 'manage')],
  }, async (request, reply) => {
    const id = Number(request.params.id)
    const meta = fastify.bots.getMeta(id)
    if (!meta) return reply.status(404).send({ error: 'not_found' })
    const b = request.body ?? {}
    const isAdmin = (request.user as { role?: string }).role === 'admin'
    const isOwner = atLeast((request as { access?: Access }).access, 'owner')
    const patch: SettingsBody = {}

    if (b.name !== undefined) {
      const name = String(b.name).trim()
      if (!name || name.length > 60) return reply.status(400).send({ error: 'bad_name', message: 'El nombre debe tener entre 1 y 60 caracteres' })
      patch.name = name
    }
    if (b.autostart !== undefined) patch.autostart = !!b.autostart
    if (b.memoryLimitMb !== undefined) {
      const mb = Math.round(Number(b.memoryLimitMb))
      if (!Number.isFinite(mb) || mb < 0 || mb > 65536 || (mb > 0 && mb < 64)) {
        return reply.status(400).send({ error: 'bad_memory', message: 'El límite va de 64 MB a 64 GB (0 = sin límite)' })
      }
      patch.memoryLimitMb = mb
    }
    // Qué se ejecuta: admin o dueño del bot. Los secretos compartidos son de todo el panel: solo el admin
    if ((b.runCommand !== undefined || b.runtime !== undefined) && !isOwner) {
      return reply.status(403).send({ error: 'forbidden', message: 'Solo el administrador o el dueño del bot cambian el comando y el lenguaje' })
    }
    if (b.sharedSecrets !== undefined && !isAdmin) {
      return reply.status(403).send({ error: 'forbidden', message: 'Solo el administrador asigna secretos compartidos' })
    }
    if (b.runCommand !== undefined) {
      const cmd = String(b.runCommand).trim()
      if (!cmd || cmd.length > 300 || /[\r\n]/.test(cmd)) return reply.status(400).send({ error: 'bad_command', message: 'Comando de arranque no válido' })
      patch.runCommand = cmd
    }
    if (b.runtime !== undefined) {
      const kind = b.runtime?.kind
      const version = b.runtime?.version || 'system'
      if (kind !== 'auto' && !RUNTIME_KINDS.has(kind)) return reply.status(400).send({ error: 'bad_runtime', message: 'Lenguaje no válido' })
      if (kind !== 'auto' && !validVersion(kind, version)) return reply.status(400).send({ error: 'bad_version', message: 'Versión no válida' })
      patch.runtime = { kind, version: kind === 'auto' ? 'system' : version }
    }
    if (b.sharedSecrets !== undefined) {
      if (!Array.isArray(b.sharedSecrets) || b.sharedSecrets.some((n) => typeof n !== 'string' || !SECRET_NAME.test(n))) {
        return reply.status(400).send({ error: 'bad_secrets' })
      }
      patch.sharedSecrets = [...new Set(b.sharedSecrets)].filter((n) => fastify.sharedSecrets.has(n))
    }
    const updated = fastify.bots.updateSettings(id, patch)
    return { success: true, bot: { id, name: updated.name, runCommand: updated.runCommand, autostart: updated.autostart,
      runtime: updated.runtime ?? { kind: 'auto', version: 'system' }, memoryLimitMb: updated.memoryLimitMb ?? 0,
      sharedSecrets: updated.sharedSecrets ?? [] } }
  })

  // ── Memoria y lenguaje en uso ─────────────────────────
  fastify.get<{ Params: { id: string } }>('/api/bots/:id/stats', {
    preHandler: [fastify.requireServer('bot', 'view')],
  }, async (request, reply) => {
    const id = Number(request.params.id)
    const meta = fastify.bots.getMeta(id)
    if (!meta) return reply.status(404).send({ error: 'not_found' })
    const rt = fastify.bots.getRuntime(id)
    let kind: RuntimeKind | null = null
    try { kind = resolveKind(meta.runtime, fastify.bots.getBotDir(id)) } catch { /* sin carpeta */ }
    return {
      memoryMb: rt?.memoryMb ?? null,
      memoryLimitMb: meta.memoryLimitMb ?? 0,
      memoryRestarts: rt?.memoryRestarts ?? 0,
      runtime: meta.runtime ?? { kind: 'auto', version: 'system' },
      detected: kind,
      runtimeName: kind ? runtimeInfo(kind).name : null,
      sharedSecrets: meta.sharedSecrets ?? [],
    }
  })

  // ── Lenguajes y versiones ─────────────────────────────
  fastify.get('/api/bots/runtimes', { preHandler: [fastify.authenticate] }, async () => {
    const store = fastify.bots.runtimesStore
    const list = await Promise.all(RUNTIMES.map(async (r) => ({
      ...r,
      system: r.kind === 'custom' ? null : store.systemVersion(r.kind),
      installed: r.downloadable ? store.installed(r.kind) : store.localChoices(r.kind),
      available: r.downloadable ? await store.remoteChoices(r.kind) : [],
      jobs: [...jobs.entries()].filter(([k]) => k.startsWith(`${r.kind}@`))
        .map(([k, v]) => ({ version: k.split('@')[1], ...v })),
    })))
    return { runtimes: list }
  })

  fastify.post<{ Params: { kind: string }; Body: { version?: string } }>('/api/bots/runtimes/:kind/install', {
    preHandler: [fastify.requireAdmin],
  }, async (request, reply) => {
    const kind = request.params.kind as RuntimeKind
    const version = String(request.body?.version ?? '').trim()
    if (!RUNTIME_KINDS.has(kind) || !runtimeInfo(kind).downloadable) return reply.status(400).send({ error: 'bad_runtime', message: 'Ese lenguaje no se descarga desde el panel' })
    if (!version || version === 'system' || !validVersion(kind, version)) return reply.status(400).send({ error: 'bad_version', message: 'Versión no válida' })
    const key = `${kind}@${version}`
    if (jobs.get(key)?.state === 'running') return { success: true, started: false }
    jobs.set(key, { state: 'running' })
    fastify.bots.runtimesStore.ensure(kind, version, (l) => request.log.info(l))
      .then(() => jobs.delete(key))
      .catch((err) => jobs.set(key, { state: 'error', message: errMsg(err) }))
    return { success: true, started: true }
  })

  fastify.delete<{ Params: { kind: string; version: string } }>('/api/bots/runtimes/:kind/:version', {
    preHandler: [fastify.requireAdmin],
  }, async (request, reply) => {
    const kind = request.params.kind as RuntimeKind
    const { version } = request.params
    if (!RUNTIME_KINDS.has(kind) || !runtimeInfo(kind).downloadable || !validVersion(kind, version) || version === 'system') {
      return reply.status(400).send({ error: 'bad_runtime' })
    }
    const users = fastify.bots.listBots().filter((b) => {
      const m = fastify.bots.getMeta(b.id)
      return m?.runtime?.kind === kind && m.runtime.version === version
    })
    if (users.length) {
      return reply.status(409).send({ error: 'in_use', message: `La usan: ${users.map((u) => u.name).join(', ')}` })
    }
    fastify.bots.runtimesStore.remove(kind, version)
    jobs.delete(`${kind}@${version}`)
    return { success: true }
  })

  // ── Secretos compartidos ──────────────────────────────
  const usedBy = (name: string) => fastify.bots.botsUsingSecret(name)

  fastify.get('/api/bots/secrets', { preHandler: [fastify.requireAdmin] }, async () => {
    const bots = fastify.bots.listBots().map((b) => ({ id: b.id, name: b.name }))
    return { secrets: await fastify.sharedSecrets.list(usedBy), bots }
  })

  fastify.post<{ Body: { name?: string; value?: string; description?: string } }>('/api/bots/secrets', {
    preHandler: [fastify.requireAdmin],
  }, async (request, reply) => {
    const name = String(request.body?.name ?? '').trim().toUpperCase()
    const value = String(request.body?.value ?? '')
    if (!SECRET_NAME.test(name)) return reply.status(400).send({ error: 'bad_name', message: 'Usa MAYÚSCULAS, números y _ (por ejemplo OPENAI_API_KEY)' })
    if (!value || value.length > 8192) return reply.status(400).send({ error: 'bad_value', message: 'El valor no puede ir vacío' })
    if (fastify.sharedSecrets.has(name)) return reply.status(409).send({ error: 'exists', message: 'Ya existe un secreto con ese nombre' })
    await fastify.sharedSecrets.create(name, value, request.body?.description?.trim().slice(0, 200) || null)
    return { success: true }
  })

  fastify.put<{ Params: { sid: string }; Body: { name?: string; value?: string; description?: string; bots?: number[] } }>('/api/bots/secrets/:sid', {
    preHandler: [fastify.requireAdmin],
  }, async (request, reply) => {
    const b = request.body ?? {}
    const patch: { name?: string; value?: string; description?: string | null } = {}
    if (b.name !== undefined) {
      const name = String(b.name).trim().toUpperCase()
      if (!SECRET_NAME.test(name)) return reply.status(400).send({ error: 'bad_name', message: 'Usa MAYÚSCULAS, números y _' })
      patch.name = name
    }
    if (b.value !== undefined && b.value !== '') {
      if (String(b.value).length > 8192) return reply.status(400).send({ error: 'bad_value' })
      patch.value = String(b.value)
    }
    if (b.description !== undefined) patch.description = String(b.description).trim().slice(0, 200) || null
    let res
    try {
      res = await fastify.sharedSecrets.update(Number(request.params.sid), patch)
    } catch (err) {
      if ((err as { code?: string }).code === '23505') return reply.status(409).send({ error: 'exists', message: 'Ya existe un secreto con ese nombre' })
      throw err
    }
    if (!res) return reply.status(404).send({ error: 'not_found' })
    if (res.old !== res.name) fastify.bots.renameSecret(res.old, res.name)
    // Elegir qué bots lo reciben desde la misma ventana
    if (Array.isArray(b.bots)) {
      const want = new Set(b.bots.map(Number))
      for (const bot of fastify.bots.listBots()) {
        const m = fastify.bots.getMeta(bot.id)
        if (!m) continue
        const has = (m.sharedSecrets ?? []).includes(res.name)
        if (want.has(bot.id) && !has) fastify.bots.updateSettings(bot.id, { sharedSecrets: [...(m.sharedSecrets ?? []), res.name] })
        if (!want.has(bot.id) && has) fastify.bots.updateSettings(bot.id, { sharedSecrets: (m.sharedSecrets ?? []).filter((n) => n !== res.name) })
      }
    }
    return { success: true, restartNeeded: usedBy(res.name).filter((id) => fastify.bots.isRunning(id)) }
  })

  fastify.delete<{ Params: { sid: string } }>('/api/bots/secrets/:sid', {
    preHandler: [fastify.requireAdmin],
  }, async (request, reply) => {
    const name = await fastify.sharedSecrets.remove(Number(request.params.sid))
    if (!name) return reply.status(404).send({ error: 'not_found' })
    for (const id of usedBy(name)) {
      const m = fastify.bots.getMeta(id)
      if (m) fastify.bots.updateSettings(id, { sharedSecrets: (m.sharedSecrets ?? []).filter((n) => n !== name) })
    }
    return { success: true }
  })

  // ── Panel de Discord ──────────────────────────────────
  // Respuestas guardadas 30 s por bot para no gastar el límite de Discord
  const cache = new Map<string, { at: number; data: unknown }>()
  const clientFor = (id: number) => {
    if (!fastify.bots.getMeta(id)) throw new DiscordError(404, 'Bot no encontrado')
    const found = findToken(fastify.bots.envFor(id) as Record<string, string>)
    if (!found) {
      throw new DiscordError(412, 'No encontré el token del bot. Agrega DISCORD_TOKEN (o TOKEN) en las variables del bot o como secreto compartido.')
    }
    return { client: new DiscordClient(found.token), key: found.key }
  }
  const fail = (reply: import('fastify').FastifyReply, err: unknown) => {
    const status = err instanceof DiscordError ? err.status : 502
    const code = status === 412 ? 'no_token' : status === 401 ? 'bad_token' : 'discord_error'
    return reply.status(status === 401 || status === 412 ? 400 : status >= 500 ? 502 : status)
      .send({ error: code, message: errMsg(err) })
  }

  fastify.get<{ Params: { id: string }; Querystring: { fresh?: string } }>('/api/bots/:id/discord', {
    preHandler: [fastify.requireServer('bot', 'manage')],
  }, async (request, reply) => {
    const id = Number(request.params.id)
    const ck = `o:${id}`
    const hit = cache.get(ck)
    if (hit && Date.now() - hit.at < 30_000 && request.query.fresh !== '1') return hit.data
    try {
      const { client, key } = clientFor(id)
      const data = { ...(await client.overview()), tokenVar: key }
      cache.set(ck, { at: Date.now(), data })
      return data
    } catch (err) { return fail(reply, err) }
  })

  fastify.get<{ Params: { id: string; gid: string } }>('/api/bots/:id/discord/guilds/:gid', {
    preHandler: [fastify.requireServer('bot', 'manage')],
  }, async (request, reply) => {
    const id = Number(request.params.id)
    const ck = `g:${id}:${request.params.gid}`
    const hit = cache.get(ck)
    if (hit && Date.now() - hit.at < 30_000) return hit.data
    try {
      const { client } = clientFor(id)
      const ov = cache.get(`o:${id}`)?.data as { app?: { id: string } } | undefined
      const appId = ov?.app?.id ?? (await client.call<{ id: string }>('GET', '/oauth2/applications/@me')).id
      const data = await client.guild(appId, request.params.gid)
      cache.set(ck, { at: Date.now(), data })
      return data
    } catch (err) { return fail(reply, err) }
  })

  fastify.delete<{ Params: { id: string; gid: string } }>('/api/bots/:id/discord/guilds/:gid', {
    preHandler: [fastify.requireServer('bot', 'manage')],
  }, async (request, reply) => {
    const id = Number(request.params.id)
    try {
      await clientFor(id).client.leaveGuild(request.params.gid)
      cache.delete(`o:${id}`)
      return { success: true }
    } catch (err) { return fail(reply, err) }
  })

  fastify.delete<{ Params: { id: string; cid: string }; Querystring: { guild?: string } }>('/api/bots/:id/discord/commands/:cid', {
    preHandler: [fastify.requireServer('bot', 'manage')],
  }, async (request, reply) => {
    const id = Number(request.params.id)
    try {
      const { client } = clientFor(id)
      const appId = (await client.call<{ id: string }>('GET', '/oauth2/applications/@me')).id
      await client.deleteCommand(appId, request.params.cid, request.query.guild || null)
      for (const k of [...cache.keys()]) if (k.startsWith(`o:${id}`) || k.startsWith(`g:${id}:`)) cache.delete(k)
      return { success: true }
    } catch (err) { return fail(reply, err) }
  })
}
