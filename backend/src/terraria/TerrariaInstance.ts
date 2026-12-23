// =========================================================
// TERRARIA INSTANCE — Proceso de un servidor de Terraria
// (Vanilla o TShock): consola, jugadores y estado.
// =========================================================

import { wrapCommand, describeLimits, limitsOf } from '../services/limits'
import { diskLog } from '../utils/diskLog'
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process'
import { EventEmitter } from 'events'
import { TR_CONFIG, type TerrariaFlavor } from '../config/terraria'

export type TerrariaStatus = 'offline' | 'installing' | 'starting' | 'online' | 'stopping'

export interface TerrariaLine {
  timestamp: string
  level: 'INFO' | 'WARN' | 'ERROR'
  text: string
}

export class TerrariaInstance extends EventEmitter {
  private process: ChildProcessWithoutNullStreams | null = null
  private _status: TerrariaStatus = 'offline'
  private _console: TerrariaLine[] = []
  private _players = new Set<string>()
  private flavor: TerrariaFlavor = 'vanilla'
  private lastProgress = 0
  private lastProgressLabel = ''

  constructor(public readonly id: number) {
    super()
  }

  get status() { return this._status }
  get pid(): number | null { return this.process?.pid ?? null }
  get players() { return [...this._players] }
  get playerCount() { return this._players.size }
  get consoleLog() { return [...this._console] }
  get isRunning() { return this._status === 'starting' || this._status === 'online' || this._status === 'stopping' }

  setInstalling(on: boolean) {
    if (this.isRunning) return
    this.setStatus(on ? 'installing' : 'offline')
  }

  start(opts: { bin: string; args: string[]; cwd: string; flavor: TerrariaFlavor; env?: NodeJS.ProcessEnv }) {
    if (this.isRunning) throw new Error('El servidor ya está corriendo')
    this.flavor = opts.flavor
    this._players.clear()
    this.setStatus('starting')
    this.log(`[Panel] Arrancando ${opts.flavor === 'tshock' ? 'TShock' : 'Terraria'}...`)

    const [runBin, runArgs] = wrapCommand('terraria', this.id, opts.bin, opts.args)
    if (runBin !== opts.bin) this.log(`[Panel] Con límites: ${describeLimits(limitsOf('terraria', this.id))}`)
    const p = spawn(runBin, runArgs, {
      cwd: opts.cwd,
      env: { ...process.env, ...opts.env },
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    this.process = p

    let buf = ''
    const onData = (chunk: Buffer) => {
      // Terraria reescribe la línea de progreso con \r ("Generando mundo 45%")
      buf += chunk.toString().replace(/\r(?!\n)/g, '\n')
      const lines = buf.split('\n')
      buf = lines.pop() ?? ''
      for (const l of lines) this.handleLine(l.replace(/^﻿+/, '').replace(/^:\s*/, ''))
    }
    p.stdout.on('data', onData)
    p.stderr.on('data', onData)

    p.on('error', (err) => {
      this.log(`[Panel] No se pudo arrancar: ${err.message}`, 'ERROR')
      this.process = null
      this.setStatus('offline')
    })

    p.on('close', (code, signal) => {
      const crashed = this._status !== 'stopping' && code !== 0
      this.process = null
      this._players.clear()
      this.setStatus('offline')
      this.log(`Proceso terminado (${signal ? `señal ${signal}` : `código ${code}`})`, code === 0 ? 'INFO' : 'WARN')
      if (crashed) this.emit('crash', code ?? signal)
    })
  }

  async stop(): Promise<void> {
    if (!this.process || this._status === 'stopping') return
    this.setStatus('stopping')
    // "exit" guarda el mundo y cierra (Vanilla); en TShock es "off"
    this.sendCommand(this.flavor === 'tshock' ? 'off' : 'exit')
    const p = this.process
    const timer = setTimeout(() => p.kill('SIGKILL'), TR_CONFIG.stopTimeoutMs)
    await new Promise<void>((resolve) => p.once('close', () => resolve()))
    clearTimeout(timer)
  }

  sendCommand(cmd: string) {
    if (!this.process?.stdin.writable) return
    this.process.stdin.write(cmd.replace(/[\r\n]/g, ' ') + '\n')
  }

  // Espera una línea de consola que cumpla `re` (o el timeout → false)
  waitForLine(re: RegExp, timeoutMs: number): Promise<boolean> {
    return new Promise((resolve) => {
      const onLine = (l: TerrariaLine) => { if (re.test(l.text)) { cleanup(); resolve(true) } }
      const timer = setTimeout(() => { cleanup(); resolve(false) }, timeoutMs)
      const cleanup = () => { clearTimeout(timer); this.off('console', onLine) }
      this.on('console', onLine)
    })
  }

  log(text: string, level: TerrariaLine['level'] = 'INFO') {
    const line = { timestamp: new Date().toISOString(), level, text }
    this._console.push(line)
    diskLog('terraria', this.id).write(`${line.timestamp} [${level}] ${text}`)
    if (this._console.length > TR_CONFIG.maxConsoleLines) this._console.shift()
    this.emit('console', line)
  }

  private handleLine(raw: string) {
    const text = raw.trimEnd()
    if (!text.trim()) return

    // Progreso de generación del mundo: solo cada 10 % para no llenar la consola
    // Generación: "79.5% - Placing traps - 43.1%" → se usa el % total, cada 5 %
    const gen = text.match(/^\s*(\d+)(?:[.,]\d+)?%\s*-\s*(.*?)\s*-\s*\d+(?:[.,]\d+)?%\s*$/)
    if (gen) {
      const pct = parseInt(gen[1])
      if (this.lastProgressLabel !== 'gen' || pct >= this.lastProgress + 5 || pct < this.lastProgress) {
        this.lastProgressLabel = 'gen'
        this.lastProgress = pct
        this.log(`Generando mundo ${pct}% — ${gen[2]}`)
      }
      return
    }
    // Otros progresos: "45%" o "Settling liquids 45%" → cada 10 %
    const prog = text.match(/^(.*?)\s*(\d+)(?:[.,]\d+)?%\s*$/)
    if (prog) {
      const label = prog[1].trim()
      const pct = parseInt(prog[2])
      if (label !== this.lastProgressLabel || pct >= this.lastProgress + 10 || pct < this.lastProgress) {
        this.lastProgressLabel = label
        this.lastProgress = pct
        this.log(text.trim())
      }
      return
    }

    const level: TerrariaLine['level'] = /error|exception/i.test(text) ? 'ERROR' : /warn/i.test(text) ? 'WARN' : 'INFO'
    this.log(text, level)

    if (/Server started|Servidor iniciado/i.test(text)) {
      this.lastProgress = 0
      this.setStatus('online')
    }
    // "Steve has joined." / "Steve has left." (Vanilla y TShock en inglés)
    const join = text.match(/^(.+?) has joined\.?$/)
    if (join) { this._players.add(join[1].trim()); this.emit('players') }
    const left = text.match(/^(.+?) has left\.?$/)
    if (left) { this._players.delete(left[1].trim()); this.emit('players') }
  }

  private setStatus(s: TerrariaStatus) {
    this._status = s
    this.emit('status', s)
  }
}
