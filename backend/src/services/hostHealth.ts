// =========================================================
// SALUD DEL EQUIPO — Velocidad de internet, salud de los
// discos (SMART) y actualizaciones del sistema.
//   · Velocidad: contra speed.cloudflare.com, cada día a la
//     hora elegida (o a mano). Se guarda el historial.
//   · Discos: smartctl (paquete smartmontools). Un chequeo al
//     día; si un disco empieza a fallar, avisa.
//   · Actualizaciones: apt / pacman / dnf por el helper, sin
//     tocar los archivos de configuración que cambiaste.
// =========================================================

import { execFile, spawn } from 'child_process'
import path from 'path'
import fs from 'fs'
import os from 'os'
import type { Pool } from 'pg'
import { HELPER, isRoot } from '../utils/privileged'

const SPEED_URL = 'https://speed.cloudflare.com'
const SETTINGS_KEY = 'host_health_settings'
const REPO_HELPER = path.resolve(process.cwd(), '..', 'deploy', 'sin-root', 'quesito-helper')

export interface HealthSettings { speedtest: 'off' | 'daily' | '6h'; speedHour: number; smartDaily: boolean }
export const DEFAULT_HEALTH: HealthSettings = { speedtest: 'daily', speedHour: 4, smartDaily: true }

// ── Ejecutar como root (directo si el panel ya es root) ──

function privCmd(args: string[]): [string, string[]] {
  return isRoot() ? ['bash', [REPO_HELPER, ...args]] : ['sudo', ['-n', HELPER, ...args]]
}

export function priv(args: string[], timeout = 60_000): Promise<string> {
  const [cmd, a] = privCmd(args)
  return new Promise((resolve, reject) => {
    execFile(cmd, a, { timeout, maxBuffer: 16 * 1024 * 1024, encoding: 'utf8' }, (err, stdout, stderr) => {
      if (err && !stdout) {
        const msg = (stderr || '').trim() || err.message
        if (/a password is required|no tty present|not allowed/i.test(msg)) {
          return reject(new Error('El panel no tiene permiso para esto. Corre la actualización del panel para instalar el helper nuevo.'))
        }
        return reject(new Error(msg.replace(/^quesito-helper:\s*/, '').split('\n').slice(-2).join(' ')))
      }
      resolve(stdout)
    })
  })
}

// ── Discos (SMART) ────────────────────────────────────────

export interface DiskHealth {
  device: string; model: string; serialTail: string; sizeGb: number | null; type: 'SSD' | 'HDD' | 'NVMe' | '?'
  passed: boolean | null; tempC: number | null; powerOnHours: number | null; powerCycles: number | null
  reallocated: number | null; pending: number | null; uncorrectable: number | null
  wearPct: number | null; mediaErrors: number | null; spare: number | null
  verdict: 'ok' | 'warn' | 'bad' | 'unknown'; reasons: string[]; error?: string
}

type SmartJson = {
  smartctl?: { messages?: { string: string; severity?: string }[] }
  device?: { name?: string; protocol?: string }
  model_name?: string; serial_number?: string
  user_capacity?: { bytes?: number }
  rotation_rate?: number
  smart_status?: { passed?: boolean }
  temperature?: { current?: number }
  power_on_time?: { hours?: number }
  power_cycle_count?: number
  ata_smart_attributes?: { table?: { id: number; raw?: { value?: number } }[] }
  nvme_smart_health_information_log?: { percentage_used?: number; media_errors?: number; available_spare?: number; critical_warning?: number }
}

