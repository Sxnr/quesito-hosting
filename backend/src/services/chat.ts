// =========================================================
// CHAT DEL PANEL — Un solo canal para todos los que entran.
// Menciones con @usuario mandan un aviso a la campanita.
// =========================================================

import type { Pool } from 'pg'

export interface ChatMessage { id: string; userId: number | null; username: string; body: string; createdAt: string; deleted: boolean }

export const MAX_LEN = 1000

/** Limpia el texto: sin caracteres de control, espacios recortados, largo máximo */
export function cleanBody(s: unknown): string {
  return String(s ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_LEN)
}

/** Nombres mencionados con @ (sin repetir) */
export function mentions(body: string): string[] {
  const out = new Set<string>()
  for (const m of body.matchAll(/(^|[^\w@])@([A-Za-z0-9_.-]{2,32})/g)) out.add(m[2].toLowerCase())
  return [...out]
}

type Row = { id: string; user_id: number | null; username: string; body: string; created_at: string; deleted_at: string | null }
const map = (r: Row): ChatMessage => ({
  id: r.id, userId: r.user_id, username: r.username, createdAt: r.created_at,
  deleted: !!r.deleted_at, body: r.deleted_at ? '' : r.body,
})

export class ChatService {
  /** Aviso personal (lo conecta index.ts a la campanita) */
  notify: ((userId: number, title: string, body: string) => void) | null = null
  private lastPost = new Map<number, number>()

  constructor(private db: Pool) {}

  async list(opts: { after?: string; before?: string; limit?: number } = {}): Promise<ChatMessage[]> {
    const lim = Math.min(100, Math.max(1, opts.limit ?? 50))
    if (opts.after && /^\d+$/.test(opts.after)) {
      const { rows } = await this.db.query<Row>(
        'SELECT id, user_id, username, body, created_at, deleted_at FROM chat_messages WHERE id > $1 ORDER BY id ASC LIMIT $2', [opts.after, lim])
      return rows.map(map)
    }
    const before = opts.before && /^\d+$/.test(opts.before) ? opts.before : null
    const { rows } = await this.db.query<Row>(
      `SELECT id, user_id, username, body, created_at, deleted_at FROM chat_messages
        WHERE ($1::bigint IS NULL OR id < $1) ORDER BY id DESC LIMIT $2`, [before, lim])
    return rows.reverse().map(map)
  }

  async post(user: { id: number; username: string }, raw: unknown): Promise<ChatMessage> {
    const body = cleanBody(raw)
    const bad = (m: string, statusCode = 400) => Object.assign(new Error(m), { statusCode })
    if (!body) throw bad('El mensaje está vacío')
    const last = this.lastPost.get(user.id) ?? 0
    if (Date.now() - last < 700) throw bad('Más despacio 🙂', 429)
    this.lastPost.set(user.id, Date.now())
    const { rows } = await this.db.query<Row>(
      'INSERT INTO chat_messages (user_id, username, body) VALUES ($1,$2,$3) RETURNING id, user_id, username, body, created_at, deleted_at',
      [user.id, user.username, body])
    const names = mentions(body).filter((n) => n !== user.username.toLowerCase())
    if (names.length && this.notify) {
      const { rows: us } = await this.db.query<{ id: number }>('SELECT id FROM users WHERE lower(username) = ANY($1::text[])', [names])
      const preview = body.length > 140 ? body.slice(0, 140) + '…' : body
      for (const u of us) this.notify(u.id, `${user.username} te nombró en el chat`, preview)
    }
    return map(rows[0])
  }

  async remove(id: string, user: { id: number; role?: string }): Promise<boolean> {
    if (!/^\d+$/.test(id)) return false
    const { rowCount } = await this.db.query(
      `UPDATE chat_messages SET deleted_at = NOW() WHERE id = $1 AND deleted_at IS NULL AND ($2 OR user_id = $3)`,
      [id, user.role === 'admin', user.id])
    return !!rowCount
  }

  /** Cuántos mensajes de otros hay después del último leído */
  async unread(userId: number, lastRead: string | null): Promise<number> {
    const { rows } = await this.db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM chat_messages WHERE id > $1 AND deleted_at IS NULL AND (user_id IS DISTINCT FROM $2)
         AND created_at > NOW() - INTERVAL '30 days'`,
      [lastRead && /^\d+$/.test(lastRead) ? lastRead : '0', userId])
    return rows[0]?.n ?? 0
  }

  async prune() {
    await this.db.query(`DELETE FROM chat_messages WHERE created_at < NOW() - INTERVAL '180 days'`).catch(() => {})
  }
}
