// =========================================================
// ESTADÍSTICAS — Cada minuto mide cada servidor (encendido,
// CPU, RAM, jugadores) y lo suma por día. Con eso arma:
//   · el calendario de encendido (qué días estuvo prendido)
//   · el ranking de consumo, con aviso si algo gasta mucho
//     más que su promedio de la semana
//   · la proyección de cuándo se llena el disco
//   · el gasto estimado de electricidad
// =========================================================

import os from 'os'
import type { Pool } from 'pg'
import type { Fleet, FleetKind } from './fleet'
import { treeUsage } from '../bots/processTree'
import { getDiskUsage } from './system'

const CLK_TCK = 100

export interface EnergySettings { idleW: number; maxW: number; price: number; currency: string }
export const DEFAULT_ENERGY: EnergySettings = { idleW: 35, maxW: 120, price: 0, currency: '$' }
const ENERGY_KEY = 'energy_settings'

// ── Cálculos puros (con tests) ────────────────────────────

/** Recta que mejor pasa por los puntos (mínimos cuadrados) */
export function linearFit(points: { x: number; y: number }[]): { slope: number; intercept: number } | null {
  const n = points.length
  if (n < 2) return null
  let sx = 0, sy = 0, sxx = 0, sxy = 0
  for (const p of points) { sx += p.x; sy += p.y; sxx += p.x * p.x; sxy += p.x * p.y }
  const den = n * sxx - sx * sx
  if (Math.abs(den) < 1e-9) return null
  const slope = (n * sxy - sx * sy) / den
  return { slope, intercept: (sy - slope * sx) / n }
}

export interface DiskForecast {
  pct: number; totalGb: number; usedGb: number
  perDayPct: number | null      // puntos de % por día (positivo = se llena)
  perDayGb: number | null
  daysTo90: number | null; daysToFull: number | null
  points: { t: string; pct: number }[]
  enoughData: boolean
}

/** Proyección: a este ritmo, ¿en cuántos días llega al 90% y al 100%? */
export function forecast(points: { day: number; pct: number }[], nowPct: number, totalGb: number) {
  const fit = linearFit(points.map((p) => ({ x: p.day, y: p.pct })))
  const spanDays = points.length ? points[points.length - 1].day - points[0].day : 0
  if (!fit || spanDays < 2) return { perDayPct: null, perDayGb: null, daysTo90: null, daysToFull: null, enoughData: false }
  const perDayPct = fit.slope
  const until = (target: number) => (nowPct >= target ? 0 : perDayPct > 0.01 ? Math.round((target - nowPct) / perDayPct) : null)
  return {
    perDayPct: Math.round(perDayPct * 100) / 100,
    perDayGb: totalGb ? Math.round(((perDayPct / 100) * totalGb) * 100) / 100 : null,
    daysTo90: until(90), daysToFull: until(100), enoughData: true,
  }
}

/** Watts según el uso de CPU (entre el consumo en reposo y el máximo) */
export const wattsAt = (cpuPct: number, e: Pick<EnergySettings, 'idleW' | 'maxW'>) =>
  e.idleW + (e.maxW - e.idleW) * Math.min(100, Math.max(0, cpuPct)) / 100

/** ¿Hoy gasta bastante más que su promedio de la semana? */
export function isSpike(today: number, baseline: number, kind: 'cpu' | 'ram'): boolean {
  if (kind === 'cpu') return today >= 25 && today > Math.max(baseline * 2, baseline + 15)
  return today >= 300 && today > Math.max(baseline * 1.5, baseline + 300)
}

// ── Servicio ──────────────────────────────────────────────

type Notify = (kind: string, level: 'alert', message: string, meta: { title: string; link: string; game: FleetKind; serverId: number }) => unknown

export class ServerStats {
  private timer: NodeJS.Timeout | null = null
  private lastTicks = new Map<string, { ticks: number; at: number }>()
  private spikeSent = new Set<string>()
  private lastSpikeCheck = 0
  alert: Notify | null = null