/** Lee el JSON de smartctl y dice en simple cómo está el disco */
export function parseSmart(device: string, j: SmartJson): DiskHealth {
  const attr = (id: number) => j.ata_smart_attributes?.table?.find((a) => a.id === id)?.raw?.value ?? null
  const nv = j.nvme_smart_health_information_log
  const isNvme = j.device?.protocol === 'NVMe' || !!nv
  const d: DiskHealth = {
    device,
    model: j.model_name ?? 'Disco',
    serialTail: j.serial_number ? j.serial_number.slice(-4) : '',
    sizeGb: j.user_capacity?.bytes ? Math.round(j.user_capacity.bytes / 1e9) : null,
    type: isNvme ? 'NVMe' : j.rotation_rate === 0 ? 'SSD' : j.rotation_rate ? 'HDD' : '?',
    passed: j.smart_status?.passed ?? null,
    tempC: j.temperature?.current ?? null,
    powerOnHours: j.power_on_time?.hours ?? null,
    powerCycles: j.power_cycle_count ?? null,
    reallocated: attr(5), pending: attr(197), uncorrectable: attr(198),
    wearPct: nv?.percentage_used ?? null, mediaErrors: nv?.media_errors ?? null, spare: nv?.available_spare ?? null,
    verdict: 'ok', reasons: [],
  }
  const err = j.smartctl?.messages?.find((m) => m.severity === 'error')
  if (d.passed === null && err) {
    return { ...d, verdict: 'unknown', error: err.string, reasons: ['No se pudo leer la salud de este disco (puede ser un disco virtual o un adaptador USB).'] }
  }
  const bad: string[] = []; const warn: string[] = []
  if (d.passed === false) bad.push('El propio disco dice que está fallando: copia tus datos y cámbialo pronto.')
  if ((d.pending ?? 0) > 0) bad.push(`Tiene ${d.pending} sectores que no se pueden leer bien.`)
  if ((d.uncorrectable ?? 0) > 0) bad.push(`Tiene ${d.uncorrectable} sectores dañados sin arreglo.`)
  if ((d.reallocated ?? 0) > 0) warn.push(`Ya reemplazó ${d.reallocated} sectores dañados: vigílalo.`)
  if ((d.mediaErrors ?? 0) > 0) warn.push(`Registró ${d.mediaErrors} errores de lectura/escritura.`)
  if (d.wearPct != null && d.wearPct >= 90) bad.push(`Está gastado al ${d.wearPct}%: le queda poca vida.`)
  else if (d.wearPct != null && d.wearPct >= 70) warn.push(`Está gastado al ${d.wearPct}%.`)
  if (d.spare != null && d.spare < 10) bad.push(`Le queda ${d.spare}% de reserva.`)
  if (d.tempC != null && d.tempC >= 60) warn.push(`Está caliente: ${d.tempC}°C.`)
  d.reasons = [...bad, ...warn]
  d.verdict = bad.length ? 'bad' : warn.length ? 'warn' : d.passed === null ? 'unknown' : 'ok'
  if (!d.reasons.length) d.reasons = [d.verdict === 'ok' ? 'Todo bien.' : 'Sin datos de salud.']
  return d
}

// ── Actualizaciones ───────────────────────────────────────

export interface UpdatePkg { name: string; current: string; next: string }

export function parseUpdates(out: string): UpdatePkg[] {
  return out.split('\n').map((l) => l.trim()).filter((l) => l.includes('|')).map((l) => {
    const [name, current, next] = l.split('|')
    return { name, current: current ?? '', next: next ?? '' }
  }).filter((p) => /^[A-Za-z0-9][A-Za-z0-9.+_:@-]*$/.test(p.name))
}

// ── Velocidad ─────────────────────────────────────────────

export interface SpeedResult { pingMs: number | null; downMbps: number | null; upMbps: number | null; error?: string }

async function timed<T>(fn: () => Promise<T>): Promise<{ ms: number; value: T }> {
  const t = performance.now()
  const value = await fn()
  return { ms: performance.now() - t, value }
}

export async function runSpeedtest(opts: { downBytes?: number; upBytes?: number } = {}): Promise<SpeedResult> {
  const down = opts.downBytes ?? 25_000_000
  const up = opts.upBytes ?? 8_000_000
  const sig = () => AbortSignal.timeout(60_000)
  try {
    const pings: number[] = []
    for (let i = 0; i < 6; i++) {
      const r = await timed(async () => { const res = await fetch(`${SPEED_URL}/__down?bytes=0`, { signal: sig() }); await res.arrayBuffer() })
      if (i > 0) pings.push(r.ms) // la primera abre la conexión
    }
    pings.sort((a, b) => a - b)
    const pingMs = Math.round(pings[Math.floor(pings.length / 2)] * 10) / 10
    const d = await timed(async () => {
      const res = await fetch(`${SPEED_URL}/__down?bytes=${down}`, { signal: sig() })
      if (!res.ok) throw new Error(`descarga: HTTP ${res.status}`)
      return (await res.arrayBuffer()).byteLength
    })
    const u = await timed(async () => {
      const res = await fetch(`${SPEED_URL}/__up`, { method: 'POST', body: new Uint8Array(up), headers: { 'content-type': 'application/octet-stream' }, signal: sig() })
      if (!res.ok) throw new Error(`subida: HTTP ${res.status}`)
      await res.arrayBuffer()
      return up
    })
    const mbps = (bytes: number, ms: number) => Math.round(((bytes * 8) / (ms / 1000) / 1e6) * 10) / 10
    return { pingMs, downMbps: mbps(d.value, d.ms), upMbps: mbps(u.value, u.ms) }
  } catch (e) {
    return { pingMs: null, downMbps: null, upMbps: null, error: (e as Error).message }
  }
}

