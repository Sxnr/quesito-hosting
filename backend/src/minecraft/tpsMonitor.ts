// =========================================================
// TPS EN VIVO
// ---------------------------------------------------------
// Cada minuto le pregunta "spark tps" a cada servidor de Minecraft
// encendido que tenga Spark. La respuesta no sale en la consola
// (capture la oculta). Guarda las últimas 24 h en memoria y avisa
// si el servidor se queda bajo 18 TPS varios minutos seguidos.
// =========================================================

import path from 'path'
import { MC_CONFIG } from '../config/minecraft'
import { isSparkLine, parseSparkTps, sparkStatus } from './spark'

// ── Folia: "tps" da un informe por región ──
export const isFoliaTpsLine = (t: string) =>
  /Server Health Report|Online Players:|Total regions:|Utilisation:|Load rate:|Region TPS:|Highest \d+ utilisation|Region around block|util at .* MSPT|Chunks: \d+ Players:/i.test(t)

// ── Respaldo sin Spark: "tps" de Paper/Spigot/Purpur ──
// "TPS from last 1m, 5m, 15m: *20.0, 19.8, 19.9" (puede traer * o colores)
export const isPlainTpsLine = (t: string) => /TPS from last 1m/i.test(t)
export function parsePlainTps(lines: string[]): number | null {
  for (const l of lines) {
    const m = /TPS from last 1m[^:]*:\s*\*?\s*([\d.]+)/i.exec(l.replace(/§./g, ''))
    if (m) { const v = parseFloat(m[1]); if (!isNaN(v)) return Math.min(20, v) }
  }
  return null
}
const PLAIN_TPS = ['paper', 'purpur', 'spigot', 'pufferfish', 'leaves', 'arclight']

export function parseFoliaTps(lines: string[]): { tps: number | null; mspt: number | null; msptMax: number | null; players: number | null } {
  let low: number | null = null; let median: number | null = null; let players: number | null = null
  const mspts: number[] = []
  for (const l of lines) {
    const lo = /Lowest Region TPS:\s*([\d.]+)/i.exec(l); if (lo) low = parseFloat(lo[1])
    const me = /Median Region TPS:\s*([\d.]+)/i.exec(l); if (me) median = parseFloat(me[1])
    const pl = /Online Players:\s*(\d+)/i.exec(l); if (pl) players = Number(pl[1])
    const ms = /util at\s*([\d.]+)\s*MSPT/i.exec(l); if (ms) mspts.push(parseFloat(ms[1]))
  }
  // Lo que se siente es la región más lenta
  const tps = low ?? median
  return { tps: tps === null ? null : Math.min(20, tps), mspt: mspts.length ? Math.max(...mspts) : null, msptMax: mspts.length ? Math.max(...mspts) : null, players }
}

export interface TpsPoint { at: number; tps: number | null; mspt: number | null; msptMax: number | null; players: number }

// Lo que el monitor necesita del gestor de Minecraft
export interface TpsSource {
  runningIds(): number[]
  getInstance(id: number): Promise<{ id: number; name: string; software: string; version: string; edition: string; folder_name: string } | null>
  getInstance_mem(id: number): {
    status: string
    playerCount: number
    capture(cmd: string, test: (t: string) => boolean, opts: { timeoutMs?: number; settleMs?: number }): Promise<string[]>
  }
}

type Alert = (kind: string, level: 'alert' | 'resolved', message: string, meta: { title: string; link: string; game: 'minecraft'; serverId: number }) => unknown

export const KEEP_MS = 24 * 3600_000
export const LOW_TPS = 18
export const LOW_STREAK = 3 // minutos seguidos para avisar

// Estado del servidor según TPS y duración del tick
export function tpsLevel(p: Pick<TpsPoint, 'tps' | 'mspt'> | null | undefined): 'good' | 'warn' | 'bad' | 'unknown' {
  if (!p || p.tps === null) return 'unknown'
  if (p.tps >= 19.5 && (p.mspt ?? 0) < 40) return 'good'
  if (p.tps >= LOW_TPS) return 'warn'
  return 'bad'
}

export class TpsMonitor {
  private timer: NodeJS.Timeout | null = null
  private history = new Map<number, TpsPoint[]>()
  private lowStreak = new Map<number, number>()
  private alerted = new Set<number>()
  private busy = false
  alert: Alert | null = null

  constructor(private src: TpsSource, private intervalMs = 60_000) {}

  start() {
    this.timer = setInterval(() => { void this.sample() }, this.intervalMs)
    this.timer.unref()
  }

  stop() { if (this.timer) clearInterval(this.timer) }