  constructor(
    private db: Pool,
    private fleet: Fleet,
    private pidOf: (kind: FleetKind, id: number) => number | null,
  ) {}

  start() {
    this.timer = setInterval(() => { void this.sample() }, 60_000)
    this.timer.unref()
  }

  stop() { if (this.timer) clearInterval(this.timer) }

  /** Una medición: suma un minuto a cada servidor del día de hoy */
  async sample(): Promise<void> {
    const list = await this.fleet.raw().catch(() => [])
    const now = Date.now()
    const rows: unknown[][] = [['host', 0, os.hostname(), 1, 0, 0, 0]]
    for (const s of list) {
      const key = `${s.kind}:${s.id}`
      const online = s.status === 'online'
      let cpu = 0; let ram = 0
      const pid = online ? this.pidOf(s.kind, s.id) : null
      const u = pid ? treeUsage(pid) : null
      if (u) {
        ram = u.rssMb
        const prev = this.lastTicks.get(key)
        if (prev && u.ticks >= prev.ticks && now > prev.at) {
          cpu = ((u.ticks - prev.ticks) / CLK_TCK) / ((now - prev.at) / 1000) * 100
        }
        this.lastTicks.set(key, { ticks: u.ticks, at: now })
      } else this.lastTicks.delete(key)
      rows.push([s.kind, s.id, s.name, online ? 1 : 0, Math.round(cpu * 10) / 10, ram, s.players ?? 0])
    }
    for (const [kind, id, name, on, cpu, ram, players] of rows) {
      await this.db.query(
        `INSERT INTO server_daily (day, kind, server_id, name, samples, online_min, cpu_sum, ram_sum, players_max)
         VALUES (CURRENT_DATE, $1, $2, $3, 1, $4, $5, $6, $7)
         ON CONFLICT (day, kind, server_id) DO UPDATE SET
           name = EXCLUDED.name, samples = server_daily.samples + 1,
           online_min = server_daily.online_min + EXCLUDED.online_min,
           cpu_sum = server_daily.cpu_sum + EXCLUDED.cpu_sum,
           ram_sum = server_daily.ram_sum + EXCLUDED.ram_sum,
           players_max = GREATEST(server_daily.players_max, EXCLUDED.players_max)`,
        [kind, id, name, on, cpu, ram, players],
      ).catch(() => {})
    }
    if (now - this.lastSpikeCheck > 60 * 60_000) {
      this.lastSpikeCheck = now
      await this.checkSpikes().catch(() => {})
    }
  }

  /** Calendario: % encendido por día de cada servidor */
  async uptime(days: number, allow: (kind: string, id: number) => boolean) {
    const { rows } = await this.db.query<{ day: string; kind: string; server_id: number; name: string; samples: number; online_min: number }>(
      `SELECT to_char(day, 'YYYY-MM-DD') AS day, kind, server_id, name, samples, online_min
         FROM server_daily WHERE day > CURRENT_DATE - $1::int ORDER BY day`,
      [Math.min(370, Math.max(7, days))],
    )
    const map = new Map<string, { kind: string; id: number; name: string; days: Record<string, number> }>()
    for (const r of rows) {
      if (!allow(r.kind, r.server_id)) continue
      const k = `${r.kind}:${r.server_id}`
      const e = map.get(k) ?? { kind: r.kind, id: r.server_id, name: r.name, days: {} }
      e.name = r.name
      // Del host se mide el panel encendido sobre el día entero; de los demás,
      // el tiempo encendido sobre el día entero también (1440 min)
      e.days[r.day] = Math.round((r.kind === 'host' ? r.samples : r.online_min) / 1440 * 1000) / 10
      map.set(k, e)
    }
    return [...map.values()]
  }