// ── Servicio ──────────────────────────────────────────────

type Alert = (kind: string, level: 'alert', message: string, meta: { title: string; link: string }) => unknown

interface UpdateJob { running: boolean; startedAt: number; finishedAt: number | null; ok: boolean | null; log: string[]; reboot: boolean; freedMb?: number }

// Borra las cachés del usuario del panel (descargas de npm/pip, compilaciones):
// se vuelven a generar solas cuando hacen falta. Devuelve los MB liberados.
export function cleanOwnCaches(home = os.homedir(), appDir = path.resolve(process.cwd(), '..')): number {
  const free = () => { try { const st = fs.statfsSync('/'); return st.bavail * st.bsize } catch { return 0 } }
  const before = free()
  const dirs = [
    path.join(home, '.npm', '_cacache'), path.join(home, '.cache', 'pip'), path.join(home, '.cache', 'node-gyp'),
    path.join(appDir, 'backend', 'node_modules', '.cache'),
    path.join(appDir, 'frontend', 'node_modules', '.cache'), path.join(appDir, 'frontend', 'node_modules', '.vite'),
  ]
  for (const d of dirs) { try { fs.rmSync(d, { recursive: true, force: true }) } catch { /* sin permiso o en uso */ } }
  return Math.max(0, Math.round((free() - before) / 1024 / 1024))
}

export class HostHealth {
  private timer: NodeJS.Timeout | null = null
  private speedRunning = false
  private lastSmart: { at: number; disks: DiskHealth[]; installed: boolean; error?: string } | null = null
  private smartAlerted = new Set<string>()
  job: UpdateJob | null = null
  alert: Alert | null = null

  constructor(private db: Pool, private logger: { info: (m: string) => void; error: (m: string) => void }) {}

  start() {
    this.timer = setInterval(() => { void this.tick() }, 10 * 60_000)
    this.timer.unref()
  }
  stop() { if (this.timer) clearInterval(this.timer) }

  async settings(): Promise<HealthSettings> {
    const { rows } = await this.db.query('SELECT value FROM panel_state WHERE key = $1', [SETTINGS_KEY]).catch(() => ({ rows: [] as { value: string }[] }))
    try { return { ...DEFAULT_HEALTH, ...(rows[0] ? JSON.parse(rows[0].value) : {}) } } catch { return { ...DEFAULT_HEALTH } }
  }

  async saveSettings(p: Partial<HealthSettings>): Promise<HealthSettings> {
    const cur = await this.settings()
    const next: HealthSettings = {
      speedtest: p.speedtest && ['off', 'daily', '6h'].includes(p.speedtest) ? p.speedtest : cur.speedtest,
      speedHour: p.speedHour !== undefined && Number.isInteger(Number(p.speedHour)) && Number(p.speedHour) >= 0 && Number(p.speedHour) <= 23 ? Number(p.speedHour) : cur.speedHour,
      smartDaily: p.smartDaily !== undefined ? !!p.smartDaily : cur.smartDaily,
    }
    await this.db.query(
      `INSERT INTO panel_state (key, value) VALUES ($1, $2)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`, [SETTINGS_KEY, JSON.stringify(next)])
    return next
  }

  private async tick() {
    const s = await this.settings()
    const now = new Date()
    if (s.speedtest !== 'off') {
      const { rows } = await this.db.query<{ ts: string }>('SELECT ts FROM speedtests ORDER BY ts DESC LIMIT 1').catch(() => ({ rows: [] as { ts: string }[] }))
      const last = rows[0] ? new Date(rows[0].ts).getTime() : 0
      const due = s.speedtest === '6h'
        ? now.getTime() - last >= 6 * 3600_000 - 5 * 60_000
        : now.getHours() === s.speedHour && now.getTime() - last >= 20 * 3600_000
      if (due) await this.speedtest('scheduled').catch(() => {})
    }
    if (s.smartDaily && (!this.lastSmart || now.getTime() - this.lastSmart.at >= 24 * 3600_000)) {
      await this.smart(true).catch(() => {})
    }
  }

  async speedtest(source: 'manual' | 'scheduled'): Promise<SpeedResult & { ts: string }> {
    if (this.speedRunning) throw Object.assign(new Error('Ya hay una prueba de velocidad en curso'), { statusCode: 409 })
    this.speedRunning = true
    try {
      const r = await runSpeedtest()
      const { rows } = await this.db.query<{ ts: string }>(
        'INSERT INTO speedtests (ping_ms, down_mbps, up_mbps, source, error) VALUES ($1,$2,$3,$4,$5) RETURNING ts',
        [r.pingMs, r.downMbps, r.upMbps, source, r.error ?? null],
      )
      this.logger.info(`🌐 Velocidad: ↓${r.downMbps ?? '?'} ↑${r.upMbps ?? '?'} Mbps, ${r.pingMs ?? '?'} ms`)
      return { ...r, ts: rows[0].ts }
    } finally { this.speedRunning = false }
  }

