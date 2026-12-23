// =========================================================
// MONITOR — Historial de métricas y alertas a Discord
// ---------------------------------------------------------
// - Cada 10 s toma una muestra (CPU, RAM, temperatura, red, disco).
// - Cada minuto guarda el promedio en metrics_history (30 días).
// - Si CPU/RAM/disco/temperatura pasan el umbral durante N minutos
//   seguidos, avisa a Discord (una vez) y avisa de nuevo al normalizarse.
// - Avisa al instante si un servidor de Minecraft o un bot se cae.
// =========================================================

import os from 'os'
import axios from 'axios'
import type { Pool } from 'pg'
import { inMaintenance } from '../utils/maintenance'
import { getCpuUsage, getCpuTemp, getDiskUsage, netRate, type NetState } from './system'
import type { MinecraftManager } from '../minecraft/MinecraftManager'
import type { BotManager } from '../bots/BotManager'
import type { TerrariaManager } from '../terraria/TerrariaManager'
import type { TeamSpeakManager } from '../teamspeak/TeamSpeakManager'
import { LiveFeed } from './liveFeed'

export interface MonitorSettings {
  enabled: boolean
  discordWebhook: string   // vacío = sin Discord (solo se registra en el panel)
  mention: string          // ej. "@here" o "<@123…>" (opcional)
  cpuPct: number
  ramPct: number
  diskPct: number
  tempC: number
  sustainMin: number       // minutos seguidos sobre el umbral antes de avisar
  mcCrash: boolean
  botCrash: boolean
  retentionDays: number
  // Avisos de cambios (services/changelog.ts)
  changelogEnabled: boolean  // commits nuevos al actualizar el panel
  activityEnabled: boolean   // cambios hechos desde el panel
  changelogWebhook: string   // vacío = usa el webhook de las alertas
  weeklySummary: boolean     // resumen de la semana los lunes en Discord
}

export const DEFAULT_SETTINGS: MonitorSettings = {
  enabled: true,
  discordWebhook: '',
  mention: '',
  cpuPct: 90,
  ramPct: 90,
  diskPct: 90,
  tempC: 85,
  sustainMin: 5,
  mcCrash: true,
  botCrash: true,
  retentionDays: 30,
  changelogEnabled: true,
  activityEnabled: true,
  changelogWebhook: '',
  weeklySummary: true,
}

const WEBHOOK_RE = /^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/

export function isValidWebhook(url: string): boolean {
  return url === '' || WEBHOOK_RE.test(url)
}

type Metric = 'cpu' | 'ram' | 'disk' | 'temp'
const METRIC_LABEL: Record<Metric, string> = { cpu: 'CPU', ram: 'RAM', disk: 'Disco', temp: 'Temperatura' }

interface Sample {
  cpu: number; ram_pct: number; ram_used_gb: number; temp: number | null
  rx_kbps: number; tx_kbps: number; load1: number
}

// Rangos del historial → tamaño del intervalo de agregación
export const RANGES: Record<string, { interval: string; bucketSec: number }> = {
  '1h':  { interval: '1 hour',   bucketSec: 60 },
  '6h':  { interval: '6 hours',  bucketSec: 5 * 60 },
  '24h': { interval: '24 hours', bucketSec: 10 * 60 },
  '7d':  { interval: '7 days',   bucketSec: 60 * 60 },
  '30d': { interval: '30 days',  bucketSec: 4 * 60 * 60 },
}

export interface AlertMeta {
  title?: string
  link?: string
  game?: 'minecraft' | 'terraria' | 'teamspeak' | 'bot'
  serverId?: number
}

const KIND_TITLE: Record<string, string> = {
  cpu: 'CPU alta', ram: 'RAM alta', disk: 'Disco casi lleno', temp: 'Temperatura alta',
  mc_crash: 'Minecraft se cayó', terraria_crash: 'Terraria se cayó', teamspeak_crash: 'TeamSpeak se cayó',
  bot_crash: 'Un bot se cayó', backup: 'Problema con los backups', usage_spike: 'Gasta más que lo normal', disk_health: 'Un disco está fallando', night_saver: 'Ahorro nocturno', power_schedule: 'Apagado programado', ram_limit: 'Se pasó de RAM', login_new: 'Inicio de sesión desde un lugar nuevo', mod_request: 'Nueva solicitud de mod',
}

