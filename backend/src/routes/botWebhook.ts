// =========================================================
// AUTO-DEPLOY DE BOTS — Webhook de GitHub
// ---------------------------------------------------------
// En GitHub: Settings → Webhooks → Add webhook
//   Payload URL:  https://<panel>/api/hooks/github/bots/<id>
//   Content type: application/json
//   Secret:       el que muestra el panel al activarlo
// Cada push a la rama elegida hace: git pull → npm install → build →
// reinicio (si el bot estaba prendido). La firma X-Hub-Signature-256 se
// verifica con el secreto; sin firma válida no se hace nada.
// =========================================================

import crypto from 'crypto'
import type { FastifyInstance } from 'fastify'
import { encrypt, decrypt } from '../utils/secretBox'

export const hookPath = (id: number) => `/api/hooks/github/bots/${id}`

export function validSignature(secret: string, raw: Buffer, header: string | undefined): boolean {
  if (!header || !header.startsWith('sha256=')) return false
  const expected = Buffer.from('sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex'))
  const got = Buffer.from(header)
  return got.length === expected.length && crypto.timingSafeEqual(got, expected)
}

export default async function botWebhookRoutes(fastify: FastifyInstance) {
  const can = (level: 'files') => [fastify.requireServer('bot', level)]

  // ── Estado del auto-deploy ──────────────────────────────
  fastify.get<{ Params: { id: string } }>('/api/bots/:id/webhook', { preHandler: can('files') }, async (request, reply) => {
    const id = parseInt(request.params.id)
    const meta = fastify.bots.getMeta(id)
    if (!meta) return reply.status(404).send({ error: 'not_found' })
    const head = meta.source === 'git' ? fastify.bots.gitHead(id) : { branch: null, commit: null }
    return {
      enabled: !!meta.webhook,
      path: hookPath(id),
      branch: meta.webhook?.branch ?? null,
      currentBranch: head.branch,
      commit: head.commit,
      last: meta.webhook?.last ?? null,
      git: meta.source === 'git',
    }
  })

  // ── Activar / generar un secreto nuevo ──────────────────
  // El secreto se muestra UNA vez (después solo se guarda cifrado)
  fastify.post<{ Params: { id: string }; Body: { branch?: string | null } }>(
    '/api/bots/:id/webhook', { preHandler: can('files') }, async (request, reply) => {
      const id = parseInt(request.params.id)
      const meta = fastify.bots.getMeta(id)
      if (!meta) return reply.status(404).send({ error: 'not_found' })
      if (meta.source !== 'git') return reply.status(400).send({ error: 'not_git', message: 'Solo para bots creados desde un repositorio git' })
      const branch = request.body?.branch?.trim() || null
      if (branch && !/^[\w./-]{1,100}$/.test(branch)) return reply.status(400).send({ error: 'invalid_branch', message: 'Nombre de rama no válido' })
      const secret = crypto.randomBytes(24).toString('hex')
      fastify.bots.setWebhook(id, { secret: encrypt(secret), branch, last: meta.webhook?.last })
      return { success: true, path: hookPath(id), secret, branch }
    })

  // ── Cambiar solo la rama ────────────────────────────────
  fastify.put<{ Params: { id: string }; Body: { branch?: string | null } }>(
    '/api/bots/:id/webhook', { preHandler: can('files') }, async (request, reply) => {
      const id = parseInt(request.params.id)
      const meta = fastify.bots.getMeta(id)
      if (!meta?.webhook) return reply.status(404).send({ error: 'not_enabled' })
      const branch = request.body?.branch?.trim() || null
      if (branch && !/^[\w./-]{1,100}$/.test(branch)) return reply.status(400).send({ error: 'invalid_branch', message: 'Nombre de rama no válido' })
      fastify.bots.setWebhook(id, { ...meta.webhook, branch })
      return { success: true }
    })

  // ── Desactivar ──────────────────────────────────────────
  fastify.delete<{ Params: { id: string } }>('/api/bots/:id/webhook', { preHandler: can('files') }, async (request, reply) => {
    const id = parseInt(request.params.id)
    if (!fastify.bots.getMeta(id)) return reply.status(404).send({ error: 'not_found' })
    fastify.bots.setWebhook(id, null)
    return { success: true }
  })

  // ── Lo que llama GitHub (público, protegido por la firma) ──
  // Se registra en su propio contexto para leer el cuerpo crudo: la
  // firma se calcula sobre los bytes exactos que mandó GitHub.
  await fastify.register(async (hooks) => {
    hooks.removeAllContentTypeParsers()
    hooks.addContentTypeParser('*', { parseAs: 'buffer', bodyLimit: 5 * 1024 * 1024 }, (_req, body, done) => done(null, body))

    hooks.post<{ Params: { id: string } }>('/api/hooks/github/bots/:id', {
      config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
    }, async (request, reply) => {
      const id = parseInt(request.params.id)
      const meta = Number.isNaN(id) ? undefined : fastify.bots.getMeta(id)
      // Misma respuesta si el bot no existe o no tiene webhook: no se revela nada
      if (!meta?.webhook) return reply.status(404).send({ error: 'not_found' })
      const raw = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0)
      const secret = decrypt(meta.webhook.secret)
      if (!validSignature(secret, raw, request.headers['x-hub-signature-256'] as string | undefined)) {
        return reply.status(401).send({ error: 'bad_signature' })
      }

      const event = String(request.headers['x-github-event'] || '')
      if (event === 'ping') return { ok: true, message: 'pong' }
      if (event !== 'push') return { ok: true, ignored: `evento ${event}` }

      let payload: { ref?: string; after?: string; deleted?: boolean; head_commit?: { message?: string } }
      try { payload = JSON.parse(raw.toString('utf8')) } catch { return reply.status(400).send({ error: 'bad_json' }) }
      if (payload.deleted) return { ok: true, ignored: 'rama borrada' }

      const want = meta.webhook.branch || fastify.bots.gitHead(id).branch
      const ref = payload.ref || ''
      if (want && ref !== `refs/heads/${want}`) return { ok: true, ignored: `push a ${ref.replace('refs/heads/', '')}, se sigue ${want}` }

      const commit = (payload.after || '').slice(0, 7)
      const summary = (payload.head_commit?.message || '').split('\n')[0].slice(0, 120)
      const startAfter = fastify.bots.isRunning(id)
      // Se responde al tiro (GitHub corta a los 10 s) y el deploy sigue solo
      void fastify.bots.runRedeploy(id, { startAfter }).then((ok) => {
        const m = fastify.bots.getMeta(id)
        if (!m?.webhook) return
        fastify.bots.setWebhook(id, {
          ...m.webhook,
          last: { at: new Date().toISOString(), ok, commit, message: ok ? (summary || 'Actualizado') : 'Falló: revisa la consola del bot' },
        })
      }).catch(() => { /* el error ya quedó en la consola del bot */ })
      return reply.status(202).send({ ok: true, deploying: commit || true })
    })
  })
}
