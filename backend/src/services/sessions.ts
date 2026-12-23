// =========================================================
// SESIONES — Cada inicio de sesión queda anotado: desde qué
// red y aparato. Se pueden ver y cerrar a distancia, y avisa
// si alguien entra desde una red que nunca se había usado.
// (No se consulta ningún servicio de ubicación: solo se
// compara con las redes que la cuenta ya usó.)
// =========================================================

import crypto from 'crypto'
import type { Pool } from 'pg'

export interface SessionInfo {
  id: string; createdAt: string; lastSeen: string; expiresAt: string
  ip: string | null; device: string | null; current: boolean
}

/** "8h", "30m", "2d", "3600" → milisegundos */
export function parseDuration(s: string | undefined, fallbackMs = 8 * 3600_000): number {
  const m = String(s ?? '').trim().match(/^(\d+)\s*([smhd]?)$/i)
  if (!m) return fallbackMs
  const n = Number(m[1]); const u = (m[2] || 's').toLowerCase()
  return n * ({ s: 1000, m: 60_000, h: 3600_000, d: 86400_000 } as Record<string, number>)[u]
}

/** Red de una IP: los 3 primeros números en IPv4, los 3 primeros bloques en IPv6 */
export function networkOf(ip: string | null | undefined): string | null {
  if (!ip) return null
  const v4 = ip.replace(/^::ffff:/, '')
  if (/^\d+\.\d+\.\d+\.\d+$/.test(v4)) return v4.split('.').slice(0, 3).join('.') + '.x'
  if (ip.includes(':')) {
    const full = ip.split('%')[0]
    const parts = full.split('::')[0].split(':').filter(Boolean)
    return parts.slice(0, 3).join(':') + '::/48'
  }
  return ip
}

/** "Firefox en Windows", "Chrome en Android"… */
export function deviceOf(ua: string | null | undefined): string {
  const u = String(ua ?? '')
  if (!u) return 'Aparato desconocido'
  const browser =
    /Edg\//.test(u) ? 'Edge' :
    /OPR\/|Opera/.test(u) ? 'Opera' :
    /SamsungBrowser/.test(u) ? 'Samsung Internet' :
    /Firefox\/|FxiOS/.test(u) ? 'Firefox' :
    /Chrome\/|CriOS/.test(u) ? 'Chrome' :
    /Safari\//.test(u) ? 'Safari' :
    /curl|wget|python|node|axios/i.test(u) ? 'Programa' : 'Navegador'
  const os =
    /Android/.test(u) ? 'Android' :
    /iPhone|iPad|iPod/.test(u) ? 'iPhone' :
    /Windows/.test(u) ? 'Windows' :
    /Mac OS X|Macintosh/.test(u) ? 'Mac' :
    /CrOS/.test(u) ? 'ChromeOS' :
    /Linux/.test(u) ? 'Linux' : null
  return os ? `${browser} en ${os}` : browser
}

export class SessionService {
  private cache = new Map<string, { ok: boolean; at: number }>()
  private touched = new Map<string, number>()
  readonly ttlMs: number
  /** Se llama cuando alguien entra desde una red nueva */
  onNewPlace: ((u: { id: number; username: string }, s: { ip: string | null; device: string }) => void) | null = null

  constructor(private db: Pool, ttl?: string) { this.ttlMs = parseDuration(ttl) }

  async create(user: { id: number; username: string }, ip: string | null, ua: string | null): Promise<string> {
    const id = crypto.randomBytes(18).toString('base64url')
    const network = networkOf(ip)
    const device = deviceOf(ua)
    const prev = await this.db.query<{ n: number; same: number }>(
      `SELECT count(*)::int AS n, count(*) FILTER (WHERE network = $2)::int AS same
         FROM sessions WHERE user_id = $1 AND created_at > NOW() - INTERVAL '120 days'`, [user.id, network],
    )
    await this.db.query(
      `INSERT INTO sessions (id, user_id, expires_at, ip, network, device, user_agent)
       VALUES ($1, $2, NOW() + ($3 || ' milliseconds')::interval, $4, $5, $6, $7)`,
      [id, user.id, String(this.ttlMs), ip, network, device, (ua ?? '').slice(0, 300)],
    )
    const p = prev.rows[0]
    // La primera vez no avisa (no hay con qué comparar)
    if (p && p.n > 0 && p.same === 0) this.onNewPlace?.(user, { ip, device })
    this.cache.set(id, { ok: true, at: Date.now() })
    return id
  }

  /** ¿Sigue abierta? (se revisa en la base cada 20 s como máximo) */
  async valid(sid: string, userId: number): Promise<boolean> {
    const c = this.cache.get(sid)
    if (c && Date.now() - c.at < 20_000) return c.ok
    const { rows } = await this.db.query<{ ok: boolean }>(
      `SELECT (revoked_at IS NULL AND expires_at > NOW()) AS ok FROM sessions WHERE id = $1 AND user_id = $2`, [sid, userId],
    )
    const ok = !!rows[0]?.ok
    this.cache.set(sid, { ok, at: Date.now() })
    if (this.cache.size > 5000) this.cache.clear()
    return ok
  }

  /** Anota "visto por última vez" (como mucho una vez por minuto) */
  touch(sid: string, ip: string | null) {
    const last = this.touched.get(sid) ?? 0
    if (Date.now() - last < 60_000) return
    this.touched.set(sid, Date.now())
    if (this.touched.size > 5000) this.touched.clear()
    void this.db.query('UPDATE sessions SET last_seen = NOW(), ip = COALESCE($2, ip) WHERE id = $1', [sid, ip]).catch(() => {})
  }

  async list(userId: number, currentSid?: string): Promise<SessionInfo[]> {
    const { rows } = await this.db.query<{ id: string; created_at: string; last_seen: string; expires_at: string; ip: string | null; device: string | null }>(
      `SELECT id, created_at, last_seen, expires_at, ip, device FROM sessions
        WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > NOW() ORDER BY last_seen DESC`, [userId],
    )
    return rows.map((r) => ({
      id: r.id, createdAt: r.created_at, lastSeen: r.last_seen, expiresAt: r.expires_at,
      ip: r.ip, device: r.device, current: r.id === currentSid,
    }))
  }

  private forget(ids: string[]) { for (const id of ids) this.cache.set(id, { ok: false, at: Date.now() }) }

  async revoke(userId: number, sid: string): Promise<boolean> {
    const { rows } = await this.db.query<{ id: string }>(
      'UPDATE sessions SET revoked_at = NOW() WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL RETURNING id', [sid, userId])
    this.forget(rows.map((r) => r.id))
    return rows.length > 0
  }

  /** Cierra todas las sesiones de la persona menos `keep` */
  async revokeAll(userId: number, keep?: string): Promise<number> {
    const { rows } = await this.db.query<{ id: string }>(
      `UPDATE sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL AND ($2::text IS NULL OR id <> $2) RETURNING id`,
      [userId, keep ?? null])
    this.forget(rows.map((r) => r.id))
    return rows.length
  }

  async prune() {
    await this.db.query(`DELETE FROM sessions WHERE expires_at < NOW() - INTERVAL '120 days'`).catch(() => {})
  }
}