  /** Ranking: promedio de CPU y RAM de hoy vs. los 7 días anteriores */
  async ranking(allow: (kind: string, id: number) => boolean) {
    const { rows } = await this.db.query<{
      kind: string; server_id: number; name: string
      t_min: number; t_cpu: number; t_ram: number; b_min: number; b_cpu: number; b_ram: number; players: number
    }>(
      `SELECT kind, server_id, max(name) AS name,
              sum(online_min) FILTER (WHERE day = CURRENT_DATE)::int AS t_min,
              sum(cpu_sum)    FILTER (WHERE day = CURRENT_DATE)::float AS t_cpu,
              sum(ram_sum)    FILTER (WHERE day = CURRENT_DATE)::float AS t_ram,
              sum(online_min) FILTER (WHERE day < CURRENT_DATE)::int AS b_min,
              sum(cpu_sum)    FILTER (WHERE day < CURRENT_DATE)::float AS b_cpu,
              sum(ram_sum)    FILTER (WHERE day < CURRENT_DATE)::float AS b_ram,
              max(players_max)::int AS players
         FROM server_daily
        WHERE day >= CURRENT_DATE - 7 AND kind <> 'host'
        GROUP BY kind, server_id`,
    )
    const out = rows.filter((r) => allow(r.kind, r.server_id)).map((r) => {
      const cpu = r.t_min ? r.t_cpu / r.t_min : null
      const ram = r.t_min ? r.t_ram / r.t_min : null
      const bCpu = r.b_min && r.b_min >= 120 ? r.b_cpu / r.b_min : null
      const bRam = r.b_min && r.b_min >= 120 ? r.b_ram / r.b_min : null
      return {
        kind: r.kind, id: r.server_id, name: r.name, onlineMinToday: r.t_min ?? 0,
        cpu: cpu == null ? null : Math.round(cpu * 10) / 10,
        ramMb: ram == null ? null : Math.round(ram),
        baselineCpu: bCpu == null ? null : Math.round(bCpu * 10) / 10,
        baselineRamMb: bRam == null ? null : Math.round(bRam),
        cpuSpike: cpu != null && bCpu != null && (r.t_min ?? 0) >= 30 && isSpike(cpu, bCpu, 'cpu'),
        ramSpike: ram != null && bRam != null && (r.t_min ?? 0) >= 30 && isSpike(ram, bRam, 'ram'),
        playersMax: r.players ?? 0,
      }
    })
    return out.sort((a, b) => (b.cpu ?? -1) - (a.cpu ?? -1) || (b.ramMb ?? -1) - (a.ramMb ?? -1))
  }

  private async checkSpikes() {
    const today = new Date().toISOString().slice(0, 10)
    for (const r of await this.ranking(() => true)) {
      const key = `${today}:${r.kind}:${r.id}`
      if (this.spikeSent.has(key) || (!r.cpuSpike && !r.ramSpike)) continue
      this.spikeSent.add(key)
      const what = r.cpuSpike
        ? `usa ${r.cpu}% de CPU hoy (lo normal es ${r.baselineCpu}%)`
        : `usa ${r.ramMb} MB de RAM hoy (lo normal es ${r.baselineRamMb} MB)`
      const link = r.kind === 'minecraft' ? `/minecraft/${r.id}` : r.kind === 'bot' ? `/bots/${r.id}` : `/${r.kind}?id=${r.id}`
      void this.alert?.('usage_spike', 'alert', `**${r.name}** ${what}. Puede tener un plugin, mod o código que se quedó pegado.`,
        { title: 'Gasta más que lo normal', link, game: r.kind as FleetKind, serverId: r.id })
    }
    if (this.spikeSent.size > 500) this.spikeSent.clear()
  }

