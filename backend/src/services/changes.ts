// =========================================================
// BITÁCORA DE CAMBIOS — Guarda cómo estaban los ajustes antes
// y después de cada cambio, y permite deshacerlo con un clic.
// Cada "área" (monitoreo, modos, energía…) dice cómo leer y
// escribir sus ajustes.
// =========================================================

import type { Pool } from 'pg'

export interface ChangeArea {
  label: string                                  // "Monitoreo", "Modos y horarios"…
  read: (target: string) => Promise<unknown>
  write: (target: string, value: unknown) => Promise<unknown>
  targetName?: (target: string) => Promise<string | null>
}

export interface ChangeRow {
  id: number; at: string; username: string | null; area: string; target: string; label: string
  before: unknown; after: unknown; undo_of: number | null; undone_at: string | null; undone_by: string | null
}

const SECRET = /webhook|token|secret|password|apikey|api_key/i

/** Pasa un objeto a lista plana { "a.b": valor } */
export function flatten(v: unknown, prefix = '', out: Record<string, unknown> = {}): Record<string, unknown> {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) flatten(x, prefix ? `${prefix}.${k}` : k, out)
  } else out[prefix] = v
  return out
}

/** Qué cambió entre dos versiones (los secretos se muestran como «(oculto)») */
export function diff(before: unknown, after: unknown): { key: string; from: unknown; to: unknown }[] {
  const a = flatten(before); const b = flatten(after)
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])]
  const hide = (k: string, x: unknown) => (SECRET.test(k) && x ? '(oculto)' : x)
  return keys
    .filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]))
    .map((k) => ({ key: k, from: hide(k, a[k]), to: hide(k, b[k]) }))
}

export const same = (a: unknown, b: unknown) => diff(a, b).length === 0

export class ChangeLog {
  private areas = new Map<string, ChangeArea>()
  constructor(private db: Pool) {}

  register(area: string, def: ChangeArea) { this.areas.set(area, def) }

  /** Ejecuta `fn` y, si los ajustes cambiaron, lo anota en la bitácora */
  async track<T>(user: { id: number; username?: string } | null, area: string, target: string, fn: () => Promise<T>): Promise<T> {
    const def = this.areas.get(area)
    if (!def) return fn()
    const before = await def.read(target).catch(() => null)
    const result = await fn()
    const after = await def.read(target).catch(() => null)
    if (before !== null && !same(before, after)) {
      const name = def.targetName ? await def.targetName(target).catch(() => null) : null
      await this.db.query(
        `INSERT INTO change_log (user_id, username, area, target, label, before, after) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [user?.id ?? null, user?.username ?? null, area, target, name ? `${def.label}: ${name}` : def.label, JSON.stringify(before), JSON.stringify(after)],
      ).catch(() => {})
    }
    return result
  }

  async list(limit = 50, before?: number) {
    const { rows } = await this.db.query<ChangeRow>(
      `SELECT id, at, username, area, target, label, before, after, undo_of, undone_at, undone_by
         FROM change_log WHERE ($2::bigint IS NULL OR id < $2) ORDER BY id DESC LIMIT $1`,
      [Math.min(200, Math.max(1, limit)), before ?? null],
    )
    return rows.map((r) => ({
      id: r.id, at: r.at, username: r.username, area: r.area, label: r.label,
      changes: diff(r.before, r.after).slice(0, 12),
      undoOf: r.undo_of, undoneAt: r.undone_at, undoneBy: r.undone_by,
      canUndo: !r.undone_at && this.areas.has(r.area),
    }))
  }

  /** Vuelve los ajustes a como estaban antes del cambio `id` */
  async undo(id: number, user: { id: number; username?: string }) {
    const { rows } = await this.db.query<ChangeRow>('SELECT * FROM change_log WHERE id = $1', [id])
    const row = rows[0]
    const err = (m: string, statusCode: number) => Object.assign(new Error(m), { statusCode })
    if (!row) throw err('Ese cambio no existe', 404)
    if (row.undone_at) throw err('Ese cambio ya se deshizo', 409)
    const def = this.areas.get(row.area)
    if (!def) throw err('Este tipo de cambio no se puede deshacer', 400)
    const current = await def.read(row.target)
    if (!same(current, row.after)) {
      throw err('Estos ajustes se cambiaron otra vez después. Deshaz primero el cambio más nuevo.', 409)
    }
    await def.write(row.target, row.before)
    await this.db.query('UPDATE change_log SET undone_at = NOW(), undone_by = $2 WHERE id = $1', [id, user.username ?? null])
    await this.db.query(
      `INSERT INTO change_log (user_id, username, area, target, label, before, after, undo_of) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [user.id, user.username ?? null, row.area, row.target, `Deshacer: ${row.label}`, JSON.stringify(row.after), JSON.stringify(row.before), id],
    )
    return { ok: true, label: row.label }
  }
}