export class MonitorService {
  /** Copia de cada aviso para la campanita (lo conecta index.ts) */
  notify: ((n: { kind: string; level: 'alert' | 'resolved' | 'info'; title: string; body: string; link: string | null; game: AlertMeta['game'] | null; serverId: number | null }) => unknown) | null = null

  private settings: MonitorSettings = { ...DEFAULT_SETTINGS }
  private samples: Sample[] = []
  private net: NetState = null
  private sampleTimer: NodeJS.Timeout | null = null
  private minuteTimer: NodeJS.Timeout | null = null
  private pruneTimer: NodeJS.Timeout | null = null
  private diskPct = 0
  // Minutos seguidos sobre el umbral y si ya se avisó
  private over: Record<Metric, { count: number; alerted: boolean; peak: number }> = {
    cpu: { count: 0, alerted: false, peak: 0 },
    ram: { count: 0, alerted: false, peak: 0 },
    disk: { count: 0, alerted: false, peak: 0 },
    temp: { count: 0, alerted: false, peak: 0 },
  }
  private botStatus = new Map<number, string>()
  private feedTimer: NodeJS.Timeout | null = null
  // Problemas y avisos en vivo para el panel (WS /api/events/live)
  readonly feed = new LiveFeed()

  constructor(
    private db: Pool,
    private mc: MinecraftManager,
    private bots: BotManager,
    private terraria: TerrariaManager,
    private teamspeak: TeamSpeakManager,
    private logger: { info: (m: string) => void; error: (m: string) => void },
  ) {}

  async start(): Promise<void> {
    await this.loadSettings()
    this.mc.onCrash = (id, code) => { void this.onMcCrash(id, code) }
    this.terraria.onCrash = (id, code) => { void this.onTerrariaCrash(id, code) }
    this.mc.onAutoRestartGaveUp = (id, n, min) => { void this.onGaveUp('minecraft', id, n, min) }
    this.terraria.onAutoRestartGaveUp = (id, n, min) => { void this.onGaveUp('terraria', id, n, min) }
    this.teamspeak.onCrash = (id, code) => { void this.onTeamSpeakCrash(id, code) }
    this.teamspeak.onAutoRestartGaveUp = (id, n, min) => { void this.onGaveUp('teamspeak', id, n, min) }
    this.net = netRate(null).state
    this.sampleTimer = setInterval(() => { void this.sample() }, 10_000)
    this.minuteTimer = setInterval(() => { void this.flushMinute() }, 60_000)
    this.pruneTimer = setInterval(() => { void this.prune() }, 60 * 60_000)
    this.feedTimer = setInterval(() => this.refreshFeed(), 3_000)
    void this.prune()
    this.logger.info('📈 Monitor de métricas iniciado')
  }

  stop(): void {
    for (const t of [this.sampleTimer, this.minuteTimer, this.pruneTimer, this.feedTimer]) if (t) clearInterval(t)
  }

  // ── Configuración ─────────────────────────────────────

  async loadSettings(): Promise<MonitorSettings> {
    const { rows } = await this.db.query<{ settings: Partial<MonitorSettings> }>(
      'SELECT settings FROM monitor_settings WHERE id = 1',
    )
    this.settings = { ...DEFAULT_SETTINGS, ...(rows[0]?.settings ?? {}) }
    return this.settings
  }

  getSettings(): MonitorSettings {
    return this.settings
  }

