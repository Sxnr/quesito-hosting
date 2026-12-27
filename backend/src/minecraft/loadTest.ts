// =========================================================
// PRUEBA DE CARGA CON BOTS
// ---------------------------------------------------------
// Conecta N jugadores falsos (mineflayer, modo sin cuenta) al
// servidor, de a poco, para ver con cuántos empieza el lag.
// Cada 10 s anota TPS, MSPT, CPU y RAM del servidor.
//
//  - mineflayer pesa ~550 MB (datos de todas las versiones), por eso
//    NO va dentro del panel: se instala con un botón en su carpeta
//    y se puede quitar igual.
//  - Los bots corren en un proceso aparte con prioridad baja (nice),
//    así el servidor de Minecraft siempre va primero.
//  - Al terminar se sacan de la whitelist (si se agregaron) y se
//    borran sus archivos del mundo (playerdata, stats, logros).
// =========================================================

import { spawn, ChildProcess } from 'child_process'
import crypto from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { MC_CONFIG } from '../config/minecraft'
import { readProperties } from './players'
import { cpuTicks, rssMb, CLK_TCK } from './stats'

export const MAX_BOTS = 100
export const MAX_MINUTES = 15
export const SAMPLE_MS = 10_000
export const BOT_PREFIX = 'QCarga'

export const TOOL_DIR = process.env.MC_LOADTEST_DIR || path.join(MC_CONFIG.jarsDir, '_prueba-carga')
const REPORT_FILE = '.quesito-carga.json'

export interface LoadPoint {
  at: number
  bots: number
  tps: number | null
  mspt: number | null
  cpu: number | null     // % de todo el equipo que usa el servidor
  ramMb: number | null
  botsCpu: number | null // % que usan los bots (para no confundirlo)
  load: number           // carga del equipo (1 min)
}

export interface LoadReport {
  id: number
  status: 'running' | 'done' | 'stopped' | 'aborted' | 'error'
  startedAt: number
  endsAt: number
  finishedAt: number | null
  params: { bots: number; minutes: number; spread: boolean }
  joined: number
  peakBots: number
  failed: number
  reasons: string[]   // por qué se desconectaron/fallaron (sin repetir)
  warnings: string[]
  timeline: LoadPoint[]
  verdict: { text: string; level: 'ok' | 'warn' | 'bad'; stableBots: number; minTps: number | null } | null
  error?: string
}

export interface ToolState { installed: boolean; installing: boolean; error: string | null; log: string[] }

export class LoadTestError extends Error {
  constructor(msg: string, public status = 400) { super(msg) }
}

