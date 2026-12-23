// =========================================================
// AUTH ROUTE — Login y generación de JWT
// POST /api/auth/login   → Devuelve token JWT
// GET  /api/auth/me      → Verifica token y devuelve usuario
// =========================================================

import type { FastifyInstance, FastifyRequest } from 'fastify'
import bcrypt from 'bcrypt'
import { decrypt } from '../utils/secretBox'
import { verify as verifyTotp, hashRecovery } from '../utils/totp'

// Hash de relleno: si el usuario no existe igual se hace un bcrypt, para que
// el tiempo de respuesta no revele qué usuarios existen
const DUMMY_HASH = '$2b$12$BKf00JWdaMyvyC3X1vu/duQPE.JymSs90RP6pLSKoHUrjOVxwgB1u'

type UserRow = { id: number; username: string; role: string; password_hash: string; totp_enabled: boolean }

export default async function authRoutes(fastify: FastifyInstance) {

  // ── POST /api/auth/login ────────────────────────────────
  fastify.post<{
    Body: { username: string; password: string }
  }>('/api/auth/login', {
    // Máx. 10 intentos por minuto por IP (fuerza bruta)
    config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
  }, async (request, reply) => {

    const { username, password } = request.body

    // Validación básica de que llegaron los campos
    if (!username || !password) {
      return reply.status(400).send({
        error: 'validation_error',
        message: 'Usuario y contraseña son requeridos',
      })
    }

    try {
      // Busca el usuario en la base de datos
      const result = await fastify.db.query(
        'SELECT * FROM users WHERE username = $1 LIMIT 1',
        [username]
      )

      const user = result.rows[0] as UserRow | undefined

      // Compara la contraseña con el hash almacenado (o con uno de relleno)
      const validPassword = await bcrypt.compare(password, user?.password_hash ?? DUMMY_HASH)

      // Mismo mensaje si el usuario no existe o la contraseña falla
      if (!user || !validPassword) {
        return reply.status(401).send({
          error: 'invalid_credentials',
          message: 'Usuario o contraseña incorrectos',
        })
      }

      // Con verificación en dos pasos: todavía no hay sesión, solo un
      // "desafío" de 5 minutos que se canjea con el código del celular
      if (user.totp_enabled) {
        const challenge = fastify.jwt.sign({ c2fa: user.id }, { expiresIn: '5m' })
        return { need2fa: true, challenge }
      }

      return await session(user, request)

    } catch (err) {
      fastify.log.error(err)
      return reply.status(500).send({
        error: 'server_error',
        message: 'Error interno del servidor',
      })
    }
  })

  const clientIp = (r: FastifyRequest) =>
    ((r.headers['cf-connecting-ip'] as string | undefined) || (r.headers['x-real-ip'] as string | undefined) || r.ip || '').slice(0, 64) || null

  async function session(user: UserRow, request: FastifyRequest) {
    const sid = await fastify.sessions.create(user, clientIp(request), String(request.headers['user-agent'] ?? ''))
    const token = fastify.jwt.sign({ id: user.id, username: user.username, role: user.role, sid })
    await fastify.db.query('UPDATE users SET last_login = NOW() WHERE id = $1', [user.id])
    return { token, user: { id: user.id, username: user.username, role: user.role } }
  }

  // ── POST /api/auth/2fa — segundo paso del login ────────
  fastify.post<{ Body: { challenge?: string; code?: string } }>('/api/auth/2fa', {
    // 6 dígitos = 1 millón de combinaciones: pocos intentos por IP
    config: { rateLimit: { max: 6, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    const bad = () => reply.status(401).send({ error: 'invalid_code', message: 'Código incorrecto o vencido' })
    let userId: number
    try {
      const p = fastify.jwt.verify<{ c2fa?: number }>(String(request.body?.challenge ?? ''))
      if (typeof p.c2fa !== 'number') return bad()
      userId = p.c2fa
    } catch {
      return reply.status(401).send({ error: 'expired', message: 'El inicio de sesión venció: vuelve a escribir tu contraseña' })
    }
    const code = String(request.body?.code ?? '').trim()
    const { rows } = await fastify.db.query(
      'SELECT id, username, role, password_hash, totp_enabled, totp_secret, totp_last_step, totp_recovery FROM users WHERE id = $1', [userId])
    const u = rows[0] as (UserRow & { totp_secret: string | null; totp_last_step: string; totp_recovery: string[] | null }) | undefined
    if (!u || !u.totp_enabled || !u.totp_secret) return bad()

    if (/^\d{6}$/.test(code.replace(/\s/g, ''))) {
      const step = verifyTotp(decrypt(u.totp_secret), code, Number(u.totp_last_step))
      if (step === null) return bad()
      // Se guarda el paso: el mismo código no sirve dos veces
      const upd = await fastify.db.query(
        'UPDATE users SET totp_last_step = $1 WHERE id = $2 AND totp_last_step < $1', [step, u.id])
      if (!upd.rowCount) return bad()
      return session(u, request)
    }

    // Código de recuperación (un solo uso)
    const h = hashRecovery(code)
    const upd = await fastify.db.query(
      'UPDATE users SET totp_recovery = array_remove(totp_recovery, $1) WHERE id = $2 AND $1 = ANY(totp_recovery)', [h, u.id])
    if (!upd.rowCount) return bad()
    request.log.warn(`Usuario ${u.username} entró con un código de recuperación`)
    return session(u, request)
  })

  // ── GET /api/auth/me — verifica token activo ───────────
  fastify.get('/api/auth/me', {
    // Middleware que verifica el JWT automáticamente
    preHandler: [fastify.authenticate],
  }, async (request) => {
    // request.user viene del JWT decodificado
    return { user: request.user }
  })

  // ── Sesiones abiertas de mi cuenta ─────────────────────
  const sidOf = (request: FastifyRequest) => (request.user as { sid?: string }).sid

  fastify.get('/api/auth/sessions', { preHandler: [fastify.authenticate] }, async (request) => {
    const u = request.user as { id: number }
    return { sessions: await fastify.sessions.list(u.id, sidOf(request)) }
  })

  fastify.delete<{ Params: { sid: string } }>('/api/auth/sessions/:sid', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    const u = request.user as { id: number }
    const ok = await fastify.sessions.revoke(u.id, request.params.sid)
    if (!ok) return reply.status(404).send({ error: 'not_found', message: 'Esa sesión ya no está abierta' })
    return { success: true }
  })

  fastify.post('/api/auth/sessions/others', { preHandler: [fastify.authenticate] }, async (request) => {
    const u = request.user as { id: number }
    return { closed: await fastify.sessions.revokeAll(u.id, sidOf(request)) }
  })

  fastify.post('/api/auth/logout', { preHandler: [fastify.authenticate] }, async (request) => {
    const u = request.user as { id: number }
    const sid = sidOf(request)
    if (sid) await fastify.sessions.revoke(u.id, sid)
    return { success: true }
  })
}