  async saveSettings(patch: Partial<MonitorSettings>): Promise<MonitorSettings> {
    const bad = (m: string) => Object.assign(new Error(m), { statusCode: 400 })
    const next: MonitorSettings = { ...this.settings }
    const num = (k: keyof MonitorSettings, min: number, max: number) => {
      if (patch[k] === undefined) return
      const v = Number(patch[k])
      if (!Number.isFinite(v) || v < min || v > max) throw bad(`${k} debe estar entre ${min} y ${max}`)
      ;(next as unknown as Record<string, number>)[k] = Math.round(v)
    }
    num('cpuPct', 10, 100); num('ramPct', 10, 100); num('diskPct', 10, 100)
    num('tempC', 40, 110); num('sustainMin', 1, 60); num('retentionDays', 1, 365)
    for (const k of ['enabled', 'mcCrash', 'botCrash', 'changelogEnabled', 'activityEnabled', 'weeklySummary'] as const) {
      if (patch[k] !== undefined) next[k] = !!patch[k]
    }
    if (patch.discordWebhook !== undefined) {
      const url = String(patch.discordWebhook).trim()
      if (!isValidWebhook(url)) throw bad('La URL del webhook de Discord no es válida')
      next.discordWebhook = url
    }
    if (patch.changelogWebhook !== undefined) {
      const url = String(patch.changelogWebhook).trim()
      if (!isValidWebhook(url)) throw bad('La URL del webhook de cambios no es válida')
      next.changelogWebhook = url
    }
    if (patch.mention !== undefined) {
      const m = String(patch.mention).trim().slice(0, 100)
      if (m && !/^(@here|@everyone|<@&?\d+>)( (@here|@everyone|<@&?\d+>))*$/.test(m)) {
        throw bad('La mención debe ser @here, @everyone, <@id> o <@&idRol>')
      }
      next.mention = m
    }
    await this.db.query(
      'UPDATE monitor_settings SET settings = $1, updated_at = NOW() WHERE id = 1',
      [JSON.stringify(next)],
    )
    this.settings = next
    return next
  }

  // ── Muestreo ──────────────────────────────────────────

  private async sample(): Promise<void> {
    try {
      const [cpu, temp] = await Promise.all([getCpuUsage(), getCpuTemp()])
      const total = os.totalmem()
      const used = total - os.freemem()
      const r = netRate(this.net)
      this.net = r.state
      this.samples.push({
        cpu,
        ram_pct: (used / total) * 100,
        ram_used_gb: used / 1024 ** 3,
        temp: temp ?? null,
        rx_kbps: r.rx * 1024,
        tx_kbps: r.tx * 1024,
        load1: os.loadavg()[0],
      })
    } catch (err) {
      this.logger.error(`Monitor: error tomando muestra: ${(err as Error).message}`)
    }
  }

  private async flushMinute(): Promise<void> {
    const batch = this.samples.splice(0)
    if (batch.length === 0) return
    const avg = (k: keyof Sample) => {
      const vals = batch.map((b) => b[k]).filter((v): v is number => v !== null)
      return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null
    }
    const cpuMax = Math.max(...batch.map((b) => b.cpu))
    try {
      this.diskPct = (await getDiskUsage()).percent
    } catch { /* deja el último valor */ }

    const mcStats = this.mc.memStats()
    const mcOnline = mcStats.filter((s) => s.status === 'online').length
    const mcPlayers = mcStats.reduce((a, s) => a + s.players, 0)

    const ts = new Date()
    ts.setSeconds(0, 0)
    const row = {
      cpu: avg('cpu') ?? 0, ram_pct: avg('ram_pct') ?? 0, temp: avg('temp'),
    }
    try {
      await this.db.query(
        `INSERT INTO metrics_history
           (ts, cpu, cpu_max, ram_pct, ram_used_gb, temp, rx_kbps, tx_kbps, disk_pct, load1, mc_online, mc_players)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
         ON CONFLICT (ts) DO NOTHING`,
        [ts, row.cpu, cpuMax, row.ram_pct, avg('ram_used_gb'), row.temp, avg('rx_kbps'), avg('tx_kbps'),
          this.diskPct, avg('load1'), mcOnline, mcPlayers],
      )
    } catch (err) {
      this.logger.error(`Monitor: no se pudo guardar el historial: ${(err as Error).message}`)
    }

    // Umbrales (con el promedio del minuto: un pico de 1 s no alerta)
    await this.checkThreshold('cpu', row.cpu, this.settings.cpuPct, '%')
    await this.checkThreshold('ram', row.ram_pct, this.settings.ramPct, '%')
    await this.checkThreshold('disk', this.diskPct, this.settings.diskPct, '%')
    if (row.temp !== null) await this.checkThreshold('temp', row.temp, this.tempLimit?.() ?? this.settings.tempC, '°C')

    this.checkBots()
  }

