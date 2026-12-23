// =========================================================
// RESUMEN SEMANAL — Los lunes a las 9:00 (hora del servidor)
// manda a Discord y a la campanita cómo estuvo la semana:
// cuánto tiempo estuvo encendido, uso de CPU/RAM/disco,
// caídas, backups hechos y el pico de jugadores.
// =========================================================

import os from 'os'
import axios from 'axios'
import type { Pool } from 'pg'
import type { MonitorService } from './monitor'
import type { NotifyInput } from './notifications'

const STATE_KEY = 'weekly_summary_last'
const SEND_DAY = 1      // lunes
const SEND_HOUR = 9

export interface WeeklyStats {
  minutes: number           // minutos con datos (el panel estaba encendido)
  uptimePct: number
  cpuAvg: number | null; cpuMax: number | null
  ramAvg: number | null; ramMax: number | null
  tempMax: number | null
  diskStart: number | null; diskEnd: number | null
  playersMax: number
  alerts: { kind: string; n: number }[]
  backups: { n: number; bytes: number }
}

const KIND_LABEL: Record<string, string> = {
  cpu: 'CPU alta', ram: 'RAM alta', disk: 'disco casi lleno', temp: 'temperatura alta',
  mc_crash: 'caídas de Minecraft', terraria_crash: 'caídas de Terraria', teamspeak_crash: 'caídas de TeamSpeak',
  bot_crash: 'caídas de bots', backup: 'problemas con backups', usage_spike: 'consumos raros', disk_health: 'problemas de disco', login_new: 'inicios de sesión nuevos', mod_request: 'solicitudes de mods',
}

/** Fecha local YYYY-MM-DD (para saber si ya se mandó esta semana) */
export function localDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** ¿Toca mandar el resumen ahora? (lunes desde las 9:00, una vez) */
export function isDue(now: Date, last: string | null): boolean {
  return now.getDay() === SEND_DAY && now.getHours() >= SEND_HOUR && last !== localDay(now)
}

