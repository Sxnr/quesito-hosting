// =========================================================
// SOLICITUDES DE MODS — Un amigo busca un mod o plugin para un
// servidor y lo pide; quien tenga permiso de "Archivos" sobre
// ese servidor lo instala con un clic o lo rechaza con un motivo.
// =========================================================

import type { Pool } from 'pg'

export interface ModRequest {
  id: string; serverId: number; serverName?: string; userId: number | null; username: string | null
  source: string; projectId: string; title: string; icon: string | null; url: string | null; note: string | null
  status: 'pending' | 'installed' | 'rejected'; reply: string | null; decidedBy: string | null; decidedAt: string | null; createdAt: string
}

const ICON_HOSTS = /^https:\/\/(cdn\.modrinth\.com|hangarcdn\.papermc\.io|hangar\.papermc\.io)\//
const PAGE_HOSTS = /^https:\/\/(modrinth\.com|hangar\.papermc\.io)\//

export function cleanRequest(b: Record<string, unknown>) {
  const str = (v: unknown, max: number) => String(v ?? '').replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, max)
  const source = b.source === 'hangar' ? 'hangar' : 'modrinth'
  const projectId = str(b.id, 120)
  if (!/^[A-Za-z0-9_./-]{1,120}$/.test(projectId)) throw Object.assign(new Error('Mod no válido'), { statusCode: 400 })
  const icon = str(b.icon, 400)
  const url = str(b.url, 400)
  return {
    source, projectId,
    title: str(b.title, 120) || projectId,
    icon: ICON_HOSTS.test(icon) ? icon : null,
    url: PAGE_HOSTS.test(url) ? url : null,
    note: str(b.note, 300) || null,
  }
}

type Row = {
  id: string; server_id: number; user_id: number | null; username: string | null; source: string; project_id: string
  title: string; icon: string | null; url: string | null; note: string | null; status: ModRequest['status']
  reply: string | null; decided_by: string | null; decided_at: string | null; created_at: string
}
const map = (r: Row): ModRequest => ({
  id: r.id, serverId: r.server_id, userId: r.user_id, username: r.username, source: r.source, projectId: r.project_id,
  title: r.title, icon: r.icon, url: r.url, note: r.note, status: r.status, reply: r.reply,
  decidedBy: r.decided_by, decidedAt: r.decided_at, createdAt: r.created_at,
})

export class ModRequestService {
  constructor(private db: Pool) {}

  async create(user: { id: number; username: string }, serverId: number, body: Record<string, unknown>): Promise<ModRequest> {
    const c = cleanRequest(body)
    const { rows: mine } = await this.db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM mod_requests WHERE user_id = $1 AND status = 'pending'`, [user.id])
    if ((mine[0]?.n ?? 0) >= 20) throw Object.assign(new Error('Ya tienes 20 solicitudes esperando: espera a que las revisen'), { statusCode: 429 })
    try {
      const { rows } = await this.db.query<Row>(
        `INSERT INTO mod_requests (server_id, user_id, username, source, project_id, title, icon, url, note)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [serverId, user.id, user.username, c.source, c.projectId, c.title, c.icon, c.url, c.note])
      return map(rows[0])
    } catch (e) {
      if ((e as { code?: string }).code === '23505') throw Object.assign(new Error('Alguien ya pidió ese mod para este servidor'), { statusCode: 409 })
      throw e
    }
  }

  async get(id: string): Promise<ModRequest | null> {
    if (!/^\d+$/.test(id)) return null
    const { rows } = await this.db.query<Row>('SELECT * FROM mod_requests WHERE id = $1', [id])
    return rows[0] ? map(rows[0]) : null
  }

  /** Solicitudes de los servidores indicados ('all' = todos) */
  async list(servers: 'all' | number[], status?: string): Promise<ModRequest[]> {
    if (servers !== 'all' && !servers.length) return []
    const st = status && ['pending', 'installed', 'rejected'].includes(status) ? status : null
    const { rows } = await this.db.query<Row>(
      `SELECT * FROM mod_requests
        WHERE ($1::int[] IS NULL OR server_id = ANY($1::int[])) AND ($2::text IS NULL OR status = $2)
          AND (status = 'pending' OR created_at > NOW() - INTERVAL '60 days')
        ORDER BY (status = 'pending') DESC, created_at DESC LIMIT 200`,
      [servers === 'all' ? null : servers, st])
    return rows.map(map)
  }

  async decide(id: string, status: 'installed' | 'rejected', by: string, reply: string | null): Promise<ModRequest | null> {
    const { rows } = await this.db.query<Row>(
      `UPDATE mod_requests SET status = $2, decided_by = $3, decided_at = NOW(), reply = $4
        WHERE id = $1 AND status = 'pending' RETURNING *`,
      [id, status, by, reply ? reply.slice(0, 300) : null])
    return rows[0] ? map(rows[0]) : null
  }

  async cancel(id: string, userId: number): Promise<boolean> {
    const { rowCount } = await this.db.query(`DELETE FROM mod_requests WHERE id = $1 AND user_id = $2 AND status = 'pending'`, [id, userId])
    return !!rowCount
  }
}