  private async checkThreshold(metric: Metric, value: number, limit: number, unit: string) {
    const st = this.over[metric]
    // El disco cambia lento: alerta en cuanto pasa el umbral
    const needed = metric === 'disk' ? 1 : this.settings.sustainMin
    if (value >= limit) {
      st.count++
      st.peak = Math.max(st.peak, value)
      if (st.count >= needed) {
        this.feed.set({ key: `system:${metric}`, kind: 'system', id: null, name: METRIC_LABEL[metric], status: 'high',
          detail: `${METRIC_LABEL[metric]} en ${value.toFixed(0)}${unit} (umbral ${limit}${unit})` })
      }
      if (!st.alerted && st.count >= needed) {
        st.alerted = true
        const extra = metric === 'disk' ? '' : ` durante ${st.count} min`
        await this.alert(metric, 'alert',
          `${METRIC_LABEL[metric]} en ${value.toFixed(0)}${unit}${extra} (umbral ${limit}${unit})`, { link: '/monitoring' })
      }
    } else if (value < limit - (metric === 'temp' ? 5 : 5)) {
      // Histeresis de 5 puntos para no alertar en bucle en el límite
      this.feed.clear(`system:${metric}`)
      if (st.alerted) {
        await this.alert(metric, 'resolved',
          `${METRIC_LABEL[metric]} volvió a la normalidad: ${value.toFixed(0)}${unit} (pico ${st.peak.toFixed(0)}${unit})`,
          { link: '/monitoring', title: `${METRIC_LABEL[metric]} normal otra vez` })
      }
      st.count = 0; st.alerted = false; st.peak = 0
    }
  }

  // Estado en vivo: bots caídos y servidores que volvieron a encender
  private refreshFeed(): void {
    try {
      const keep = new Set<string>()
      for (const b of this.bots.listBots()) {
        if (b.status !== 'crashed') continue
        keep.add(`bot:${b.id}`)
        this.feed.set({ kind: 'bot', id: b.id, name: b.name, status: 'crashed', detail: 'Bot caído o en crash-loop' })
      }
      this.feed.sync('bot', keep)
    } catch { /* BotManager no inicializado */ }
    const games = [['minecraft', this.mc], ['terraria', this.terraria], ['teamspeak', this.teamspeak]] as const
    for (const [kind, mgr] of games) {
      for (const st of mgr.memStats()) {
        if ((st.status === 'online' || st.status === 'starting') && this.feed.has(`${kind}:${st.id}`)) {
          this.feed.clear(`${kind}:${st.id}`)
        }
      }
    }
  }

  private checkBots(): void {
    try {
      for (const b of this.bots.listBots()) {
        const prev = this.botStatus.get(b.id)
        this.botStatus.set(b.id, b.status)
        if (prev && prev !== 'crashed' && b.status === 'crashed' && this.settings.botCrash) {
          void this.alert('bot_crash', 'alert', `El bot **${b.name}** se cayó y no pudo reiniciarse solo`, { link: `/bots/${b.id}`, game: 'bot', serverId: b.id })
        }
      }
    } catch { /* BotManager no inicializado */ }
  }

  // Un bot pasó su límite de memoria (desde BotManager.onMemory)
  /** Problemas con los backups (verificación o copia fuera de casa) */
  backupProblem(message: string): void {
    this.feed.event({ kind: 'system', id: null, name: 'Backups', level: 'alert', message: message.replace(/\*\*/g, '') })
    void this.alert('backup', 'alert', message, { link: '/settings' })
  }

