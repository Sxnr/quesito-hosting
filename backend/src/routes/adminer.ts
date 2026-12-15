// =========================================================
// ADMINER — Acceso a las bases de datos desde el navegador
// ---------------------------------------------------------
// 1. El admin pide abrir una base: se crea una sesión corta y se manda
//    como cookie HttpOnly limitada a /adminer.
// 2. Nginx, antes de servir /adminer/, pregunta a /api/adminer/auth.
//    Si la cookie vale, respondemos con los datos de conexión en una
//    cabecera interna que Nginx le pasa a PHP (no llega al navegador).
// Ver deploy/adminer/.
// =========================================================

import crypto from 'crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'

const COOKIE = 'qh_adminer'
const TTL_MS = 2 * 60 * 60 * 1000   // 2 h desde el último uso
const MAX_SESSIONS = 50

interface Session { dbId: number; userId: number; expires: number }
const sessions = new Map<string, Session>()

function readCookie(req: FastifyRequest, name: string): string | null {
  const raw = req.headers.cookie
  if (!raw) return null
  for (const part of raw.split(';')) {
    const i = part.indexOf('=')
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim())
  }
  return null
}

function sweep(): void {
  const now = Date.now()
  for (const [k, s] of sessions) if (s.expires < now) sessions.delete(k)
  // Si alguien abre muchas, se descartan las más viejas
  while (sessions.size > MAX_SESSIONS) sessions.delete(sessions.keys().next().value as string)
}

// Solo para tests
export const _adminerSessions = sessions

export default async function adminerRoutes(fastify: FastifyInstance) {
  // ── Abrir una base en Adminer (solo admin) ──────────────
  fastify.post<{ Params: { id: string } }>('/api/databases/:id/adminer', { preHandler: [fastify.requireAdmin] }, async (request, reply) => {
    const id = parseInt(request.params.id)
    if (isNaN(id)) return reply.status(400).send({ error: 'invalid_id' })
    const row = await fastify.databases.getRow(id)
    if (!row) return reply.status(404).send({ error: 'not_found' })
    let status = 'offline'
    try { status = fastify.databases.getInstance(id).status } catch { /* sin instancia */ }
    if (status !== 'online') return reply.status(409).send({ error: 'offline', message: 'Inicia la base de datos antes de abrir Adminer' })

    sweep()
    const token = crypto.randomBytes(32).toString('base64url')
    sessions.set(token, { dbId: id, userId: (request.user as { id: number }).id, expires: Date.now() + TTL_MS })
    const secure = String(request.headers.origin || request.headers.referer || '').startsWith('https://')
    reply.header('Set-Cookie',
      `${COOKIE}=${token}; Path=/adminer; HttpOnly; SameSite=Strict; Max-Age=${TTL_MS / 1000}${secure ? '; Secure' : ''}`)
    // Adminer inicia sesión solo (deploy/adminer/index.php)
    return { url: '/adminer/' }
  })

  // ── Consulta interna de Nginx (auth_request) ────────────
  // Sin autenticación de panel: la "llave" es la cookie de sesión.
  fastify.get('/api/adminer/auth', { config: { rateLimit: { max: 600, timeWindow: '1 minute' } } }, async (request, reply) => {
    // Solo Nginx (bloque interno) pone esta cabecera; la de los clientes se borra
    if (request.headers['x-quesito-auth-request'] !== '1') return reply.status(404).send()
    const token = readCookie(request, COOKIE)
    const s = token ? sessions.get(token) : undefined
    if (!token || !s || s.expires < Date.now()) {
      if (token) sessions.delete(token)
      return reply.status(401).send()
    }
    // El usuario tiene que seguir existiendo y ser admin
    const { rows } = await fastify.db.query('SELECT role FROM users WHERE id = $1', [s.userId])
    if (rows[0]?.role !== 'admin') { sessions.delete(token); return reply.status(401).send() }
    const row = await fastify.databases.getRow(s.dbId)
    if (!row) { sessions.delete(token); return reply.status(401).send() }
    s.expires = Date.now() + TTL_MS
    const info = {
      driver: row.engine === 'postgresql' ? 'pgsql' : 'server',
      server: `127.0.0.1:${row.port}`,
      user: row.db_user,
      pass: row.db_password,
      db: row.engine === 'postgresql' ? 'postgres' : '',
      label: row.name,
    }
    reply.header('X-Quesito-Db', Buffer.from(JSON.stringify(info)).toString('base64'))
    reply.header('Cache-Control', 'no-store')
    return reply.status(204).send()
  })

  // ── Cerrar la sesión de Adminer ─────────────────────────
  // (la cookie no viaja a /api, así que se cierran todas las de este usuario)
  fastify.post('/api/adminer/logout', { preHandler: [fastify.requireAdmin] }, async (request, reply) => {
    const userId = (request.user as { id: number }).id
    for (const [k, s] of sessions) if (s.userId === userId) sessions.delete(k)
    reply.header('Set-Cookie', `${COOKIE}=; Path=/adminer; HttpOnly; SameSite=Strict; Max-Age=0`)
    return { success: true }
  })
}
