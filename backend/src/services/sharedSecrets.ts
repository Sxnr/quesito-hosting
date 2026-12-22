// =========================================================
// SECRETOS COMPARTIDOS — Variables (tokens, claves de API…) que
// varios bots usan a la vez. Se guardan cifradas en la base y se
// tienen en memoria para entregarlas al arrancar un bot. El panel
// nunca devuelve el valor completo: solo los últimos 4 caracteres.
// =========================================================

import type { Pool } from 'pg'
import { encrypt, decrypt } from '../utils/secretBox'

export const SECRET_NAME = /^[A-Z_][A-Z0-9_]{0,63}$/

export interface SharedSecretInfo {
  id: number
  name: string
  description: string | null
  hint: string
  updatedAt: string
  usedBy: number[]
}

export class SharedSecrets {
  private cache = new Map<string, string>()

  constructor(private db: Pool) {}

  async load(): Promise<void> {
    const { rows } = await this.db.query('SELECT name, value_enc FROM shared_secrets')
    const next = new Map<string, string>()
    for (const r of rows) {
      try { next.set(r.name, decrypt(r.value_enc) as string) } catch { /* clave del panel cambió */ }
    }
    this.cache = next
  }

  /** Variables para un bot (solo las que tiene elegidas) */
  envFor(names: string[]): Record<string, string> {
    const out: Record<string, string> = {}
    for (const n of names) {
      const v = this.cache.get(n)
      if (v !== undefined) out[n] = v
    }
    return out
  }

  async list(usedBy: (name: string) => number[]): Promise<SharedSecretInfo[]> {
    const { rows } = await this.db.query('SELECT id, name, description, updated_at FROM shared_secrets ORDER BY name')
    return rows.map((r) => {
      const v = this.cache.get(r.name) ?? ''
      return {
        id: r.id, name: r.name, description: r.description,
        hint: v.length > 8 ? `••••${v.slice(-4)}` : '••••',
        updatedAt: r.updated_at, usedBy: usedBy(r.name),
      }
    })
  }

  async create(name: string, value: string, description: string | null): Promise<void> {
    await this.db.query(
      'INSERT INTO shared_secrets (name, value_enc, description) VALUES ($1, $2, $3)',
      [name, encrypt(value), description])
    this.cache.set(name, value)
  }

  /** Cambia nombre, descripción y/o valor. Devuelve el nombre anterior y el nuevo. */
  async update(id: number, patch: { name?: string; value?: string; description?: string | null }): Promise<{ old: string; name: string } | null> {
    const { rows } = await this.db.query('SELECT name FROM shared_secrets WHERE id = $1', [id])
    if (!rows[0]) return null
    const old = rows[0].name as string
    const sets: string[] = []
    const vals: unknown[] = []
    if (patch.name !== undefined) { vals.push(patch.name); sets.push(`name = $${vals.length}`) }
    if (patch.value !== undefined) { vals.push(encrypt(patch.value)); sets.push(`value_enc = $${vals.length}`) }
    if (patch.description !== undefined) { vals.push(patch.description); sets.push(`description = $${vals.length}`) }
    if (!sets.length) return { old, name: old }
    vals.push(id)
    await this.db.query(`UPDATE shared_secrets SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $${vals.length}`, vals)
    const value = patch.value ?? this.cache.get(old)
    const name = patch.name ?? old
    this.cache.delete(old)
    if (value !== undefined) this.cache.set(name, value)
    return { old, name }
  }

  async remove(id: number): Promise<string | null> {
    const { rows } = await this.db.query('DELETE FROM shared_secrets WHERE id = $1 RETURNING name', [id])
    if (!rows[0]) return null
    this.cache.delete(rows[0].name)
    return rows[0].name
  }

  has(name: string) { return this.cache.has(name) }
}