  botMemory(id: number, info: { name: string; usedMb: number; limitMb: number; stopped: boolean }): void {
    this.feed.event({ kind: 'bot', id, name: info.name, level: info.stopped ? 'alert' : 'info',
      message: info.stopped
        ? `Pasó su límite de ${info.limitMb} MB 3 veces seguidas y quedó apagado`
        : `Usaba ${info.usedMb} MB (límite ${info.limitMb} MB): se reinició` })
    if (info.stopped && this.settings.botCrash) {
      void this.alert('bot_crash', 'alert',
        `El bot **${info.name}** pasó su límite de ${info.limitMb} MB 3 veces en 10 minutos y se dejó apagado. Puede tener una fuga de memoria.`,
        { link: `/bots/${id}`, game: 'bot', serverId: id })
    }
  }

  private async onMcCrash(id: number, code: number | string | null): Promise<void> {
    const row = await this.mc.getInstance(id).catch(() => null)
    this.feed.event({ kind: 'minecraft', id, name: row?.name ?? `#${id}`, level: 'alert',
      message: `Se cayó${row?.auto_restart ? ': se vuelve a encender solo' : ''}` })
    if (!this.settings.mcCrash) return
    await this.alert('mc_crash', 'alert',
      `El servidor de Minecraft **${row?.name ?? `#${id}`}** se cayó (${typeof code === 'string' ? `señal ${code}` : `código ${code ?? '?'}`}). ` +
      (row?.auto_restart ? 'Se intentará encender solo.' : 'Revisa la consola.'),
      { link: `/minecraft/${id}`, game: 'minecraft', serverId: id })
  }

  private async onGaveUp(game: 'minecraft' | 'terraria' | 'teamspeak', id: number, crashes: number, windowMin: number): Promise<void> {
    const row = game === 'minecraft'
      ? await this.mc.getInstance(id).catch(() => null)
      : game === 'terraria'
        ? await this.terraria.get(id).catch(() => null)
        : await this.teamspeak.get(id).catch(() => null)
    const label = game === 'minecraft' ? 'Minecraft' : game === 'terraria' ? 'Terraria' : 'TeamSpeak'
    this.feed.set({ kind: game, id, name: row?.name ?? `#${id}`, status: 'gave_up',
      detail: `Se cayó ${crashes} veces en ${windowMin} min y quedó apagado` })
    await this.alert(`${game === 'minecraft' ? 'mc' : game}_crash`, 'alert',
      `El servidor de ${label} **${row?.name ?? `#${id}`}** se cayó ${crashes} veces en ${windowMin} min. ` +
      'Se dejó apagado: revisa la consola antes de encenderlo de nuevo.',
      { link: game === 'minecraft' ? `/minecraft/${id}` : `/${game}?id=${id}`, game, serverId: id })
  }

  private async onTerrariaCrash(id: number, code: number | string | null): Promise<void> {
    const row = await this.terraria.get(id).catch(() => null)
    this.feed.event({ kind: 'terraria', id, name: row?.name ?? `#${id}`, level: 'alert',
      message: `Se cayó${row?.auto_restart ? ': se vuelve a encender solo' : ''}` })
    if (!this.settings.mcCrash) return
    await this.alert('terraria_crash', 'alert',
      `El servidor de Terraria **${row?.name ?? `#${id}`}** se cayó (${typeof code === 'string' ? `señal ${code}` : `código ${code ?? '?'}`}).` +
      (row?.auto_restart ? ' Se intentará encender solo.' : ''),
      { link: `/terraria?id=${id}`, game: 'terraria', serverId: id })
  }

  private async onTeamSpeakCrash(id: number, code: number | string | null): Promise<void> {
    const row = await this.teamspeak.get(id).catch(() => null)
    this.feed.event({ kind: 'teamspeak', id, name: row?.name ?? `#${id}`, level: 'alert',
      message: `Se cayó${row?.auto_restart ? ': se vuelve a encender solo' : ''}` })
    if (!this.settings.mcCrash) return
    await this.alert('teamspeak_crash', 'alert',
      `El servidor de TeamSpeak **${row?.name ?? `#${id}`}** se cayó (${typeof code === 'string' ? `señal ${code}` : `código ${code ?? '?'}`}).` +
      (row?.auto_restart ? ' Se intentará encender solo.' : ''),
      { link: `/teamspeak?id=${id}`, game: 'teamspeak', serverId: id })
  }

