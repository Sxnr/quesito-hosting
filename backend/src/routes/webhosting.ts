// =========================================================
// WEB HOSTING ROUTES — API REST del módulo de Web Hosting
// =========================================================

import type { FastifyInstance } from 'fastify'
import { pipeline } from 'stream/promises'
import fs from 'fs'
import { MC_CONFIG } from '../config/minecraft'
import { cloudflareService } from '../services/cloudflare'
import { errMsg } from '../utils/errors'
import { listWebTemplates, publicSite } from '../services/webhosting'

export default async function webhostingRoutes(fastify: FastifyInstance) {
  // ── Listar ──────────────────────────────────────────────
  fastify.get('/api/web', { preHandler: [fastify.requireAdmin] }, async () => {
    const sites = await fastify.web.listSites()
    // Vencimiento del certificado de los sitios con HTTPS
    return {
      sites: sites.map(s => ({ ...s, ssl_expires: s.ssl ? fastify.web.sslExpiry(s.name) : null })),
      // Para el formulario: subdominios automáticos de este dominio
      domain: MC_CONFIG.domain,
      subdomains: cloudflareService.isConfigured(),
    }
  })

  // ── Crear (solo admin) ──────────────────────────────────
  // ── Plantillas de sitio ─────────────────────────────────
  fastify.get('/api/web/templates', { preHandler: [fastify.requireAdmin] }, async () => {
    return { templates: listWebTemplates() }
  })

  fastify.post<{ Body: { name?: string; subdomain?: string; phpEnabled?: boolean; phpVersion?: string; ssl?: boolean; template?: string; repo?: string; repoToken?: string } }>(
    '/api/web', { preHandler: [fastify.requireAdmin] }, async (request, reply) => {
      const user = request.user as { role: string }
      if (user.role !== 'admin') return reply.status(403).send({ error: 'forbidden' })
      const { phpEnabled, phpVersion, ssl, subdomain, template, repo, repoToken } = request.body
      const name = request.body.name ?? ''
      if (!name && !subdomain) return reply.status(400).send({ error: 'missing_name', message: 'Escribe un dominio o un subdominio' })
      // Solo un dominio válido: el nombre se escribe en la config de Nginx
      if (!subdomain && (!/^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/i.test(name) || name.includes('..'))) {
        return reply.status(400).send({ error: 'invalid_name', message: 'Usa un dominio válido, por ejemplo misitio.com' })
      }
      try {
        const site = await fastify.web.createSite({
          name, subdomain, phpEnabled: phpEnabled ?? false,
          phpVersion, ssl, createdBy: (request.user as { id: number }).id,
          template: template || undefined, repo: repo?.trim() || undefined, repoToken: repoToken?.trim() || undefined,
        })
        return { success: true, site: publicSite(site) }
      } catch (err) {
        const e = err as Error & { statusCode?: number }
        return reply.status(e.statusCode || 500).send({ error: 'create_error', message: e.message })
      }
    })

  // ── Detalle ─────────────────────────────────────────────
  fastify.get<{ Params: { id: string } }>('/api/web/:id', { preHandler: [fastify.requireAdmin] }, async (request, reply) => {
    const id = parseInt(request.params.id)
    if (isNaN(id)) return reply.status(400).send({ error: 'invalid_id' })
    const site = await fastify.web.getSite(id)
    if (!site) return reply.status(404).send({ error: 'not_found' })
    return publicSite(site)
  })

  // ── Eliminar (solo admin) ───────────────────────────────
  fastify.delete<{ Params: { id: string } }>('/api/web/:id', { preHandler: [fastify.requireAdmin] }, async (request, reply) => {
    const user = request.user as { role: string }
    if (user.role !== 'admin') return reply.status(403).send({ error: 'forbidden' })
    const id = parseInt(request.params.id)
    if (isNaN(id)) return reply.status(400).send({ error: 'invalid_id' })
    try { await fastify.web.deleteSite(id); return { success: true } }
    catch (err) { return reply.status(500).send({ error: 'delete_error', message: errMsg(err) }) }
  })

  // ── Start / Stop ────────────────────────────────────────
  for (const [verb, method] of [['start', 'startSite'], ['stop', 'stopSite']] as const) {
    fastify.post<{ Params: { id: string } }>(
      `/api/web/:id/${verb}`, { preHandler: [fastify.requireAdmin] }, async (request, reply) => {
        const id = parseInt(request.params.id)
        if (isNaN(id)) return reply.status(400).send({ error: 'invalid_id' })
        try { await fastify.web[method](id); return { success: true } }
        catch (err) { return reply.status(500).send({ error: `${verb}_error`, message: errMsg(err) }) }
      })
  }

  // ── HTTPS (Let's Encrypt) ───────────────────────────────
  // ── Actualizar desde Git ────────────────────────────────
  fastify.post<{ Params: { id: string } }>('/api/web/:id/git-pull', { preHandler: [fastify.requireAdmin] }, async (request, reply) => {
    const id = parseInt(request.params.id)
    if (isNaN(id)) return reply.status(400).send({ error: 'invalid_id' })
    try { return { success: true, output: await fastify.web.gitPull(id) } }
    catch (err) {
      const e = err as Error & { statusCode?: number }
      return reply.status(e.statusCode || 500).send({ error: 'git_error', message: e.message })
    }
  })

  fastify.post<{ Params: { id: string } }>('/api/web/:id/ssl', { preHandler: [fastify.requireAdmin] }, async (request, reply) => {
    const id = parseInt(request.params.id)
    if (isNaN(id)) return reply.status(400).send({ error: 'invalid_id' })
    try { return { success: true, ...(await fastify.web.enableSsl(id)) } }
    catch (err) { return reply.status(400).send({ error: 'ssl_error', message: (err as Error).message }) }
  })

  fastify.delete<{ Params: { id: string } }>('/api/web/:id/ssl', { preHandler: [fastify.requireAdmin] }, async (request, reply) => {
    const id = parseInt(request.params.id)
    if (isNaN(id)) return reply.status(400).send({ error: 'invalid_id' })
    try { await fastify.web.disableSsl(id); return { success: true } }
    catch (err) { return reply.status(400).send({ error: 'ssl_error', message: (err as Error).message }) }
  })

  // ── File manager ────────────────────────────────────────
  fastify.get<{ Params: { id: string }; Querystring: { dir?: string } }>(
    '/api/web/:id/files', { preHandler: [fastify.requireAdmin] }, async (request, reply) => {
      const id = parseInt(request.params.id)
      if (isNaN(id)) return reply.status(400).send({ error: 'invalid_id' })
      try { return { path: request.query.dir || '/', files: fastify.web.listFiles(id, request.query.dir || '') } }
      catch (err) { return reply.status(400).send({ error: 'list_error', message: errMsg(err) }) }
    })

  fastify.get<{ Params: { id: string }; Querystring: { path: string } }>(
    '/api/web/:id/file', { preHandler: [fastify.requireAdmin] }, async (request, reply) => {
      const id = parseInt(request.params.id)
      if (isNaN(id)) return reply.status(400).send({ error: 'invalid_id' })
      try { return { path: request.query.path, content: fastify.web.readFile(id, request.query.path) } }
      catch (err) { return reply.status(400).send({ error: 'read_error', message: errMsg(err) }) }
    })

  fastify.put<{ Params: { id: string }; Body: { path: string; content: string } }>(
    '/api/web/:id/file', { preHandler: [fastify.requireAdmin] }, async (request, reply) => {
      const user = request.user as { role: string }
      if (user.role !== 'admin') return reply.status(403).send({ error: 'forbidden' })
      const id = parseInt(request.params.id)
      if (isNaN(id)) return reply.status(400).send({ error: 'invalid_id' })
      try { fastify.web.writeFile(id, request.body.path, request.body.content); return { success: true } }
      catch (err) { return reply.status(400).send({ error: 'write_error', message: errMsg(err) }) }
    })

  fastify.delete<{ Params: { id: string }; Querystring: { path: string } }>(
    '/api/web/:id/file', { preHandler: [fastify.requireAdmin] }, async (request, reply) => {
      const user = request.user as { role: string }
      if (user.role !== 'admin') return reply.status(403).send({ error: 'forbidden' })
      const id = parseInt(request.params.id)
      if (isNaN(id)) return reply.status(400).send({ error: 'invalid_id' })
      try { fastify.web.deletePath(id, request.query.path); return { success: true } }
      catch (err) { return reply.status(400).send({ error: 'delete_error', message: errMsg(err) }) }
    })

  fastify.post<{ Params: { id: string } }>(
    '/api/web/:id/upload', { preHandler: [fastify.requireAdmin] }, async (request, reply) => {
      const user = request.user as { role: string }
      if (user.role !== 'admin') return reply.status(403).send({ error: 'forbidden' })
      const id = parseInt(request.params.id)
      if (isNaN(id)) return reply.status(400).send({ error: 'invalid_id' })
      const data = await request.file()
      if (!data) return reply.status(400).send({ error: 'missing_file' })
      const rel = ((data.fields as Record<string, { value?: unknown } | undefined>)?.path?.value as string) || data.filename
      try {
        const chunks: Buffer[] = []
        for await (const c of data.file) chunks.push(c as Buffer)
        fastify.web.uploadFile(id, rel, Buffer.concat(chunks))
        return { success: true, path: rel }
      } catch (err) { return reply.status(400).send({ error: 'upload_error', message: errMsg(err) }) }
    })
}
