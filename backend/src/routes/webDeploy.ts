// =========================================================
// SITIOS WEB: publicar desde GitHub y versión de PHP
// ---------------------------------------------------------
// En GitHub: Settings → Webhooks → Add webhook
//   Payload URL:  https://<panel>/api/hooks/github/web/<id>
//   Content type: application/json
//   Secret:       el que muestra el panel al activarlo
// Cada push a la rama elegida baja el código, corre el build (si hay)
// y publica. La firma X-Hub-Signature-256 se verifica con el secreto.
// =========================================================

import type { FastifyInstance, FastifyReply } from 'fastify'
import { decrypt } from '../utils/secretBox'
import { validSignature } from './botWebhook'
import { WebDeployService, webHookPath, BRANCH } from '../services/webDeploy'
import { publicSite } from '../services/webhosting'

declare module 'fastify' {
  interface FastifyInstance { webDeploy: WebDeployService }
}

function fail(reply: FastifyReply, err: unknown) {
  const e = err as Error & { statusCode?: number }
  return reply.status(e.statusCode || 500).send({ error: 'web_error', message: e.message })
}

export default async function webDeployRoutes(fastify: FastifyInstance) {
  const deploys = new WebDeployService(fastify.db, fastify.web)
  fastify.decorate('webDeploy', deploys)
  const admin = { preHandler: [fastify.requireAdmin] }
  const idOf = (p: { id: string }) => parseInt(p.id)

  // ── Versiones de PHP instaladas en el servidor ─────────
  fastify.get('/api/web/php-versions', admin, async () => ({ versions: fastify.web.phpVersions() }))

  // ── Activar / cambiar / apagar PHP de un sitio ──────────
  fastify.put<{ Params: { id: string }; Body: { enabled?: boolean; version?: string | null } }>(
    '/api/web/:id/php', admin, async (request, reply) => {
      try {
        const site = await fastify.web.setPhp(idOf(request.params), !!request.body?.enabled, request.body?.version ?? null)
        return { success: true, site: publicSite(site) }
      } catch (err) { return fail(reply, err) }
    })

  // ── Estado de la publicación ────────────────────────────
  fastify.get<{ Params: { id: string } }>('/api/web/:id/deploy', admin, async (request, reply) => {
    const st = await deploys.status(idOf(request.params))
    if (!st) return reply.status(404).send({ error: 'not_found' })
    return st
  })

  fastify.get<{ Params: { id: string; did: string } }>('/api/web/:id/deploys/:did', admin, async (request, reply) => {
    const out = await deploys.output(idOf(request.params), parseInt(request.params.did))
    if (out === null) return reply.status(404).send({ error: 'not_found' })
    return { output: out }
  })

  // ── Rama, comando de build y carpeta publicada ──────────
  fastify.put<{ Params: { id: string }; Body: { branch?: string | null; buildCommand?: string | null; publishDir?: string | null; token?: string | null; buildEnv?: string | null } }>(
    '/api/web/:id/deploy', admin, async (request, reply) => {
      try {
        const b = request.body ?? {}
        await deploys.configure(idOf(request.params), { branch: b.branch, buildCommand: b.buildCommand, publishDir: b.publishDir, token: b.token, buildEnv: b.buildEnv })
        return { success: true }
      } catch (err) { return fail(reply, err) }
    })

  // ── Publicar ahora ──────────────────────────────────────
  fastify.post<{ Params: { id: string } }>('/api/web/:id/deploy', admin, async (request, reply) => {
    const id = idOf(request.params)
    const site = await fastify.web.getSite(id)
    if (!site) return reply.status(404).send({ error: 'not_found' })
    if (!deploys.isGit(site)) return reply.status(400).send({ error: 'not_git', message: 'Este sitio no viene de un repositorio Git' })
    const by = (request.user as { username?: string }).username ?? null
    return { success: true, state: deploys.deploy(id, { trigger: 'manual', by }) }
  })

  // ── Webhook de GitHub: activar (muestra el secreto una vez) / quitar ──
  fastify.post<{ Params: { id: string } }>('/api/web/:id/deploy/webhook', admin, async (request, reply) => {
    const id = idOf(request.params)
    const site = await fastify.web.getSite(id)
    if (!site) return reply.status(404).send({ error: 'not_found' })
    if (!deploys.isGit(site)) return reply.status(400).send({ error: 'not_git', message: 'Este sitio no viene de un repositorio Git' })
    const secret = await deploys.enableWebhook(id)
    return { success: true, path: webHookPath(id), secret }
  })

  fastify.delete<{ Params: { id: string } }>('/api/web/:id/deploy/webhook', admin, async (request) => {
    await deploys.disableWebhook(idOf(request.params))
    return { success: true }
  })

  // ── Lo que llama GitHub (público, protegido por la firma) ──
  await fastify.register(async (hooks) => {
    hooks.removeAllContentTypeParsers()
    hooks.addContentTypeParser('*', { parseAs: 'buffer', bodyLimit: 5 * 1024 * 1024 }, (_req, body, done) => done(null, body))

    hooks.post<{ Params: { id: string } }>('/api/hooks/github/web/:id', {
      config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
    }, async (request, reply) => {
      const id = parseInt(request.params.id)
      const site = Number.isNaN(id) ? null : await fastify.web.getSite(id)
      // Misma respuesta si el sitio no existe o no tiene webhook
      if (!site?.deploy_secret_enc) return reply.status(404).send({ error: 'not_found' })
      const raw = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0)
      if (!validSignature(decrypt(site.deploy_secret_enc), raw, request.headers['x-hub-signature-256'] as string | undefined)) {
        return reply.status(401).send({ error: 'bad_signature' })
      }
      const event = String(request.headers['x-github-event'] || '')
      if (event === 'ping') return { ok: true, message: 'pong' }
      if (event !== 'push') return { ok: true, ignored: `evento ${event}` }

      let payload: { ref?: string; after?: string; deleted?: boolean; head_commit?: { message?: string }; pusher?: { name?: string } }
      try { payload = JSON.parse(raw.toString('utf8')) } catch { return reply.status(400).send({ error: 'bad_json' }) }
      if (payload.deleted) return { ok: true, ignored: 'rama borrada' }

      const want = site.deploy_branch || deploys.head(site).branch
      const ref = payload.ref || ''
      if (want && ref !== `refs/heads/${want}`) return { ok: true, ignored: `push a ${ref.replace('refs/heads/', '')}, se sigue ${want}` }
      if (!want || !BRANCH.test(want)) return { ok: true, ignored: 'sin rama elegida' }

      const state = deploys.deploy(id, {
        trigger: 'push',
        by: payload.pusher?.name?.slice(0, 60) ?? null,
        commit: (payload.after || '').slice(0, 7) || null,
        message: (payload.head_commit?.message || '').split('\n')[0].slice(0, 160) || null,
      })
      return reply.status(202).send({ ok: true, state })
    })
  })
}
