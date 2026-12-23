// =========================================================
// LÍMITES POR SERVIDOR
//   · Núcleos: el servidor solo usa ciertos núcleos de la CPU
//     (taskset). Así uno pesado no ahoga a los demás.
//   · Prioridad baja: cede la CPU a los otros (nice 10).
//   · RAM máxima: si se pasa varias veces seguidas, avisa o
//     lo reinicia.
// Núcleos y prioridad se aplican al próximo arranque.
// =========================================================

import os from 'os'
import { execFileSync } from 'child_process'
import type { Pool } from 'pg'
import { inMaintenance } from '../utils/maintenance'

export interface Limits { cores: string | null; lowPriority: boolean; maxRamMb: number | null; ramAction: 'warn' | 'restart' }
export const NO_LIMITS: Limits = { cores: null, lowPriority: false, maxRamMb: null, ramAction: 'warn' }

const cache = new Map<string, Limits>()
const key = (kind: string, id: number) => `${kind}:${id}`

let hasTaskset: boolean | null = null
function tasksetOk(): boolean {
  if (hasTaskset === null) {
    try { execFileSync('taskset', ['-V'], { stdio: 'ignore' }); hasTaskset = true } catch { hasTaskset = false }
  }
  return hasTaskset
}

/** "0-3,6" → [0,1,2,3,6]; null si no es válido para este equipo */
export function parseCores(s: string, cpus = os.cpus().length): number[] | null {
  const t = s.replace(/\s+/g, '')
  if (!/^\d+(-\d+)?(,\d+(-\d+)?)*$/.test(t)) return null
  const out = new Set<number>()
  for (const part of t.split(',')) {
    const [a, b] = part.split('-').map(Number)
    const end = b ?? a
    if (end < a || end >= cpus) return null
    for (let i = a; i <= end; i++) out.add(i)
  }
  return out.size && out.size <= cpus ? [...out].sort((x, y) => x - y) : null
}

/** Comando con los límites puestos (taskset y nice reemplazan su proceso: el PID final es el del juego) */
export function wrapCommand(kind: string, id: number, bin: string, args: string[]): [string, string[]] {
  const l = cache.get(key(kind, id))
  if (!l) return [bin, args]
  let cmd: string[] = [bin, ...args]
  if (l.lowPriority) cmd = ['nice', '-n', '10', ...cmd]
  if (l.cores && tasksetOk() && parseCores(l.cores)) cmd = ['taskset', '-c', l.cores, ...cmd]
  return [cmd[0], cmd.slice(1)]
}

export function limitsOf(kind: string, id: number): Limits { return { ...(cache.get(key(kind, id)) ?? NO_LIMITS) } }

export function describeLimits(l: Limits): string {
  const parts: string[] = []
  if (l.cores) parts.push(`núcleos ${l.cores}`)
  if (l.lowPriority) parts.push('prioridad baja')
  return parts.join(', ')
}

type Usage = { rssMb: number } | null
interface Deps {
  pidOf: (kind: string, id: number) => number | null
  usage: (pid: number) => Promise<Usage>
  restart: (kind: string, id: number) => Promise<unknown>
  name: (kind: string, id: number) => Promise<string>
  alert: (kind: string, level: 'alert' | 'info', message: string, meta: { title: string; link: string; game?: string; serverId?: number }) => unknown
  log: (m: string) => void
}

export class LimitsService {
  private over = new Map<string, number>()
  private warned = new Map<string, number>()
  private timer: NodeJS.Timeout | null = null
  /** Cuántas revisiones seguidas (cada 30 s) tiene que pasarse para actuar */
  static STRIKES = 3

  constructor(private db: Pool, private deps: Deps) {}

  async init() {
    const { rows } = await this.db.query<{ kind: string; server_id: number; cores: string | null; low_priority: boolean; max_ram_mb: number | null; ram_action: string }>(
      'SELECT kind, server_id, cores, low_priority, max_ram_mb, ram_action FROM server_limits',
    ).catch(() => ({ rows: [] as never[] }))
    for (const r of rows) cache.set(key(r.kind, r.server_id), { cores: r.cores, lowPriority: r.low_priority, maxRamMb: r.max_ram_mb, ramAction: r.ram_action === 'restart' ? 'restart' : 'warn' })
  }

  start() { this.timer = setInterval(() => { void this.check() }, 30_000); this.timer.unref() }
  stop() { if (this.timer) clearInterval(this.timer) }

