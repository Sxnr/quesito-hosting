// =========================================================
// PERMISOS — Quién puede hacer qué en cada servidor
// ---------------------------------------------------------
// Los admin pueden todo. Un usuario "viewer" (amigo) solo ve y
// maneja los servidores que un admin le asignó, con un nivel:
//   view < operate < manage < files < owner
// "owner" (Dueño) puede todo sobre ESE servidor, como un admin, pero
// no lo global (crear servidores, usuarios, secretos, router).
// El rol y los permisos se leen de la base de datos (con una caché
// corta), así que quitar un permiso o borrar un usuario aplica al
// instante, aunque su token siga vigente.
// =========================================================

import type { Pool } from 'pg'

export type Game = 'minecraft' | 'terraria' | 'bot' | 'teamspeak'
export type Level = 'view' | 'operate' | 'manage' | 'files' | 'owner'
export type Access = Level | 'admin'

export const GAMES: Game[] = ['minecraft', 'terraria', 'teamspeak', 'bot']
export const LEVELS: Level[] = ['view', 'operate', 'manage', 'files', 'owner']
const RANK: Record<Access, number> = { view: 1, operate: 2, manage: 3, files: 4, owner: 5, admin: 99 }

export function atLeast(access: Access | null | undefined, need: Level): boolean {
  return !!access && RANK[access] >= RANK[need]
}

export interface DbUser {
  id: number
  username: string
  role: 'admin' | 'viewer'
}

export interface PermissionRow {
  game: Game
  server_id: number
  level: Level
}

const TTL_MS = 10_000

export class PermissionService {
  private users = new Map<number, { at: number; user: DbUser | null }>()
  private perms = new Map<number, { at: number; map: Map<string, Level> }>()

  constructor(private db: Pool) {}

  // Usuario vigente según la base de datos (null si fue borrado)
  async user(id: number): Promise<DbUser | null> {
    const c = this.users.get(id)
    if (c && Date.now() - c.at < TTL_MS) return c.user
    const { rows } = await this.db.query<DbUser>('SELECT id, username, role FROM users WHERE id = $1', [id])
    const user = rows[0] ?? null
    this.users.set(id, { at: Date.now(), user })
    return user
  }

  private async permMap(userId: number): Promise<Map<string, Level>> {
    const c = this.perms.get(userId)
    if (c && Date.now() - c.at < TTL_MS) return c.map
    const { rows } = await this.db.query<PermissionRow>(
      'SELECT game, server_id, level FROM server_permissions WHERE user_id = $1',
      [userId],
    )
    const map = new Map(rows.map((r) => [`${r.game}:${r.server_id}`, r.level]))
    this.perms.set(userId, { at: Date.now(), map })
    return map
  }

  // Nivel de acceso de un usuario sobre un servidor (null = ninguno)
  async access(user: { id: number; role?: string }, game: Game, serverId: number): Promise<Access | null> {
    if (user.role === 'admin') return 'admin'
    return (await this.permMap(user.id)).get(`${game}:${serverId}`) ?? null
  }

  async can(user: { id: number; role?: string }, game: Game, serverId: number, need: Level): Promise<boolean> {
    return atLeast(await this.access(user, game, serverId), need)
  }

  // Mapa id → nivel de todos los servidores de un tipo que el usuario ve
  // ('all' si es admin)
  async visible(user: { id: number; role?: string }, game: Game): Promise<'all' | Map<number, Level>> {
    if (user.role === 'admin') return 'all'
    const out = new Map<number, Level>()
    for (const [k, lvl] of await this.permMap(user.id)) {
      const [g, id] = k.split(':')
      if (g === game) out.set(Number(id), lvl)
    }
    return out
  }

  // Filtra una lista de servidores y le agrega el campo `access`
  async filterList<T extends { id: number }>(
    user: { id: number; role?: string },
    game: Game,
    list: T[],
  ): Promise<(T & { access: Access })[]> {
    const vis = await this.visible(user, game)
    if (vis === 'all') return list.map((s) => ({ ...s, access: 'admin' as Access }))
    return list.filter((s) => vis.has(s.id)).map((s) => ({ ...s, access: vis.get(s.id)! }))
  }

  async listForUser(userId: number): Promise<PermissionRow[]> {
    const { rows } = await this.db.query<PermissionRow>(
      'SELECT game, server_id, level FROM server_permissions WHERE user_id = $1 ORDER BY game, server_id',
      [userId],
    )
    return rows
  }

  // Usuarios con acceso a un servidor
  async listForServer(game: Game, serverId: number): Promise<{ user_id: number; username: string; level: Level }[]> {
    const { rows } = await this.db.query(
      `SELECT p.user_id, u.username, p.level
         FROM server_permissions p JOIN users u ON u.id = p.user_id
        WHERE p.game = $1 AND p.server_id = $2 ORDER BY u.username`,
      [game, serverId],
    )
    return rows
  }

  // Reemplaza todos los permisos de un usuario
  async setForUser(userId: number, entries: PermissionRow[], grantedBy: number): Promise<void> {
    const client = await this.db.connect()
    try {
      await client.query('BEGIN')
      await client.query('DELETE FROM server_permissions WHERE user_id = $1', [userId])
      for (const e of entries) {
        await client.query(
          `INSERT INTO server_permissions (user_id, game, server_id, level, granted_by)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (user_id, game, server_id) DO UPDATE SET level = EXCLUDED.level`,
          [userId, e.game, e.server_id, e.level, grantedBy],
        )
      }
      await client.query('COMMIT')
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {})
      throw err
    } finally {
      client.release()
    }
    this.invalidate(userId)
  }

  // Al borrar un servidor se limpian sus permisos
  async removeServer(game: Game, serverId: number): Promise<void> {
    await this.db.query('DELETE FROM server_permissions WHERE game = $1 AND server_id = $2', [game, serverId])
    this.perms.clear()
  }

  invalidate(userId?: number) {
    if (userId === undefined) {
      this.users.clear()
      this.perms.clear()
    } else {
      this.users.delete(userId)
      this.perms.delete(userId)
    }
  }
}
