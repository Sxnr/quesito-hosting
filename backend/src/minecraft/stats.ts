// =========================================================
// ESTADÍSTICAS POR SERVIDOR — TPS, RAM y CPU cada minuto,
// guardadas en memoria las últimas 24 h (para la gráfica).
//   TPS: Paper/Purpur/Spigot ("tps") y Forge/NeoForge ("forge tps").
//   Fabric y Vanilla no tienen comando de TPS: solo RAM y CPU.
// =========================================================

import fs from 'fs'
import os from 'os'

export interface StatPoint { t: number; tps: number | null; ramMb: number; cpu: number | null }

const KEEP = 24 * 60
const EVERY_MS = 60_000
export const CLK_TCK = 100 // ticks por segundo de /proc (casi siempre 100 en Linux)

export function tpsCommand(software: string): string | null {
  const sw = software.toLowerCase()
  if (['paper', 'purpur', 'spigot', 'arclight'].includes(sw)) return 'tps'
  if (sw === 'forge') return 'forge tps'
  if (sw === 'neoforge') return 'neoforge tps'
  return null
}

export function rssMb(pid: number): number {
  try {
    const m = fs.readFileSync(`/proc/${pid}/status`, 'utf8').match(/^VmRSS:\s+(\d+)\s+kB/m)
    return m ? Math.round(Number(m[1]) / 1024) : 0
  } catch { return 0 }
}

export function cpuTicks(pid: number): number | null {
  try {
    const parts = fs.readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' ')
    return Number(parts[11]) + Number(parts[12]) // utime + stime
  } catch { return null }
}

interface Source {
  ids(): number[]
  pid(id: number): number | null
  software(id: number): Promise<string | null>
  probeTps(id: number, command: string): Promise<number | null>
}

export class StatsService {
  private series = new Map<number, StatPoint[]>()
  private last = new Map<number, { ticks: number; at: number }>()
  private timer: NodeJS.Timeout | null = null

  constructor(private readonly src: Source) {}

  start() {
    this.timer = setInterval(() => { void this.sample() }, EVERY_MS)
  }

  stop() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  get(id: number, minutes = 60): StatPoint[] {
    const since = Date.now() - minutes * 60_000
    return (this.series.get(id) ?? []).filter((p) => p.t >= since)
  }

  forget(id: number) { this.series.delete(id); this.last.delete(id) }

  async sample() {
    const cores = os.cpus().length || 1
    await Promise.all(this.src.ids().map(async (id) => {
      const pid = this.src.pid(id)
      if (!pid) { this.last.delete(id); return }
      const now = Date.now()
      const ticks = cpuTicks(pid)
      const prev = this.last.get(id)
      let cpu: number | null = null // sin medición anterior no hay con qué comparar
      if (ticks !== null && prev) cpu = ((ticks - prev.ticks) / CLK_TCK) / ((now - prev.at) / 1000) / cores * 100
      if (ticks !== null) this.last.set(id, { ticks, at: now })
      const sw = await this.src.software(id)
      const cmd = sw ? tpsCommand(sw) : null
      const tps = cmd ? await this.src.probeTps(id, cmd) : null
      const list = this.series.get(id) ?? []
      list.push({ t: now, tps, ramMb: rssMb(pid), cpu: cpu === null ? null : Math.max(0, Math.round(cpu * 10) / 10) })
      if (list.length > KEEP) list.splice(0, list.length - KEEP)
      this.series.set(id, list)
    }))
  }
}
