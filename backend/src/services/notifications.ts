// =========================================================
// AVISOS — La campanita del panel
// ---------------------------------------------------------
// Guarda los avisos (caídas, backups con problemas, panel
// actualizado, resumen semanal…) y qué leyó cada usuario.
// Un amigo solo ve los avisos de los servidores que se le
// compartieron; los avisos generales son solo para admins.
// =========================================================

import type { Pool } from 'pg'
import type { Game, Level } from './permissions'

export interface NotifyInput {
  kind: string
  level?: 'alert' | 'resolved' | 'info'
  title: string
  body?: string
  link?: string | null
  game?: Game | null
  serverId?: number | null
  /** Solo para esta persona */
  userId?: number | null
}

export interface NotificationRow {
  id: string; kind: string; level: string; title: string; body: string
  link: string | null; game: string | null; server_id: number | null; created_at: string; read: boolean
}

type Visible = (user: { id: number; role?: string }, game: Game) => Promise<'all' | Map<number, Level>>

const KEEP_DAYS = 60
const GAMES: Game[] = ['minecraft', 'terraria', 'teamspeak', 'bot']

/** Quita el formato de Discord (**negrita**) para mostrarlo en el panel */
export const plain = (s: string) => s.replace(/\*\*/g, '').replace(/`/g, '').trim()

export class NotificationService {
  /** Se llama con cada aviso nuevo (para empujarlo en vivo) */
  onNew: ((n: NotifyInput & { id: string }) => void) | null = null

  constructor(private db: Pool, private visible: Visible) {}

  async push(n: NotifyInput): Promise<string | null> {
    try {
      const { rows } = await this.db.query<{ id: string }>(
        `INSERT INTO notifications (kind, level, title, body, link, game, server_id, user_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        [n.kind, n.level ?? 'info', plain(n.title).slice(0, 200), plain(n.body ?? '').slice(0, 2000),
          n.link ?? null, n.game ?? null, n.serverId ?? null, n.userId ?? null],
      )
      const id = rows[0].id
      this.onNew?.({ ...n, id })
      return id
    } catch { return null }
  }

  /** Condición SQL de lo que este usuario puede ver */
  private async scope(user: { id: number; role?: string }): Promise<{ where: string; params: unknown[] }> {
    const base = await this.baseScope(user)
    // Los avisos personales solo los ve su dueño (ni siquiera los admins ven los de otros)
    const p = [...base.params, user.id]
    return { where: `((n.user_id IS NULL AND ${base.where}) OR n.user_id = $${p.length})`, params: p }
  }

  private async baseScope(user: { id: number; role?: string }): Promise<{ where: string; params: unknown[] }> {
    if (user.role === 'admin') return { where: 'TRUE', params: [] }
    const parts: string[] = []
    const params: unknown[] = []
    for (const g of GAMES) {
      const vis = await this.visible(user, g)
      const ids = vis === 'all' ? null : [...vis.keys()]
      if (ids && ids.length === 0) continue
      params.push(g)
      if (ids) {
        params.push(ids)
        parts.push(`(n.game = $${params.length - 1} AND n.server_id = ANY($${params.length}::int[]))`)
      } else parts.push(`n.game = $${params.length}`)
    }
    return { where: parts.length ? `(${parts.join(' OR ')})` : 'FALSE', params }
  }

  async list(user: { id: number; role?: string }, limit = 30): Promise<{ items: NotificationRow[]; unread: number }> {
    const { where, params } = await this.scope(user)
    const uid = params.length + 1
    const lim = params.length + 2
    const { rows } = await this.db.query<NotificationRow>(
      `SELECT n.id, n.kind, n.level, n.title, n.body, n.link, n.game, n.server_id, n.created_at,
              (r.user_id IS NOT NULL) AS read
         FROM notifications n
         LEFT JOIN notification_reads r ON r.notification_id = n.id AND r.user_id = $${uid}
        WHERE ${where}
        ORDER BY n.created_at DESC, n.id DESC
        LIMIT $${lim}`,
      [...params, user.id, Math.min(100, Math.max(1, limit))],
    )
    const c = await this.db.query<{ n: string }>(
      `SELECT count(*) AS n FROM notifications n
        WHERE ${where} AND n.created_at > NOW() - INTERVAL '${KEEP_DAYS} days'
          AND NOT EXISTS (SELECT 1 FROM notification_reads r WHERE r.notification_id = n.id AND r.user_id = $${uid})`,
      [...params, user.id],
    )
    return { items: rows, unread: Number(c.rows[0]?.n ?? 0) }
  }

  /** Marca como leídos: algunos ids o todos los visibles */
  async markRead(user: { id: number; role?: string }, ids: string[] | 'all'): Promise<void> {
    const { where, params } = await this.scope(user)
    const uid = params.length + 1
    const extra = ids === 'all' ? '' : ` AND n.id = ANY($${uid + 1}::bigint[])`
    await this.db.query(
      `INSERT INTO notification_reads (user_id, notification_id)
       SELECT $${uid}, n.id FROM notifications n WHERE ${where}${extra}
       ON CONFLICT DO NOTHING`,
      ids === 'all' ? [...params, user.id] : [...params, user.id, ids.filter((x) => /^\d{1,18}$/.test(x))],
    )
  }

  async prune(): Promise<void> {
    await this.db.query(`DELETE FROM notifications WHERE created_at < NOW() - INTERVAL '${KEEP_DAYS} days'`).catch(() => {})
  }
}
