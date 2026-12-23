// =========================================================
// SETTINGS ROUTE — Configuración del sistema
// GET    /api/settings/me          → Perfil del usuario actual
// PUT    /api/settings/password    → Cambiar contraseña
// GET    /api/settings/users       → Listar usuarios (solo admin)
// POST   /api/settings/users       → Crear usuario  (solo admin)
// DELETE /api/settings/users/:id   → Eliminar usuario (solo admin)
// =========================================================

import { SecurityService } from '../services/security'
import type { FastifyInstance } from 'fastify'
import bcrypt from 'bcrypt'
import QRCode from 'qrcode'
import { encrypt, decrypt } from '../utils/secretBox'
import { newSecret, otpauthUri, verify as verifyTotp, recoveryCodes, hashRecovery } from '../utils/totp'
import { GAMES, LEVELS, type Game, type Level, type PermissionRow } from '../services/permissions'
// ← Sin import de db

export default async function settingsRoutes(fastify: FastifyInstance) {
  const security = new SecurityService()


  fastify.get('/api/settings/me', {
    preHandler: [fastify.authenticate],
  }, async (request, reply) => {
    const user = request.user as { id: number; username: string; role: string }
    const row = await fastify.db.query(
      'SELECT id, username, role, created_at, totp_enabled FROM users WHERE id = $1',
      [user.id]
    )
    if (!row.rows[0]) return reply.status(404).send({ error: 'not_found' })
    return row.rows[0]
  })

  fastify.put<{
    Body: { currentPassword: string; newPassword: string }
  }>('/api/settings/password', {
    preHandler: [fastify.authenticate],
  }, async (request, reply) => {
    const { currentPassword, newPassword } = request.body
    const user = request.user as { id: number }

    if (!currentPassword || !newPassword)
      return reply.status(400).send({ error: 'missing_fields' })

    if (newPassword.length < 8)
      return reply.status(400).send({
        error: 'weak_password',
        message: 'La contraseña debe tener al menos 8 caracteres',
      })

    const row = await fastify.db.query(
      'SELECT password_hash FROM users WHERE id = $1',
      [user.id]
    )
    const valid = await bcrypt.compare(currentPassword, row.rows[0]?.password_hash || '')
    if (!valid)
      return reply.status(401).send({
        error: 'wrong_password',
        message: 'La contraseña actual es incorrecta',
      })

    const hash = await bcrypt.hash(newPassword, 12)
    await fastify.db.query(
      'UPDATE users SET password_hash = $1 WHERE id = $2',
      [hash, user.id]
    )
    // Las demás sesiones quedan cerradas: si alguien sabía la contraseña vieja, queda afuera
    await fastify.sessions.revokeAll(user.id, (request.user as { sid?: string }).sid)

    return { success: true, message: 'Contraseña actualizada correctamente' }
  })

  fastify.get('/api/settings/users', {
    preHandler: [fastify.authenticate],
  }, async (request, reply) => {
    const user = request.user as { role: string }
    if (user.role !== 'admin')
      return reply.status(403).send({ error: 'forbidden', message: 'Solo admins' })

    const rows = await fastify.db.query(
      `SELECT u.id, u.username, u.role, u.created_at, u.last_login, u.totp_enabled,
              (SELECT COUNT(*)::int FROM server_permissions p WHERE p.user_id = u.id) AS permission_count,
              (SELECT MAX(s.last_seen) FROM sessions s WHERE s.user_id = u.id) AS last_seen,
              (SELECT COUNT(*)::int FROM sessions s WHERE s.user_id = u.id AND s.revoked_at IS NULL AND s.expires_at > NOW()) AS open_sessions
         FROM users u ORDER BY u.created_at ASC`
    )
    return { users: rows.rows }
  })

  fastify.post<{
    Body: { username: string; password: string; role: 'admin' | 'viewer' }
  }>('/api/settings/users', {
    preHandler: [fastify.authenticate],
  }, async (request, reply) => {
    const user = request.user as { role: string }
    if (user.role !== 'admin')
      return reply.status(403).send({ error: 'forbidden' })

    const { username, password, role } = request.body

    if (!username || !password)
      return reply.status(400).send({ error: 'missing_fields', message: 'Usuario y contraseña son requeridos' })

    if (password.length < 8)
      return reply.status(400).send({ error: 'weak_password', message: 'Contraseña mínima: 8 caracteres' })

    if (!['admin', 'viewer'].includes(role))
      return reply.status(400).send({ error: 'invalid_role' })

    const exists = await fastify.db.query(
      'SELECT id FROM users WHERE username = $1',
      [username]
    )
    if (exists.rows[0])
      return reply.status(409).send({ error: 'user_exists', message: `El usuario '${username}' ya existe` })

    const hash = await bcrypt.hash(password, 12)
    const result = await fastify.db.query(
      'INSERT INTO users (username, password_hash, role) VALUES ($1, $2, $3) RETURNING id, username, role, created_at',
      [username, hash, role]
    )

    return { success: true, user: result.rows[0] }
  })

  fastify.delete<{
    Params: { id: string }
  }>('/api/settings/users/:id', {
    preHandler: [fastify.authenticate],
  }, async (request, reply) => {
    const reqUser = request.user as { id: number; role: string }
    const targetId = parseInt(request.params.id)

    if (reqUser.role !== 'admin')
      return reply.status(403).send({ error: 'forbidden' })

    if (reqUser.id === targetId)
      return reply.status(400).send({ error: 'self_delete', message: 'No puedes eliminarte a ti mismo' })

    const result = await fastify.db.query(
      'DELETE FROM users WHERE id = $1 RETURNING id',
      [targetId]
    )

    if (!result.rows[0])
      return reply.status(404).send({ error: 'not_found' })

    fastify.perms.invalidate(targetId)
    return { success: true }
  })

  // ── Editar usuario: rol y/o contraseña (solo admin) ───────
  fastify.put<{
    Params: { id: string }
    Body: { role?: 'admin' | 'viewer'; password?: string; reset2fa?: boolean }
  }>('/api/settings/users/:id', {
    preHandler: [fastify.requireAdmin],
  }, async (request, reply) => {
    const reqUser = request.user as { id: number }
    const targetId = parseInt(request.params.id)
    const { role, password, reset2fa } = request.body ?? {}

    const { rows } = await fastify.db.query('SELECT id, role FROM users WHERE id = $1', [targetId])
    if (!rows[0]) return reply.status(404).send({ error: 'not_found' })

    if (role !== undefined) {
      if (!['admin', 'viewer'].includes(role))
        return reply.status(400).send({ error: 'invalid_role' })
      if (targetId === reqUser.id && role !== 'admin')
        return reply.status(400).send({ error: 'self_demote', message: 'No puedes quitarte el rol de admin a ti mismo' })
      if (rows[0].role === 'admin' && role !== 'admin') {
        const admins = await fastify.db.query("SELECT COUNT(*)::int AS n FROM users WHERE role = 'admin'")
        if (admins.rows[0].n <= 1)
          return reply.status(400).send({ error: 'last_admin', message: 'Tiene que quedar al menos un admin' })
      }
      await fastify.db.query('UPDATE users SET role = $1 WHERE id = $2', [role, targetId])
    }
    if (password !== undefined) {
      if (typeof password !== 'string' || password.length < 8)
        return reply.status(400).send({ error: 'weak_password', message: 'Contraseña mínima: 8 caracteres' })
      await fastify.db.query('UPDATE users SET password_hash = $1 WHERE id = $2', [await bcrypt.hash(password, 12), targetId])
      if (targetId !== reqUser.id) await fastify.sessions.revokeAll(targetId)
    }
    // Un admin puede quitarle el 2FA a otro usuario (p. ej. perdió el celular)
    if (reset2fa === true) {
      await fastify.db.query(
        'UPDATE users SET totp_enabled = FALSE, totp_secret = NULL, totp_recovery = NULL WHERE id = $1', [targetId])
    }
    fastify.perms.invalidate(targetId)
    return { success: true }
  })

  // ── Sesiones de un usuario (admin) ────────────────────
  fastify.get<{ Params: { id: string } }>('/api/settings/users/:id/sessions', {
    preHandler: [fastify.requireAdmin],
  }, async (request) => ({ sessions: await fastify.sessions.list(parseInt(request.params.id), (request.user as { sid?: string }).sid) }))

  fastify.post<{ Params: { id: string } }>('/api/settings/users/:id/logout-all', {
    preHandler: [fastify.requireAdmin],
  }, async (request) => {
    const targetId = parseInt(request.params.id)
    const me = request.user as { id: number; sid?: string }
    return { closed: await fastify.sessions.revokeAll(targetId, targetId === me.id ? me.sid : undefined) }
  })

  // ── Verificación en dos pasos (cada usuario la suya) ──────
  const passwordOk = async (userId: number, password: unknown) => {
    const { rows } = await fastify.db.query('SELECT password_hash FROM users WHERE id = $1', [userId])
    return typeof password === 'string' && !!rows[0] && bcrypt.compare(password, rows[0].password_hash)
  }

  fastify.get('/api/settings/2fa', { preHandler: [fastify.authenticate] }, async (request) => {
    const { id } = request.user as { id: number }
    const { rows } = await fastify.db.query(
      'SELECT totp_enabled, COALESCE(array_length(totp_recovery, 1), 0) AS left FROM users WHERE id = $1', [id])
    return { enabled: !!rows[0]?.totp_enabled, recoveryLeft: Number(rows[0]?.left ?? 0) }
  })

  // Paso 1: genera el secreto (todavía no queda activo) y el QR
  fastify.post<{ Body: { password?: string } }>('/api/settings/2fa/setup', {
    preHandler: [fastify.authenticate],
    config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    const { id, username } = request.user as { id: number; username: string }
    if (!(await passwordOk(id, request.body?.password)))
      return reply.status(401).send({ error: 'wrong_password', message: 'La contraseña es incorrecta' })
    const { rows } = await fastify.db.query('SELECT totp_enabled FROM users WHERE id = $1', [id])
    if (rows[0]?.totp_enabled) return reply.status(409).send({ error: 'already', message: 'Ya está activada' })
    const secret = newSecret()
    await fastify.db.query('UPDATE users SET totp_secret = $1, totp_last_step = 0 WHERE id = $2', [encrypt(secret), id])
    const uri = otpauthUri(secret, username)
    reply.header('Cache-Control', 'no-store')
    return { secret, uri, qr: await QRCode.toDataURL(uri, { margin: 1, width: 220 }) }
  })

  // Paso 2: confirma con un código y entrega los códigos de recuperación
  fastify.post<{ Body: { code?: string } }>('/api/settings/2fa/enable', {
    preHandler: [fastify.authenticate],
    config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    const { id } = request.user as { id: number }
    const { rows } = await fastify.db.query('SELECT totp_secret, totp_enabled FROM users WHERE id = $1', [id])
    if (!rows[0]?.totp_secret || rows[0].totp_enabled)
      return reply.status(400).send({ error: 'no_setup', message: 'Primero genera el código QR' })
    const step = verifyTotp(decrypt(rows[0].totp_secret), String(request.body?.code ?? ''))
    if (step === null) return reply.status(400).send({ error: 'invalid_code', message: 'El código no coincide. Revisa la hora del celular.' })
    const codes = recoveryCodes()
    await fastify.db.query(
      'UPDATE users SET totp_enabled = TRUE, totp_last_step = $1, totp_recovery = $2 WHERE id = $3',
      [step, codes.map(hashRecovery), id])
    reply.header('Cache-Control', 'no-store')
    return { success: true, recoveryCodes: codes }
  })

  fastify.post<{ Body: { password?: string } }>('/api/settings/2fa/disable', {
    preHandler: [fastify.authenticate],
    config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    const { id } = request.user as { id: number }
    if (!(await passwordOk(id, request.body?.password)))
      return reply.status(401).send({ error: 'wrong_password', message: 'La contraseña es incorrecta' })
    await fastify.db.query('UPDATE users SET totp_enabled = FALSE, totp_secret = NULL, totp_recovery = NULL WHERE id = $1', [id])
    return { success: true }
  })

  // ── Catálogo de servidores (para asignar permisos) ────────
  const catalog = async () => {
    const mc = await fastify.db.query('SELECT id, name FROM minecraft_instances ORDER BY name')
    const tr = await fastify.db.query('SELECT id, name FROM terraria_instances ORDER BY name')
    const tsq = await fastify.db.query('SELECT id, name FROM teamspeak_instances ORDER BY name')
    const bots = fastify.bots.listBots().map((b) => ({ id: b.id, name: b.name }))
    return {
      minecraft: mc.rows as { id: number; name: string }[],
      terraria: tr.rows as { id: number; name: string }[],
      teamspeak: tsq.rows as { id: number; name: string }[],
      bot: bots,
    }
  }

  fastify.get<{ Params: { id: string } }>('/api/settings/users/:id/permissions', {
    preHandler: [fastify.requireAdmin],
  }, async (request, reply) => {
    const targetId = parseInt(request.params.id)
    const { rows } = await fastify.db.query('SELECT id, username, role FROM users WHERE id = $1', [targetId])
    if (!rows[0]) return reply.status(404).send({ error: 'not_found' })
    return { user: rows[0], permissions: await fastify.perms.listForUser(targetId), servers: await catalog(), levels: LEVELS }
  })

  // Reemplaza todos los permisos del usuario
  fastify.put<{
    Params: { id: string }
    Body: { permissions: { game: string; server_id: number; level: string }[] }
  }>('/api/settings/users/:id/permissions', {
    preHandler: [fastify.requireAdmin],
  }, async (request, reply) => {
    const reqUser = request.user as { id: number }
    const targetId = parseInt(request.params.id)
    const { rows } = await fastify.db.query('SELECT id, username, role FROM users WHERE id = $1', [targetId])
    if (!rows[0]) return reply.status(404).send({ error: 'not_found' })

    const list = Array.isArray(request.body?.permissions) ? request.body.permissions : null
    if (!list || list.length > 500) return reply.status(400).send({ error: 'invalid_permissions' })

    const servers = await catalog()
    const clean: PermissionRow[] = []
    for (const p of list) {
      const game = p?.game as Game
      const level = p?.level as Level
      const id = Number(p?.server_id)
      if (!GAMES.includes(game) || !LEVELS.includes(level) || !Number.isInteger(id))
        return reply.status(400).send({ error: 'invalid_permissions', message: 'Permiso inválido' })
      if (!servers[game].some((s) => s.id === id))
        return reply.status(400).send({ error: 'unknown_server', message: `No existe el servidor ${game} #${id}` })
      clean.push({ game, server_id: id, level })
    }
    await fastify.perms.setForUser(targetId, clean, reqUser.id)
    return { success: true, permissions: await fastify.perms.listForUser(targetId) }
  })

  // ── Seguridad: estado de protección del servidor (solo lectura) ──
  fastify.get<{ Querystring: { force?: string } }>('/api/settings/security', {
    preHandler: [fastify.requireAdmin],
  }, async (request) => security.status(request.query.force === '1'))

}