  get(kind: string, id: number): Limits { return { ...(cache.get(key(kind, id)) ?? NO_LIMITS) } }
  all(): { kind: string; id: number; limits: Limits }[] {
    return [...cache.entries()].map(([k, l]) => { const [kind, id] = k.split(':'); return { kind, id: Number(id), limits: { ...l } } })
  }

  async set(kind: string, id: number, p: Partial<Limits>): Promise<Limits> {
    const cur = this.get(kind, id)
    const bad = (m: string) => Object.assign(new Error(m), { statusCode: 400 })
    const next: Limits = { ...cur }
    if (p.cores !== undefined) {
      const c = p.cores == null ? '' : String(p.cores).replace(/\s+/g, '')
      if (c && !parseCores(c)) throw bad(`Núcleos no válidos: este equipo tiene del 0 al ${os.cpus().length - 1}. Ejemplos: "0-3" o "2,3"`)
      next.cores = c || null
    }
    if (p.lowPriority !== undefined) next.lowPriority = !!p.lowPriority
    if (p.maxRamMb !== undefined) {
      const n = p.maxRamMb == null || (p.maxRamMb as unknown) === '' ? null : Number(p.maxRamMb)
      if (n !== null && (!Number.isInteger(n) || n < 128 || n > 1024 * 1024)) throw bad('La RAM máxima debe ser un número de MB (mínimo 128)')
      next.maxRamMb = n
    }
    if (p.ramAction !== undefined) next.ramAction = p.ramAction === 'restart' ? 'restart' : 'warn'
    const empty = !next.cores && !next.lowPriority && next.maxRamMb === null
    if (empty) {
      await this.db.query('DELETE FROM server_limits WHERE kind = $1 AND server_id = $2', [kind, id])
      cache.delete(key(kind, id))
    } else {
      await this.db.query(
        `INSERT INTO server_limits (kind, server_id, cores, low_priority, max_ram_mb, ram_action, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,NOW())
         ON CONFLICT (kind, server_id) DO UPDATE SET cores = EXCLUDED.cores, low_priority = EXCLUDED.low_priority,
           max_ram_mb = EXCLUDED.max_ram_mb, ram_action = EXCLUDED.ram_action, updated_at = NOW()`,
        [kind, id, next.cores, next.lowPriority, next.maxRamMb, next.ramAction],
      )
      cache.set(key(kind, id), next)
    }
    this.over.delete(key(kind, id))
    return next
  }

  /** Revisa la RAM de los servidores con límite */
  async check() {
    if (inMaintenance()) return
    for (const [k, l] of cache.entries()) {
      if (!l.maxRamMb) continue
      const [kind, idS] = k.split(':'); const id = Number(idS)
      const pid = this.deps.pidOf(kind, id)
      if (!pid) { this.over.delete(k); continue }
      const u = await this.deps.usage(pid).catch(() => null)
      if (!u) continue
      if (u.rssMb <= l.maxRamMb) { this.over.delete(k); continue }
      const strikes = (this.over.get(k) ?? 0) + 1
      this.over.set(k, strikes)
      if (strikes < LimitsService.STRIKES) continue
      this.over.delete(k)
      const name = await this.deps.name(kind, id).catch(() => `${kind} #${id}`)
      const used = Math.round(u.rssMb)
      const link = kind === 'minecraft' ? `/minecraft/${id}` : `/${kind}?id=${id}`
      if (l.ramAction === 'restart') {
        this.deps.log(`🧠 ${name} usa ${used} MB (límite ${l.maxRamMb}): se reinicia`)
        void this.deps.alert('ram_limit', 'alert', `**${name}** usaba ${used} MB de RAM (límite ${l.maxRamMb} MB) y se reinició.`, { title: 'Se pasó de RAM', link, game: kind, serverId: id })
        await this.deps.restart(kind, id).catch((e) => this.deps.log(`🧠 No se pudo reiniciar ${name}: ${(e as Error).message}`))
      } else {
        const last = this.warned.get(k) ?? 0
        if (Date.now() - last < 3600_000) continue
        this.warned.set(k, Date.now())
        void this.deps.alert('ram_limit', 'alert', `**${name}** está usando ${used} MB de RAM (límite ${l.maxRamMb} MB).`, { title: 'Se pasó de RAM', link, game: kind, serverId: id })
      }
    }
  }
}

/** Solo para tests */
export function _resetLimitsCache() { cache.clear() }