  // ── Envío ─────────────────────────────────────────────

  /** Umbral de temperatura de ahora (lo pone el modo noche); null = el normal */
  tempLimit: (() => number | null) | null = null

  async alert(kind: string, level: 'alert' | 'resolved' | 'info', message: string, meta: AlertMeta = {}): Promise<boolean> {
    // En mantenimiento no se avisa nada (ni campanita ni Discord)
    if (kind !== 'test' && inMaintenance()) return false
    // La campanita del panel recibe el aviso aunque Discord esté apagado
    if (kind !== 'test' && this.notify) {
      void this.notify({
        kind, level, title: meta.title ?? KIND_TITLE[kind] ?? (level === 'resolved' ? 'Resuelto' : 'Aviso'),
        body: message, link: meta.link ?? null, game: meta.game ?? null, serverId: meta.serverId ?? null,
      })
    }
    if (!this.settings.enabled && kind !== 'test') return false
    let delivered = false
    const url = this.settings.discordWebhook
    if (url) {
      const color = level === 'alert' ? 0xef4444 : level === 'resolved' ? 0x22c55e : 0x3b82f6
      const title = level === 'alert' ? '⚠️ Alerta' : level === 'resolved' ? '✅ Resuelto' : 'ℹ️ Aviso'
      try {
        await axios.post(url, {
          username: 'Quesito Hosting',
          content: level === 'alert' && this.settings.mention ? this.settings.mention : undefined,
          allowed_mentions: { parse: ['everyone', 'users', 'roles'] },
          embeds: [{
            title,
            description: message,
            color,
            footer: { text: os.hostname() },
            timestamp: new Date().toISOString(),
          }],
        }, { timeout: 10_000 })
        delivered = true
      } catch (err) {
        this.logger.error(`Monitor: no se pudo enviar a Discord: ${(err as Error).message}`)
      }
    }
    await this.db.query(
      'INSERT INTO monitor_alerts (kind, level, message, delivered) VALUES ($1,$2,$3,$4)',
      [kind, level, message, delivered],
    ).catch(() => {})
    return delivered
  }

  // ── Consultas ─────────────────────────────────────────

  async history(range: string) {
    const r = RANGES[range] ?? RANGES['24h']
    const { rows } = await this.db.query(
      `SELECT to_timestamp(floor(extract(epoch FROM ts) / $2) * $2) AS t,
              round(avg(cpu)::numeric, 1)::float         AS cpu,
              round(max(cpu_max)::numeric, 1)::float     AS cpu_max,
              round(avg(ram_pct)::numeric, 1)::float     AS ram_pct,
              round(avg(ram_used_gb)::numeric, 2)::float AS ram_used_gb,
              round(avg(temp)::numeric, 1)::float        AS temp,
              round(avg(rx_kbps)::numeric, 1)::float     AS rx_kbps,
              round(avg(tx_kbps)::numeric, 1)::float     AS tx_kbps,
              round(avg(disk_pct)::numeric, 1)::float    AS disk_pct,
              round(avg(load1)::numeric, 2)::float       AS load1,
              max(mc_online)                             AS mc_online,
              max(mc_players)                            AS mc_players
         FROM metrics_history
        WHERE ts > NOW() - $1::interval
        GROUP BY 1 ORDER BY 1`,
      [r.interval, r.bucketSec],
    )
    return { range: RANGES[range] ? range : '24h', bucketSec: r.bucketSec, points: rows }
  }

  async alerts(limit = 50) {
    const { rows } = await this.db.query(
      'SELECT * FROM monitor_alerts ORDER BY ts DESC LIMIT $1', [Math.min(200, limit)],
    )
    return rows
  }

  private async prune(): Promise<void> {
    await this.db.query(
      `DELETE FROM metrics_history WHERE ts < NOW() - ($1 || ' days')::interval`,
      [String(this.settings.retentionDays)],
    ).catch(() => {})
    await this.db.query(`DELETE FROM monitor_alerts WHERE ts < NOW() - interval '90 days'`).catch(() => {})
  }
}