const fmtGb = (b: number) => (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1024 ** 2))} MB`)
const pct = (v: number | null) => (v == null ? '—' : `${Math.round(v)}%`)

/** Texto del resumen (en formato de Discord) */
export function summaryText(s: WeeklyStats): { lines: string[]; title: string } {
  const lines: string[] = []
  lines.push(`🟢 **Encendido:** ${s.uptimePct.toFixed(1)}% del tiempo`)
  lines.push(`🧠 **CPU:** promedio ${pct(s.cpuAvg)} · pico ${pct(s.cpuMax)}`)
  lines.push(`💾 **RAM:** promedio ${pct(s.ramAvg)} · pico ${pct(s.ramMax)}`)
  if (s.tempMax != null) lines.push(`🌡️ **Temperatura máxima:** ${Math.round(s.tempMax)}°C`)
  if (s.diskEnd != null) {
    const diff = s.diskStart != null ? s.diskEnd - s.diskStart : 0
    const trend = Math.abs(diff) < 0.5 ? 'sin cambios' : diff > 0 ? `+${diff.toFixed(1)} puntos` : `${diff.toFixed(1)} puntos`
    lines.push(`🗄️ **Disco:** ${pct(s.diskEnd)} usado (${trend} en la semana)`)
  }
  lines.push(`🎮 **Pico de jugadores en Minecraft:** ${s.playersMax}`)
  lines.push(`📦 **Backups:** ${s.backups.n}${s.backups.n ? ` (${fmtGb(s.backups.bytes)})` : ''}`)
  const total = s.alerts.reduce((a, x) => a + x.n, 0)
  if (total === 0) lines.push('✅ **Sin problemas** en toda la semana')
  else lines.push(`⚠️ **Avisos:** ${s.alerts.map((a) => `${a.n} ${KIND_LABEL[a.kind] ?? a.kind}`).join(', ')}`)
  const title = total === 0 ? 'Resumen de la semana: todo en orden' : `Resumen de la semana: ${total} aviso${total === 1 ? '' : 's'}`
  return { lines, title }
}

export class WeeklySummary {
  private timer: NodeJS.Timeout | null = null
  notify: ((n: NotifyInput) => unknown) | null = null

  constructor(
    private db: Pool,
    private monitor: MonitorService,
    private logger: { info: (m: string) => void; error: (m: string) => void },
  ) {}

  start() {
    this.timer = setInterval(() => { void this.tick() }, 15 * 60_000)
    this.timer.unref()
    setTimeout(() => { void this.tick() }, 60_000).unref()
  }

  stop() { if (this.timer) clearInterval(this.timer) }

  private async tick() {
    if (!this.monitor.getSettings().weeklySummary) return
    const { rows } = await this.db.query('SELECT value FROM panel_state WHERE key = $1', [STATE_KEY]).catch(() => ({ rows: [] as { value: string }[] }))
    const now = new Date()
    if (!isDue(now, rows[0]?.value ?? null)) return
    await this.db.query(
      `INSERT INTO panel_state (key, value) VALUES ($1, $2)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`, [STATE_KEY, localDay(now)],
    ).catch(() => {})
    await this.send().catch((e) => this.logger.error(`Resumen semanal: ${(e as Error).message}`))
  }

  async stats(): Promise<WeeklyStats> {
    const m = await this.db.query(
      `SELECT count(*)::int AS minutes,
              avg(cpu)::float AS cpu_avg, max(cpu_max)::float AS cpu_max,
              avg(ram_pct)::float AS ram_avg, max(ram_pct)::float AS ram_max,
              max(temp)::float AS temp_max, coalesce(max(mc_players), 0)::int AS players_max,
              (SELECT disk_pct::float FROM metrics_history WHERE ts > NOW() - INTERVAL '7 days' ORDER BY ts ASC LIMIT 1) AS disk_start,
              (SELECT disk_pct::float FROM metrics_history ORDER BY ts DESC LIMIT 1) AS disk_end
         FROM metrics_history WHERE ts > NOW() - INTERVAL '7 days'`,
    )
    const a = await this.db.query<{ kind: string; n: number }>(
      `SELECT kind, count(*)::int AS n FROM monitor_alerts
        WHERE ts > NOW() - INTERVAL '7 days' AND level = 'alert' AND kind <> 'test'
        GROUP BY kind ORDER BY n DESC`,
    )
    let n = 0; let bytes = 0
    for (const t of ['minecraft_backups', 'terraria_backups', 'teamspeak_backups', 'bot_backups']) {
      const r = await this.db.query(
        `SELECT count(*)::int AS n, coalesce(sum(size_bytes), 0)::float AS b FROM ${t} WHERE created_at > NOW() - INTERVAL '7 days'`,
      ).catch(() => null)
      if (r) { n += r.rows[0].n; bytes += r.rows[0].b }
    }
    const r = m.rows[0]
    return {
      minutes: r.minutes,
      uptimePct: Math.min(100, (r.minutes / (7 * 24 * 60)) * 100),
      cpuAvg: r.cpu_avg, cpuMax: r.cpu_max, ramAvg: r.ram_avg, ramMax: r.ram_max, tempMax: r.temp_max,
      diskStart: r.disk_start, diskEnd: r.disk_end, playersMax: r.players_max,
      alerts: a.rows, backups: { n, bytes },
    }
  }

  /** Arma y manda el resumen. Devuelve si llegó a Discord */
  async send(): Promise<{ discord: boolean; title: string; lines: string[] }> {
    const { lines, title } = summaryText(await this.stats())
    void this.notify?.({ kind: 'weekly', level: 'info', title, body: lines.join('\n'), link: '/monitoring' })
    const s = this.monitor.getSettings()
    const url = s.changelogWebhook || s.discordWebhook
    let discord = false
    if (url) {
      try {
        await axios.post(url, {
          username: 'Quesito Hosting',
          allowed_mentions: { parse: [] },
          embeds: [{
            title: `📊 ${title}`, description: lines.join('\n'), color: 0xf59e0b,
            footer: { text: `${os.hostname()} · últimos 7 días` }, timestamp: new Date().toISOString(),
          }],
        }, { timeout: 10_000 })
        discord = true
      } catch (e) { this.logger.error(`Resumen semanal: Discord no lo aceptó (${(e as Error).message})`) }
    }
    this.logger.info('📊 Resumen semanal enviado')
    return { discord, title, lines }
  }
}
