// =========================================================
// TEAMSPEAK INSTANCE — Proceso de un servidor TeamSpeak 3:
// estado, registro (con secretos tapados) y usuarios conectados.
// =========================================================

import { wrapCommand, describeLimits, limitsOf } from '../services/limits'
import { diskLog } from '../utils/diskLog'
import { spawn, type ChildProcess } from 'child_process'
import { EventEmitter } from 'events'
import { TS_CONFIG } from '../config/teamspeak'

export type TsStatus = 'offline' | 'installing' | 'starting' | 'online' | 'stopping'

export interface TsLine {
  timestamp: string
  level: 'INFO' | 'WARN' | 'ERROR'
  text: string
}

export interface TsClient {
  clid: number
  nickname: string
  channelId: number
  idleSec: number
  away: boolean
  muted: boolean
  country: string | null
}

export class TeamSpeakInstance extends EventEmitter {
  private process: ChildProcess | null = null
  private _status: TsStatus = 'offline'
  private _console: TsLine[] = []
  private _clients: TsClient[] = []

  constructor(public readonly id: number) {
    super()
  }

  get status() { return this._status }
  get pid(): number | null { return this.process?.pid ?? null }
  get clients() { return [...this._clients] }
  get playerCount() { return this._clients.length }
  get players() { return this._clients.map((c) => c.nickname) }
  get consoleLog() { return [...this._console] }
  get isRunning() { return this._status === 'starting' || this._status === 'online' || this._status === 'stopping' }

  setInstalling(on: boolean) {
    if (this.isRunning) return
    this.setStatus(on ? 'installing' : 'offline')
  }

  setClients(list: TsClient[]) {
    const before = this._clients.map((c) => c.clid).join(',')
    this._clients = list
    if (before !== list.map((c) => c.clid).join(',')) this.emit('players')
  }

  start(opts: { bin: string; args: string[]; cwd: string }) {
    if (this.isRunning) throw new Error('El servidor ya está corriendo')
    this._clients = []
    this.setStatus('starting')
    this.log('[Panel] Arrancando TeamSpeak...')

    const [runBin, runArgs] = wrapCommand('teamspeak', this.id, opts.bin, opts.args)
    if (runBin !== opts.bin) this.log(`[Panel] Con límites: ${describeLimits(limitsOf('teamspeak', this.id))}`)
    const p = spawn(runBin, runArgs, {
      cwd: opts.cwd,
      env: { ...process.env, LD_LIBRARY_PATH: opts.cwd, TS3SERVER_LICENSE: 'accept', LANG: 'C.UTF-8' },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    this.process = p

    let buf = ''
    const onData = (chunk: Buffer) => {
      buf += chunk.toString()
      const lines = buf.split('\n')
      buf = lines.pop() ?? ''
      for (const l of lines) this.handleLine(l)
    }
    p.stdout?.on('data', onData)
    p.stderr?.on('data', onData)

    p.on('error', (err) => {
      this.log(`[Panel] No se pudo arrancar: ${err.message}`, 'ERROR')
      this.process = null
      this.setStatus('offline')
    })

    p.on('close', (code, signal) => {
      const crashed = this._status !== 'stopping' && code !== 0
      this.process = null
      this.setClients([])
      this.setStatus('offline')
      this.log(`Proceso terminado (${signal ? `señal ${signal}` : `código ${code}`})`, code === 0 || signal === 'SIGTERM' ? 'INFO' : 'WARN')
      if (crashed) this.emit('crash', code ?? signal)
    })
  }

  async stop(): Promise<void> {
    if (!this.process || this._status === 'stopping') return
    this.setStatus('stopping')
    const p = this.process
    // TeamSpeak guarda y cierra limpio con SIGTERM
    p.kill('SIGTERM')
    const timer = setTimeout(() => p.kill('SIGKILL'), TS_CONFIG.stopTimeoutMs)
    await new Promise<void>((resolve) => p.once('close', () => resolve()))
    clearTimeout(timer)
  }

  log(text: string, level: TsLine['level'] = 'INFO') {
    const line = { timestamp: new Date().toISOString(), level, text }
    this._console.push(line)
    diskLog('teamspeak', this.id).write(`${line.timestamp} [${level}] ${text}`)
    if (this._console.length > TS_CONFIG.maxConsoleLines) this._console.shift()
    this.emit('console', line)
  }

  private handleLine(raw: string) {
    let text = raw.replace(/\r/g, '').trimEnd()
    if (!text.trim() || /^-{20,}$/.test(text.trim())) return

    // Secretos que TeamSpeak imprime en el primer arranque: se guardan
    // aparte y en la consola se tapan (la consola la ven también amigos)
    const tok = text.match(/token=([A-Za-z0-9+/=]{20,})/)
    if (tok) {
      this.emit('token', tok[1])
      text = text.replace(tok[1], '•••••• (guárdalo desde la pestaña Administración)')
    }
    text = text
      .replace(/(password\s*=\s*")[^"]*(")/i, '$1••••••$2')
      .replace(/(apikey\s*=\s*")[^"]*(")/i, '$1••••••$2')

    // "2026-12-13 01:34:31.22|INFO    |Accounting    |   |mensaje"
    const parts = text.split('|')
    let level: TsLine['level'] = 'INFO'
    if (parts.length >= 5 && /^\d{4}-\d\d-\d\d/.test(parts[0])) {
      const lv = parts[1].trim()
      level = /ERROR|CRITICAL/.test(lv) ? 'ERROR' : /WARN/.test(lv) ? 'WARN' : 'INFO'
      const comp = parts[2].trim()
      text = `${comp ? `[${comp}] ` : ''}${parts.slice(4).join('|').trim()}`
    } else {
      text = text.trim()
    }
    // Avisos normales sin internet / locale: no son errores del servidor
    if (/failed to download revocation list|system locale is set/i.test(text)) level = 'INFO'
    this.log(text, level)

    if (/listening for query on/i.test(text) && this._status === 'starting') this.setStatus('online')
  }

  private setStatus(s: TsStatus) {
    this._status = s
    this.emit('status', s)
  }
}