/** UUID que Minecraft le da a un jugador sin cuenta (modo offline) */
export function offlineUuid(name: string): string {
  const h = crypto.createHash('md5').update(`OfflinePlayer:${name}`).digest()
  h[6] = (h[6] & 0x0f) | 0x30
  h[8] = (h[8] & 0x3f) | 0x80
  const x = h.toString('hex')
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`
}

export const botNames = (n: number) => Array.from({ length: n }, (_, i) => `${BOT_PREFIX}${i + 1}`)

/** Qué tan bien le fue: hasta cuántos bots se mantuvo fluido */
export function loadVerdict(timeline: LoadPoint[]): LoadReport['verdict'] {
  const pts = timeline.filter((p) => p.tps !== null && p.bots > 0)
  if (!pts.length) return null
  const minTps = Math.min(...pts.map((p) => p.tps as number))
  // Primer momento con lag de verdad (dos mediciones seguidas bajo 18)
  let firstBad = -1
  for (let i = 0; i < pts.length; i++) {
    if ((pts[i].tps as number) < 18 && (i + 1 >= pts.length || (pts[i + 1].tps as number) < 18)) { firstBad = i; break }
  }
  const before = firstBad === -1 ? pts : pts.slice(0, firstBad)
  const stableBots = before.length ? Math.max(...before.map((p) => p.bots)) : 0
  const peak = Math.max(...pts.map((p) => p.bots))
  if (firstBad === -1) {
    return {
      level: minTps >= 19 ? 'ok' : 'warn', stableBots, minTps,
      text: `Aguantó ${peak} bots sin lag (TPS más bajo: ${minTps.toFixed(1)}).`,
    }
  }
  const bad = pts[firstBad]
  return {
    level: 'bad', stableBots, minTps,
    text: stableBots > 0 && stableBots < bad.bots
      ? `Fluido hasta unos ${stableBots} bots; con ${bad.bots} el TPS bajó a ${(bad.tps as number).toFixed(1)}.`
      : stableBots > 0
      ? `Empezó el lag con unos ${bad.bots} bots (TPS ${(bad.tps as number).toFixed(1)}).`
      : `Hubo lag desde el principio (TPS ${(bad.tps as number).toFixed(1)} con ${bad.bots} bots).`,
  }
}

// ── El programa de los bots (se escribe junto a mineflayer) ──
const RUNNER = String.raw`// Generado por Quesito Hosting: bots para la prueba de carga
const mineflayer = require('mineflayer')
const cfg = JSON.parse(process.argv[2])
const out = (o) => { try { process.stdout.write(JSON.stringify(o) + '\n') } catch {} }
try {
  const data = require('minecraft-data')(cfg.version)
  if (!data) { out({ ev: 'fatal', reason: 'Los bots no conocen la versión ' + cfg.version + ' todavía (actualiza la herramienta o prueba otra versión).' }); process.exit(2) }
} catch (e) { out({ ev: 'fatal', reason: e.message }); process.exit(2) }
const bots = []
let online = 0
function walk(b) {
  const t = setInterval(() => {
    if (!b.entity) return
    b.look(Math.random() * Math.PI * 2, 0, true).catch(() => {})
    b.setControlState('forward', Math.random() < 0.85)
    b.setControlState('sprint', Math.random() < 0.4)
  }, 2500 + Math.random() * 3000)
  b.on('physicsTick', () => {
    if (!b.entity) return
    if (b.entity.isCollidedHorizontally || b.entity.isInWater) b.setControlState('jump', true)
    else if (b.controlState.jump) b.setControlState('jump', false)
  })
  b.once('end', () => clearInterval(t))
}
function start(name) {
  let b
  try {
    b = mineflayer.createBot({ host: cfg.host, port: cfg.port, username: name, auth: 'offline', version: cfg.version, hideErrors: true, viewDistance: cfg.viewDistance, checkTimeoutInterval: 90000 })
  } catch (e) { out({ ev: 'fail', name, reason: e.message }); return }
  bots.push(b)
  let spawned = false
  b.once('spawn', () => { spawned = true; online++; out({ ev: 'join', name, online }); walk(b) })
  b.on('death', () => out({ ev: 'death', name }))
  b.on('kicked', (r) => out({ ev: 'kick', name, reason: typeof r === 'string' ? r : JSON.stringify(r).slice(0, 300) }))
  b.on('error', (e) => out({ ev: 'error', name, reason: e.message }))
  b.on('end', (r) => { if (spawned) online--; out({ ev: 'leave', name, online, reason: String(r || '') }) })
}
cfg.names.forEach((n, i) => setTimeout(() => start(n), i * cfg.rampMs))
let quitting = false
function quit() {
  if (quitting) return
  quitting = true
  for (const b of bots) { try { b.quit() } catch {} }
  setTimeout(() => process.exit(0), 2000)
}
process.on('SIGTERM', quit)
process.on('SIGINT', quit)
process.stdin.on('end', quit)
process.stdin.resume()
`

interface Row { id: number; name: string; software: string; version: string; edition: string; folder_name: string; port: number }
interface Inst {
  status: string
  playerCount: number
  pid: number | null
  capture(cmd: string | string[], test: (t: string) => boolean, opts: { timeoutMs?: number; settleMs?: number }): Promise<string[]>
}
export interface LoadSource {
  getInstance(id: number): Promise<Row | null>
  getInstance_mem(id: number): Inst
  measureTps(id: number): Promise<{ tps: number | null; mspt: number | null } | null>
}

/** Respuestas a whitelist/spreadplayers (para esconderlas de la consola) */
const isAdminReply = (t: string) => /whitelist|Spread|spread|Could not|No player|Player is|Added|Removed|not whitelisted|already/i.test(t)

export class LoadTestManager {
  private tool: ToolState = { installed: false, installing: false, error: null, log: [] }
  private current: { report: LoadReport; child: ChildProcess; timer: NodeJS.Timeout; end: NodeJS.Timeout; dir: string; names: string[]; whitelisted: boolean; pending: string[] } | null = null
  private reports = new Map<number, LoadReport>()

  constructor(private readonly src: LoadSource) {
    this.tool.installed = this.isInstalled()
  }

  isInstalled() { return fs.existsSync(path.join(TOOL_DIR, 'node_modules', 'mineflayer', 'package.json')) }

  toolState(): ToolState { return { ...this.tool, installed: this.isInstalled(), log: this.tool.log.slice(-8) } }

  installTool(): void {
    if (this.tool.installing) throw new LoadTestError('Ya se está instalando')
    fs.mkdirSync(TOOL_DIR, { recursive: true })
    fs.writeFileSync(path.join(TOOL_DIR, 'package.json'), JSON.stringify({ name: 'quesito-prueba-carga', private: true, dependencies: { mineflayer: '^4' } }, null, 2))
    this.tool = { installed: false, installing: true, error: null, log: [] }
    const local = path.join(path.dirname(process.execPath), 'npm')
    const npm = fs.existsSync(local) ? local : 'npm'
    const p = spawn(npm, ['install', '--no-audit', '--no-fund', '--omit=dev', '--loglevel=error'], { cwd: TOOL_DIR, env: process.env })
    const add = (b: Buffer) => { for (const l of b.toString().split('\n')) if (l.trim()) this.tool.log.push(l.trim().slice(0, 200)) }
    p.stdout.on('data', add); p.stderr.on('data', add)
    p.on('error', (e) => { this.tool.installing = false; this.tool.error = `No se pudo usar npm: ${e.message}` })
    p.on('close', (code) => {
      this.tool.installing = false
      this.tool.installed = this.isInstalled()
      if (code !== 0 || !this.tool.installed) this.tool.error = `La instalación falló (código ${code}).`
    })
  }

  removeTool(): void {
    if (this.tool.installing) throw new LoadTestError('Se está instalando: espera a que termine')
    if (this.current) throw new LoadTestError('Hay una prueba corriendo')
    fs.rmSync(path.join(TOOL_DIR, 'node_modules'), { recursive: true, force: true })
    fs.rmSync(path.join(TOOL_DIR, 'package-lock.json'), { force: true })
    this.tool = { installed: false, installing: false, error: null, log: [] }
  }

  running(): number | null { return this.current?.report.id ?? null }

  report(id: number, dir: string): LoadReport | null {
    if (this.current?.report.id === id) return this.current.report
    const mem = this.reports.get(id)
    if (mem) return mem
    try { return JSON.parse(fs.readFileSync(path.join(dir, REPORT_FILE), 'utf8')) as LoadReport } catch { return null }
  }

  async start(id: number, opts: { bots: number; minutes: number; spread: boolean }): Promise<LoadReport> {
    if (!this.isInstalled()) throw new LoadTestError('Primero instala la herramienta de bots')
    if (this.current) throw new LoadTestError(this.current.report.id === id ? 'Ya hay una prueba corriendo en este servidor' : 'Ya hay una prueba corriendo en otro servidor (solo una a la vez, para no ahogar el equipo)', 409)
    const row = await this.src.getInstance(id)
    if (!row) throw new LoadTestError('Servidor no encontrado', 404)
    if (row.edition !== 'java' || ['velocity', 'bungeecord', 'waterfall'].includes(row.software)) throw new LoadTestError('La prueba es para servidores Java (no proxies ni Bedrock)')
    const inst = this.src.getInstance_mem(id)
    if (inst.status !== 'online') throw new LoadTestError('Enciende el servidor primero')

    const dir = path.join(MC_CONFIG.serversDir, row.folder_name)
    const props = readProperties(dir)
    if ((props['online-mode'] ?? 'true').trim() !== 'false') {
      throw new LoadTestError('Los bots no tienen cuenta de Minecraft, así que el servidor necesita online-mode=false. Lo más seguro: clona el servidor (mismo mundo y plugins), apágale el modo premium a la copia y prueba ahí.')
    }
    if (velocityForwarding(dir)) throw new LoadTestError('Este servidor solo acepta gente que llega por el proxy (Velocity): los bots no pueden entrar directo. Prueba en una copia sin proxy.')

    const warnings: string[] = []
    const max = parseInt(props['max-players'] ?? '20', 10) || 20
    const free = Math.max(0, max - inst.playerCount)
    let bots = Math.max(1, Math.min(MAX_BOTS, Math.floor(opts.bots)))
    if (bots > free) {
      if (free < 1) throw new LoadTestError(`El servidor está lleno (max-players=${max}). Súbelo para hacer la prueba.`)
      warnings.push(`Solo caben ${free} (max-players=${max}): se usaron ${free} bots en vez de ${bots}.`)
      bots = free
    }
    const minutes = Math.max(1, Math.min(MAX_MINUTES, Math.floor(opts.minutes)))
    const names = botNames(bots)
    const whitelisted = (props['white-list'] ?? 'false').trim() === 'true'
    if (whitelisted) {
      await inst.capture(names.map((n) => `whitelist add ${n}`), isAdminReply, { timeoutMs: 4000, settleMs: 600 }).catch(() => [])
      warnings.push('El servidor tiene whitelist: se agregó a los bots y se sacan al terminar.')
    }

    // Entran de a poco durante el 60 % del tiempo: así se ve con cuántos empieza el lag
    const durationMs = minutes * 60_000
    const rampMs = Math.max(300, Math.floor((durationMs * 0.6) / bots))
    fs.writeFileSync(path.join(TOOL_DIR, 'bots.cjs'), RUNNER)
    const host = !props['server-ip'] || props['server-ip'] === '0.0.0.0' ? '127.0.0.1' : props['server-ip']
    const cfg = { host, port: row.port, version: row.version, names, rampMs, viewDistance: 6 }
    const child = spawn('nice', ['-n', '10', process.execPath, '--max-old-space-size=4096', path.join(TOOL_DIR, 'bots.cjs'), JSON.stringify(cfg)], {
      cwd: TOOL_DIR, env: { ...process.env, NODE_PATH: path.join(TOOL_DIR, 'node_modules') }, stdio: ['pipe', 'pipe', 'pipe'],
    })

    const now = Date.now()
    const report: LoadReport = {
      id, status: 'running', startedAt: now, endsAt: now + durationMs, finishedAt: null,
      params: { bots, minutes, spread: opts.spread }, joined: 0, peakBots: 0, failed: 0, reasons: [], warnings, timeline: [], verdict: null,
    }
    const cur = {
      report, child, dir, names, whitelisted, pending: [] as string[],
      timer: setInterval(() => { void this.sample() }, SAMPLE_MS),
      end: setTimeout(() => { void this.finish('done') }, durationMs),
    }
    this.current = cur
    this.online = 0
    let online = 0
    const reason = (r: string) => {
      const t = r.replace(/\s+/g, ' ').trim().slice(0, 160)
      if (t && !report.reasons.includes(t) && report.reasons.length < 8) report.reasons.push(t)
    }
    let buf = ''
    child.stdout?.on('data', (b: Buffer) => {
      buf += b.toString()
      let i: number
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1)
        let ev: { ev: string; name?: string; online?: number; reason?: string }
        try { ev = JSON.parse(line) } catch { continue }
        if (ev.ev === 'join') { report.joined++; online = ev.online ?? online + 1; if (opts.spread && ev.name) cur.pending.push(ev.name) }
        else if (ev.ev === 'leave') { online = ev.online ?? Math.max(0, online - 1); if (ev.reason && report.status === 'running') reason(ev.reason) }
        else if (ev.ev === 'kick') reason(`Expulsado: ${ev.reason ?? ''}`)
        else if (ev.ev === 'fail' || ev.ev === 'error') { report.failed++; reason(ev.reason ?? 'error') }
        else if (ev.ev === 'fatal') { report.error = ev.reason; void this.finish('error') }
        report.peakBots = Math.max(report.peakBots, online)
        this.online = online
      }
    })
    child.stderr?.on('data', (b: Buffer) => { const t = b.toString().trim(); if (t) reason(t.split('\n')[0]) })
    child.on('error', (e) => { report.error = `No se pudieron lanzar los bots: ${e.message}`; void this.finish('error') })
    child.on('close', (code) => {
      if (this.current?.child === child && report.status === 'running') {
        if (code && !report.error) report.error = `Los bots se cerraron (código ${code})`
        void this.finish(code ? 'error' : 'done')
      }
    })
    this.cpuPrev = null
    void this.sample()
    return report
  }

  private online = 0
  private cpuPrev: { server: number | null; bots: number | null; at: number } | null = null

  async sample(): Promise<void> {
    const cur = this.current
    if (!cur || cur.report.status !== 'running') return
    const inst = this.src.getInstance_mem(cur.report.id)
    if (inst.status !== 'online') { cur.report.error = 'El servidor se apagó durante la prueba'; return this.finish('aborted') }

    // Repartir por el mapa a los que acaban de entrar (más chunks = más carga real)
    if (cur.pending.length) {
      const batch = cur.pending.splice(0, 20)
      await inst.capture(batch.map((n) => `spreadplayers ~ ~ 8 800 false ${n}`), isAdminReply, { timeoutMs: 4000, settleMs: 500 }).catch(() => [])
    }

    const cores = os.cpus().length || 1
    const now = Date.now()
    const sTicks = inst.pid ? cpuTicks(inst.pid) : null
    const bTicks = cur.child.pid ? treeTicks(cur.child.pid) : null
    let cpu: number | null = null, botsCpu: number | null = null
    const prev = this.cpuPrev
    if (prev) {
      const secs = (now - prev.at) / 1000
      if (sTicks !== null && prev.server !== null) cpu = Math.round(((sTicks - prev.server) / CLK_TCK) / secs / cores * 1000) / 10
      if (bTicks !== null && prev.bots !== null) botsCpu = Math.round(((bTicks - prev.bots) / CLK_TCK) / secs / cores * 1000) / 10
    }
    this.cpuPrev = { server: sTicks, bots: bTicks, at: now }
    const t = await this.src.measureTps(cur.report.id).catch(() => null)
    if (this.current !== cur) return
    cur.report.timeline.push({
      at: now, bots: this.online, tps: t?.tps ?? null, mspt: t?.mspt ?? null,
      cpu, ramMb: inst.pid ? rssMb(inst.pid) || null : null, botsCpu, load: Math.round(os.loadavg()[0] * 100) / 100,
    })
  }

  async stop(id: number): Promise<void> {
    if (this.current?.report.id !== id) throw new LoadTestError('No hay una prueba corriendo en este servidor')
    await this.finish('stopped')
  }

  async stopAll(): Promise<void> { if (this.current) await this.finish('stopped') }

  private async finish(status: LoadReport['status']): Promise<void> {
    const cur = this.current
    if (!cur || cur.report.status !== 'running') return
    cur.report.status = status
    cur.report.finishedAt = Date.now()
    clearInterval(cur.timer); clearTimeout(cur.end)
    this.current = null
    cur.report.verdict = loadVerdict(cur.report.timeline)
    try { cur.child.stdin?.end() } catch { /* ya cerrado */ }
    cur.child.kill('SIGTERM')
    setTimeout(() => { if (cur.child.exitCode === null) cur.child.kill('SIGKILL') }, 6000).unref()
    this.reports.set(cur.report.id, cur.report)
    try { fs.writeFileSync(path.join(cur.dir, REPORT_FILE), JSON.stringify(cur.report)) } catch { /* sin espacio */ }
    // Ordenar: whitelist y archivos de los bots (cuando ya salieron)
    await new Promise((r) => setTimeout(r, 4000))
    const inst = this.src.getInstance_mem(cur.report.id)
    if (cur.whitelisted && inst.status === 'online') {
      await inst.capture(cur.names.map((n) => `whitelist remove ${n}`), isAdminReply, { timeoutMs: 4000, settleMs: 600 }).catch(() => [])
    }
    cleanBotFiles(cur.dir, cur.names)
  }
}

/** ¿El servidor solo acepta conexiones que vienen de Velocity? */
function velocityForwarding(dir: string): boolean {
  try {
    const t = fs.readFileSync(path.join(dir, 'config', 'paper-global.yml'), 'utf8')
    const m = /velocity:\s*\n(?:\s+.*\n)*?\s+enabled:\s*(true|false)/.exec(t)
    return m?.[1] === 'true'
  } catch { return false }
}

/** CPU del proceso de bots y sus hijos (nice → node) */
function treeTicks(pid: number): number | null {
  let total = cpuTicks(pid)
  if (total === null) return null
  try {
    for (const c of fs.readFileSync(`/proc/${pid}/task/${pid}/children`, 'utf8').trim().split(/\s+/).filter(Boolean)) total += cpuTicks(Number(c)) ?? 0
  } catch { /* sin hijos */ }
  return total
}

/** Borra lo que los bots dejaron en el mundo */
export function cleanBotFiles(dir: string, names: string[]): number {
  const level = readProperties(dir)['level-name'] || 'world'
  const world = path.join(dir, level)
  let removed = 0
  for (const n of names) {
    const u = offlineUuid(n)
    for (const f of [`playerdata/${u}.dat`, `playerdata/${u}.dat_old`, `playerdata/${u}.dat.bak`, `stats/${u}.json`, `advancements/${u}.json`]) {
      const p = path.join(world, f)
      if (fs.existsSync(p)) { fs.rmSync(p, { force: true }); removed++ }
    }
  }
  return removed
}
