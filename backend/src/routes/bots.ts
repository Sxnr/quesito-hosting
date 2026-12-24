// =========================================================
// BOTS ROUTES — API REST + WebSocket del módulo de Bots
// =========================================================

import type { FastifyInstance } from 'fastify'
import path from 'path'
import fs from 'fs'
import { pipeline } from 'stream/promises'
import { atLeast, type Access, type Level } from '../services/permissions'
import { publicMeta, listTemplates } from '../bots/BotManager'
import { errMsg } from '../utils/errors'

export default async function botsRoutes(fastify: FastifyInstance) {
  const can = (level: Level) => [fastify.requireServer('bot', level)]

  // ── Listar (solo los bots a los que el usuario tiene acceso) ──
  fastify.get('/api/bots', { preHandler: [fastify.authenticate] }, async (request) => {
    return { bots: await fastify.perms.filterList(request.user, 'bot', fastify.bots.listBots()) }
  })

  // ── Plantillas para empezar un bot desde cero ────────
  fastify.get('/api/bots/templates', { preHandler: [fastify.requireAdmin] }, async () => {
    return { templates: listTemplates() }
  })

  // ── Crear (solo admin) ───────────────────────────────
  fastify.post<{
    Body: {
      name: string
      source: 'upload' | 'git' | 'template'
      repo?: string
      subdir?: string
      template?: string
      runCommand?: string
      env?: Record<string, string>
      autostart?: boolean
    }
  }>('/api/bots', { preHandler: [fastify.requireAdmin] }, async (request, reply) => {

    const { name, source, repo, subdir, template, runCommand, env, autostart } = request.body
    if (!name || !source) return reply.status(400).send({ error: 'missing_fields' })
    if (source === 'git' && !repo)
      return reply.status(400).send({ error: 'missing_repo' })
    if (source === 'template' && !listTemplates().some((t) => t.id === template))
      return reply.status(400).send({ error: 'invalid_template' })
    try {
      const bot = await fastify.bots.createBot({ name, source, repo, subdir, template, runCommand, env, autostart })
      return { success: true, bot }
    } catch (err) {
      if (String(errMsg(err)).startsWith('URL de repositorio no válida'))
        return reply.status(400).send({ error: 'invalid_repo', message: errMsg(err) })
      request.log.error({ err }, 'Error creando bot')
      return reply.status(500).send({ error: 'create_error', message: errMsg(err) })
    }
  })

  // ── Detalle ──────────────────────────────────────────
  fastify.get<{ Params: { id: string } }>(
    '/api/bots/:id', { preHandler: can('view') }, async (request, reply) => {
      const id = parseInt(request.params.id)
      if (isNaN(id)) return reply.status(400).send({ error: 'invalid_id' })
      const bot = fastify.bots.getMeta(id)
      if (!bot) return reply.status(404).send({ error: 'not_found' })
      const rt = fastify.bots.getRuntime(id)
      return {
        ...publicMeta(bot),
        access: (request as typeof request & { access?: Access }).access,
        status: rt?.status ?? 'offline',
        startedAt: rt?.startedAt ?? null,
        pid: rt?.proc?.pid ?? null,
      }
    })

  // ── Eliminar (admin o dueño del bot) ────────────────
  fastify.delete<{ Params: { id: string } }>(
    '/api/bots/:id', { preHandler: [fastify.requireServer('bot', 'owner')] }, async (request, reply) => {
  
      const id = parseInt(request.params.id)
      if (isNaN(id)) return reply.status(400).send({ error: 'invalid_id' })
      try {
        await fastify.bots.deleteBot(id)
        await fastify.botBackups.removeAll(id)
        await fastify.perms.removeServer('bot', id)
        return { success: true }
      }
      catch (err) { return reply.status(500).send({ error: 'delete_error', message: errMsg(err) }) }
    })

  // ── Start / Stop / Restart ───────────────────────────
  for (const [verb, method] of [['start', 'startBot'], ['stop', 'stopBot'], ['restart', 'restartBot']] as const) {
    fastify.post<{ Params: { id: string } }>(
      `/api/bots/:id/${verb}`, { preHandler: can('operate') }, async (request, reply) => {
        const id = parseInt(request.params.id)
        if (isNaN(id)) return reply.status(400).send({ error: 'invalid_id' })
        try { fastify.bots[method](id); return { success: true, message: `Bot ${verb}` } }
        catch (err) { return reply.status(500).send({ error: `${verb}_error`, message: errMsg(err) }) }
      })
  }

  // ── git pull (solo git) ──────────────────────────────
  fastify.post<{ Params: { id: string } }>(
    '/api/bots/:id/pull', { preHandler: can('files') }, async (request, reply) => {
      const id = parseInt(request.params.id)
      if (isNaN(id)) return reply.status(400).send({ error: 'invalid_id' })
      try { fastify.bots.pullRepo(id); return { success: true, message: 'git pull ejecutado' } }
      catch (err) { return reply.status(500).send({ error: 'pull_error', message: errMsg(err) }) }
    })

  // ── git pull forzado (sobreescribe cambios locales) ──
  fastify.post<{ Params: { id: string } }>(
    '/api/bots/:id/pull/force', { preHandler: can('files') }, async (request, reply) => {
      const id = parseInt(request.params.id)
      if (isNaN(id)) return reply.status(400).send({ error: 'invalid_id' })
      try { fastify.bots.forcePullRepo(id); return { success: true, message: 'git pull forzado ejecutado' } }
      catch (err) { return reply.status(500).send({ error: 'pull_force_error', message: errMsg(err) }) }
    })

  // ── Install dependencies ─────────────────────────────
  fastify.post<{ Params: { id: string } }>(
    '/api/bots/:id/install', { preHandler: can('files') }, async (request, reply) => {
      const id = parseInt(request.params.id)
      if (isNaN(id)) return reply.status(400).send({ error: 'invalid_id' })
      try { fastify.bots.installDependencies(id); return { success: true } }
      catch (err) { return reply.status(500).send({ error: 'install_error', message: errMsg(err) }) }
    })

  // ── Rebuild (npm run build) ──────────────────────────
  fastify.post<{ Params: { id: string } }>(
    '/api/bots/:id/rebuild', { preHandler: can('files') }, async (request, reply) => {
      const id = parseInt(request.params.id)
      if (isNaN(id)) return reply.status(400).send({ error: 'invalid_id' })
      try { fastify.bots.rebuild(id); return { success: true } }
      catch (err) { return reply.status(500).send({ error: 'rebuild_error', message: errMsg(err) }) }
    })

  // ── Restart and install ──────────────────────────────
  fastify.post<{ Params: { id: string } }>(
    '/api/bots/:id/restart-install', { preHandler: can('files') }, async (request, reply) => {
      const id = parseInt(request.params.id)
      if (isNaN(id)) return reply.status(400).send({ error: 'invalid_id' })
      try { fastify.bots.restartAndInstall(id); return { success: true } }
      catch (err) { return reply.status(500).send({ error: 'restart_install_error', message: errMsg(err) }) }
    })

  // ── Redeploy (pull + install + build + restart) ──────
  fastify.post<{ Params: { id: string } }>(
    '/api/bots/:id/redeploy', { preHandler: can('files') }, async (request, reply) => {
      const id = parseInt(request.params.id)
      if (isNaN(id)) return reply.status(400).send({ error: 'invalid_id' })
      try { fastify.bots.redeploy(id); return { success: true } }
      catch (err) { return reply.status(500).send({ error: 'redeploy_error', message: errMsg(err) }) }
    })

  // ── Leer contenido crudo del .env ────────────────────
  fastify.get<{ Params: { id: string } }>(
    '/api/bots/:id/env', { preHandler: can('manage') }, async (request, reply) => {
      const id = parseInt(request.params.id)
      if (isNaN(id)) return reply.status(400).send({ error: 'invalid_id' })
      try { return { content: fastify.bots.getEnvRaw(id) } }
      catch (err) { return reply.status(500).send({ error: 'env_error', message: errMsg(err) }) }
    })

  // ── Guardar .env (editor crudo) ──────────────────────
  fastify.put<{ Params: { id: string }; Body: { content: string } }>(
    '/api/bots/:id/env', { preHandler: can('manage') }, async (request, reply) => {
      const id = parseInt(request.params.id)
      if (isNaN(id)) return reply.status(400).send({ error: 'invalid_id' })
      try { fastify.bots.updateEnv(id, request.body.content || ''); return { success: true } }
      catch (err) { return reply.status(500).send({ error: 'env_error', message: errMsg(err) }) }
    })

  // ── Enviar comando a la consola ──────────────────────
  fastify.post<{ Params: { id: string }; Body: { command: string } }>(
    '/api/bots/:id/command', { preHandler: can('operate') }, async (request, reply) => {
      const id = parseInt(request.params.id)
      if (isNaN(id)) return reply.status(400).send({ error: 'invalid_id' })
      const { command } = request.body
      if (!command?.trim()) return reply.status(400).send({ error: 'missing_command' })
      try { fastify.bots.sendCommand(id, command.trim()); return { success: true } }
      catch (err) { return reply.status(500).send({ error: 'command_error', message: errMsg(err) }) }
    })

  // ── Limpiar consola ───────────────────────────────────
  fastify.post<{ Params: { id: string } }>(
    '/api/bots/:id/console/clear', { preHandler: can('operate') }, async (request, reply) => {
      const id = parseInt(request.params.id)
      if (isNaN(id)) return reply.status(400).send({ error: 'invalid_id' })
      try { fastify.bots.clearConsole(id); return { success: true } }
      catch (err) { return reply.status(500).send({ error: 'clear_error', message: errMsg(err) }) }
    })

  // ── Historial de consola ─────────────────────────────
  fastify.get<{ Params: { id: string } }>(
    '/api/bots/:id/console', { preHandler: can('view') }, async (request, reply) => {
      const id = parseInt(request.params.id)
      if (isNaN(id)) return reply.status(400).send({ error: 'invalid_id' })
      try { return { lines: fastify.bots.getConsole(id) } }
      catch { return { lines: [] } }
    })

  // ── WebSocket de consola en vivo ─────────────────────
  fastify.get<{ Params: { id: string }; Querystring: { ticket?: string } }>(
    '/api/bots/:id/console/ws', { websocket: true }, (socket, request) => {
      const ws = socket
      const token = (request.query as { ticket?: string }).ticket
      const id = parseInt(request.params.id)

      void (async () => {
        const user = await fastify.userFromToken(token)
        const access = user && !isNaN(id) ? await fastify.perms.access(user, 'bot', id) : null
        if (!access) { ws.send(JSON.stringify({ type: 'error', message: 'No autorizado' })); ws.close(); return }
        if (ws.readyState !== ws.OPEN) return; // cerró mientras se validaba
        attach(atLeast(access, 'operate'))
      })()

      function attach(canCommand: boolean) {
        const rt = fastify.bots.getRuntime(id)
        if (!rt) { ws.close(); return }

        if (rt.consoleLog.length > 0) ws.send(JSON.stringify({ type: 'history', lines: rt.consoleLog }))
        ws.send(JSON.stringify({ type: 'status', status: rt.status }))

        const onConsole = (line: unknown) => {
          if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ type: 'console', line }))
        }
        const onStatus = (status: string) => {
          if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ type: 'status', status }))
        }

        rt.on('console', onConsole)
        rt.on('status', onStatus)

        ws.on('message', (raw: Buffer) => {
          try {
            const msg = JSON.parse(raw.toString())
            if (msg.type === 'command' && canCommand && msg.command?.trim()) fastify.bots.sendCommand(id, msg.command.trim())
            if (msg.type === 'ping') ws.send(JSON.stringify({ type: 'pong' }))
          } catch {}
        })

        const cleanup = () => { rt.off('console', onConsole); rt.off('status', onStatus) }
        ws.on('close', cleanup)
        ws.on('error', cleanup)
      }
    })

  // ── File manager ─────────────────────────────────────
  fastify.get<{ Params: { id: string }; Querystring: { dir?: string } }>(
    '/api/bots/:id/files', { preHandler: can('files') }, async (request, reply) => {
      const id = parseInt(request.params.id)
      if (isNaN(id)) return reply.status(400).send({ error: 'invalid_id' })
      try { return fastify.bots.listFiles(id, request.query.dir || '') }
      catch (err) { return reply.status(400).send({ error: 'list_error', message: errMsg(err) }) }
    })

  fastify.get<{ Params: { id: string }; Querystring: { path: string } }>(
    '/api/bots/:id/file', { preHandler: can('files') }, async (request, reply) => {
      const id = parseInt(request.params.id)
      if (isNaN(id)) return reply.status(400).send({ error: 'invalid_id' })
      try { return fastify.bots.readFile(id, request.query.path) }
      catch (err) { return reply.status(400).send({ error: 'read_error', message: errMsg(err) }) }
    })

  fastify.put<{ Params: { id: string }; Body: { path: string; content: string } }>(
    '/api/bots/:id/file', { preHandler: can('files') }, async (request, reply) => {
      const id = parseInt(request.params.id)
      if (isNaN(id)) return reply.status(400).send({ error: 'invalid_id' })
      try { fastify.bots.writeFile(id, request.body.path, request.body.content); return { success: true } }
      catch (err) { return reply.status(400).send({ error: 'write_error', message: errMsg(err) }) }
    })

  fastify.delete<{ Params: { id: string }; Querystring: { path: string } }>(
    '/api/bots/:id/file', { preHandler: can('files') }, async (request, reply) => {
      const id = parseInt(request.params.id)
      if (isNaN(id)) return reply.status(400).send({ error: 'invalid_id' })
      try { fastify.bots.deletePath(id, request.query.path); return { success: true } }
      catch (err) { return reply.status(400).send({ error: 'delete_error', message: errMsg(err) }) }
    })

  fastify.post<{ Params: { id: string } }>(
    '/api/bots/:id/upload', { preHandler: can('files') }, async (request, reply) => {
      const id = parseInt(request.params.id)
      if (isNaN(id)) return reply.status(400).send({ error: 'invalid_id' })
      if (!fastify.bots.getMeta(id)) return reply.status(404).send({ error: 'not_found', message: 'Bot no encontrado' })
      const data = await request.file()
      if (!data) return reply.status(400).send({ error: 'missing_file' })
      const rel = ((data.fields as Record<string, { value?: unknown } | undefined>)?.path?.value as string) || data.filename
      try {
        const chunks: Buffer[] = []
        for await (const c of data.file) chunks.push(c as Buffer)
        const saved = fastify.bots.uploadFile(id, rel, Buffer.concat(chunks))
        return { success: true, path: saved }
      } catch (err) { return reply.status(400).send({ error: 'upload_error', message: errMsg(err) }) }
    })
}