  /** Mide todos los servidores encendidos (uno tras otro, para no cargar el equipo) */
  async sample(): Promise<void> {
    if (this.busy) return
    this.busy = true
    try {
      const running = new Set(this.src.runningIds())
      // Los apagados dejan de contar para el aviso
      for (const id of [...this.lowStreak.keys()]) if (!running.has(id)) { this.lowStreak.delete(id); this.alerted.delete(id) }
      for (const id of running) {
        try { await this.measure(id) } catch { /* el siguiente minuto se reintenta */ }
      }
    } finally { this.busy = false }
  }

  /** Mide un servidor ahora; devuelve null si no se puede (apagado o sin Spark) */
  async measure(id: number): Promise<TpsPoint | null> {
    const row = await this.src.getInstance(id)
    if (!row) return null
    const dir = path.join(MC_CONFIG.serversDir, row.folder_name)
    const folia = row.software === 'folia'
    const spark = !folia && sparkStatus(row, dir).installed
    const plain = PLAIN_TPS.includes(row.software)
    if (!folia && !spark && !plain) return null
    const inst = this.src.getInstance_mem(id)
    if (inst.status !== 'online') return null
    if (folia) {
      const lines = await inst.capture('tps', isFoliaTpsLine, { timeoutMs: 6000, settleMs: 700 })
      const f = parseFoliaTps(lines)
      if (f.tps === null) return null
      const point: TpsPoint = { at: Date.now(), tps: f.tps, mspt: f.mspt, msptMax: f.msptMax, players: f.players ?? inst.playerCount }
      this.record(id, point, row.name)
      return point
    }
    let tps: number | null = null, mspt: number | null = null, msptMax: number | null = null
    if (spark) {
      const lines = await inst.capture('spark tps', isSparkLine, { timeoutMs: 6000, settleMs: 700 })
      const now = parseSparkTps(lines)
      tps = now.tps; mspt = now.msptMedian; msptMax = now.msptMax
    }
    // Sin Spark, o Spark no contestó (servidor muy cargado, consola sin UTF-8…): el "tps" de siempre
    if (tps === null && plain) {
      const lines = await inst.capture('tps', isPlainTpsLine, { timeoutMs: 6000, settleMs: 300 })
      tps = parsePlainTps(lines)
    }
    if (tps === null) return null
    const point: TpsPoint = { at: Date.now(), tps, mspt, msptMax, players: inst.playerCount }
    this.record(id, point, row.name)
    return point
  }

  /** Guarda una medición y revisa si hay que avisar */
  record(id: number, point: TpsPoint, name = `#${id}`): void {
    const list = this.history.get(id) ?? []
    list.push(point)
    const cut = point.at - KEEP_MS
    while (list.length && list[0].at < cut) list.shift()
    this.history.set(id, list)

    if (point.tps === null) return
    const link = `/minecraft/${id}?tab=stability`
    if (point.tps < LOW_TPS) {
      const n = (this.lowStreak.get(id) ?? 0) + 1
      this.lowStreak.set(id, n)
      if (n >= LOW_STREAK && !this.alerted.has(id)) {
        this.alerted.add(id)
        void this.alert?.(`mc_tps_${id}`, 'alert',
          `**${name}** va con lag: ${point.tps.toFixed(1)} TPS (lo normal es 20) desde hace ${n} minutos. Usa el **Buscador de lag** para ver qué lo causa.`,
          { title: 'Servidor con lag', link, game: 'minecraft', serverId: id })
      }
    } else {
      this.lowStreak.set(id, 0)
      if (this.alerted.delete(id)) {
        void this.alert?.(`mc_tps_${id}`, 'resolved', `**${name}** volvió a ir fluido (${point.tps.toFixed(1)} TPS).`, { title: 'Lag resuelto', link, game: 'minecraft', serverId: id })
      }
    }
  }

  /** Historial de las últimas `hours` horas */
  historyOf(id: number, hours = 24): TpsPoint[] {
    const cut = Date.now() - hours * 3600_000
    return (this.history.get(id) ?? []).filter((p) => p.at >= cut)
  }

  /** Última medición (si es de los últimos 3 minutos) */
  latest(id: number): TpsPoint | null {
    const list = this.history.get(id)
    const last = list?.[list.length - 1]
    return last && Date.now() - last.at < 3 * 60_000 ? last : null
  }

  /** Resumen de las últimas horas: promedio, mínimo y minutos con lag */
  summary(id: number, hours = 24) {
    const pts = this.historyOf(id, hours).filter((p) => p.tps !== null)
    if (!pts.length) return null
    const tps = pts.map((p) => p.tps as number)
    return {
      samples: pts.length,
      avgTps: Math.round((tps.reduce((a, b) => a + b, 0) / tps.length) * 10) / 10,
      minTps: Math.round(Math.min(...tps) * 10) / 10,
      lagMinutes: tps.filter((t) => t < LOW_TPS).length,
      peakPlayers: Math.max(...pts.map((p) => p.players)),
    }
  }
}