  async disk(): Promise<DiskForecast> {
    const d = await getDiskUsage()
    const { rows } = await this.db.query<{ t: string; pct: number }>(
      `SELECT date_trunc('hour', ts) AS t, avg(disk_pct)::float AS pct
         FROM metrics_history WHERE ts > NOW() - INTERVAL '14 days' AND disk_pct IS NOT NULL
        GROUP BY 1 ORDER BY 1`,
    )
    const t0 = rows.length ? new Date(rows[0].t).getTime() : 0
    const pts = rows.map((r) => ({ day: (new Date(r.t).getTime() - t0) / 86_400_000, pct: r.pct }))
    const nowPct = d.percent || (rows.length ? rows[rows.length - 1].pct : 0)
    return {
      pct: nowPct, totalGb: d.total, usedGb: d.used,
      ...forecast(pts, nowPct, d.total),
      points: rows.filter((_, i) => i % 6 === 0 || i === rows.length - 1).map((r) => ({ t: r.t, pct: Math.round(r.pct * 10) / 10 })),
    }
  }

  async energySettings(): Promise<EnergySettings> {
    const { rows } = await this.db.query('SELECT value FROM panel_state WHERE key = $1', [ENERGY_KEY]).catch(() => ({ rows: [] as { value: string }[] }))
    try { return { ...DEFAULT_ENERGY, ...(rows[0] ? JSON.parse(rows[0].value) : {}) } } catch { return { ...DEFAULT_ENERGY } }
  }

  async saveEnergy(p: Partial<EnergySettings>): Promise<EnergySettings> {
    const bad = (m: string) => Object.assign(new Error(m), { statusCode: 400 })
    const cur = await this.energySettings()
    const num = (v: unknown, min: number, max: number, label: string) => {
      const n = Number(v)
      if (!Number.isFinite(n) || n < min || n > max) throw bad(`${label} debe estar entre ${min} y ${max}`)
      return n
    }
    const next: EnergySettings = {
      idleW: p.idleW !== undefined ? num(p.idleW, 1, 5000, 'El consumo en reposo') : cur.idleW,
      maxW: p.maxW !== undefined ? num(p.maxW, 1, 5000, 'El consumo máximo') : cur.maxW,
      price: p.price !== undefined ? num(p.price, 0, 100000, 'El precio del kWh') : cur.price,
      currency: p.currency !== undefined ? String(p.currency).trim().slice(0, 6) || '$' : cur.currency,
    }
    if (next.maxW < next.idleW) throw bad('El consumo máximo no puede ser menor que el de reposo')
    await this.db.query(
      `INSERT INTO panel_state (key, value) VALUES ($1, $2)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`, [ENERGY_KEY, JSON.stringify(next)],
    )
    return next
  }

  /** kWh por día (últimos 30) según la CPU de cada minuto */
  async energy() {
    const e = await this.energySettings()
    const { rows } = await this.db.query<{ day: string; kwh: number; minutes: number }>(
      `SELECT to_char(date_trunc('day', ts), 'YYYY-MM-DD') AS day,
              (sum($1::float + ($2::float - $1::float) * LEAST(100, GREATEST(0, coalesce(cpu, 0))) / 100) / 60 / 1000)::float AS kwh,
              count(*)::int AS minutes
         FROM metrics_history WHERE ts > NOW() - INTERVAL '30 days'
        GROUP BY 1 ORDER BY 1`,
      [e.idleW, e.maxW],
    )
    const days = rows.map((r) => ({ day: r.day, kwh: Math.round(r.kwh * 1000) / 1000, minutes: r.minutes }))
    const full = days.filter((d) => d.minutes >= 60)
    // Promedio por día "completo": extrapola a 24 h los días con datos
    const perDay = full.length ? full.reduce((a, d) => a + d.kwh * (1440 / d.minutes), 0) / full.length : 0
    const total = days.reduce((a, d) => a + d.kwh, 0)
    const month = perDay * 30
    return {
      settings: e,
      days,
      totalKwh: Math.round(total * 100) / 100,
      perDayKwh: Math.round(perDay * 100) / 100,
      monthKwh: Math.round(month * 10) / 10,
      monthCost: e.price ? Math.round(month * e.price * 100) / 100 : null,
      avgWatts: Math.round((perDay * 1000) / 24),
    }
  }
}