  async speedHistory(days = 30) {
    const { rows } = await this.db.query(
      `SELECT ts, ping_ms, down_mbps, up_mbps, source, error FROM speedtests
        WHERE ts > NOW() - ($1 || ' days')::interval ORDER BY ts`, [String(Math.min(365, Math.max(1, days)))],
    )
    return { running: this.speedRunning, items: rows }
  }

  /** Salud de todos los discos (y aviso si alguno empeora) */
  async smart(notify = false): Promise<{ installed: boolean; disks: DiskHealth[]; error?: string; checkedAt: number }> {
    let scan: { devices?: { name: string; type?: string }[] }
    try {
      scan = JSON.parse(await priv(['smart', 'scan'], 30_000))
    } catch (e) {
      const msg = (e as Error).message
      const installed = !/no está instalado/.test(msg)
      this.lastSmart = { at: Date.now(), disks: [], installed, error: installed ? msg : undefined }
      return { installed, disks: [], error: this.lastSmart.error, checkedAt: this.lastSmart.at }
    }
    const disks: DiskHealth[] = []
    for (const dev of scan.devices ?? []) {
      if (!/^\/dev\/[a-z0-9]+$/.test(dev.name)) continue
      try {
        disks.push(parseSmart(dev.name, JSON.parse(await priv(['smart', 'info', dev.name], 60_000))))
      } catch (e) {
        disks.push({ ...parseSmart(dev.name, {}), verdict: 'unknown', error: (e as Error).message, reasons: ['No se pudo leer este disco.'] })
      }
    }
    this.lastSmart = { at: Date.now(), disks, installed: true }
    if (notify) {
      for (const d of disks.filter((x) => x.verdict === 'bad')) {
        const key = `${d.device}:${d.reasons.join('|')}`
        if (this.smartAlerted.has(key)) continue
        this.smartAlerted.add(key)
        void this.alert?.('disk_health', 'alert', `El disco **${d.model}** (${d.device}) tiene problemas: ${d.reasons.join(' ')}`,
          { title: 'Un disco está fallando', link: '/equipo' })
      }
    }
    return { installed: true, disks, checkedAt: this.lastSmart.at }
  }

  cachedSmart() { return this.lastSmart }

  async listUpdates(): Promise<{ manager: string; packages: UpdatePkg[] }> {
    const out = await priv(['updates', 'list'], 5 * 60_000)
    return { manager: 'sistema', packages: parseUpdates(out) }
  }

  /** Instala las actualizaciones en segundo plano; el progreso queda en `job` */
  applyUpdates(): UpdateJob {
    if (this.job?.running) throw Object.assign(new Error('Ya se están instalando actualizaciones'), { statusCode: 409 })
    const job: UpdateJob = { running: true, startedAt: Date.now(), finishedAt: null, ok: null, log: [], reboot: false }
    this.job = job
    const [cmd, args] = privCmd(['updates', 'apply'])
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    const push = (buf: Buffer) => {
      for (const line of buf.toString('utf8').split(/\r?\n/)) {
        if (!line.trim()) continue
        if (line.includes('QUESITO_REBOOT_REQUIRED')) { job.reboot = true; continue }
        const freed = /QUESITO_FREED_KB (\d+)/.exec(line)
        if (freed) { job.freedMb = (job.freedMb ?? 0) + Math.round(Number(freed[1]) / 1024); continue }
        job.log.push(line.slice(0, 300))
      }
      if (job.log.length > 600) job.log.splice(0, job.log.length - 600)
    }
    p.stdout.on('data', push); p.stderr.on('data', push)
    const kill = setTimeout(() => p.kill('SIGTERM'), 45 * 60_000)
    p.on('close', (code) => {
      clearTimeout(kill)
      // Cachés del propio panel (npm/pip de bots e instalaciones): no necesitan root
      const own = cleanOwnCaches()
      job.freedMb = (job.freedMb ?? 0) + own
      job.log.push(`🧹 Basura eliminada: ${job.freedMb} MB liberados`)
      job.running = false; job.finishedAt = Date.now(); job.ok = code === 0
      this.logger.info(`📦 Actualizaciones del sistema: ${job.ok ? 'listas' : `terminaron con error (${code})`}`)
    })
    p.on('error', (e) => { job.log.push(e.message); job.running = false; job.ok = false; job.finishedAt = Date.now() })
    return job
  }
}
