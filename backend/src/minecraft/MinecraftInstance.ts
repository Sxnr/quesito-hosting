// =========================================================
// MINECRAFT INSTANCE — Representa un servidor corriendo
// Gestiona el proceso Java, consola y estado en tiempo real
// =========================================================

import { wrapCommand, describeLimits, limitsOf } from '../services/limits'
import { diskLog } from '../utils/diskLog'
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process'
import { EventEmitter } from 'events'
import path from 'path'
import fs from 'fs'
import { MC_CONFIG } from '../config/minecraft'

export type InstanceStatus =
  | 'offline'
  | 'starting'
  | 'online'
  | 'stopping'

export interface ConsoleMessage {
  timestamp: string
  level:     'INFO' | 'WARN' | 'ERROR' | 'UNKNOWN'
  text:      string
  raw:       string
}

// Parsea una línea de log de Minecraft para extraer nivel y texto
const parseLogLine = (line: string): ConsoleMessage => {
  const timestamp = new Date().toISOString()
  // Sin códigos de color de la terminal (spark y algunos plugins los usan)
  const raw = line.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '')

  // Formato: [HH:MM:SS] [Thread/LEVEL]: message
  const match = raw.match(/\[.*?\]\s+\[.*?\/(INFO|WARN|ERROR|FATAL)\]:\s*(.*)/i)
  if (match) {
    return {
      timestamp,
      level: (match[1].toUpperCase() === 'FATAL' ? 'ERROR' : match[1].toUpperCase()) as ConsoleMessage['level'],
      text: match[2],
      raw,
    }
  }

  // Formato alternativo Paper: [HH:MM:SS INFO]: message
  const match2 = raw.match(/\[.*?\s+(INFO|WARN|ERROR)\]:\s*(.*)/i)
  if (match2) {
    return {
      timestamp,
      level: match2[1].toUpperCase() as ConsoleMessage['level'],
      text: match2[2],
      raw,
    }
  }

  return { timestamp, level: 'UNKNOWN', text: raw, raw }
}

export interface PlayerSession { uuid: string | null; ip: string | null; since: number }

interface Capture { test: (text: string) => boolean; lines: string[]; hide: boolean; onLine: () => void }

// Quita colores (§a) y códigos ANSI de una línea
export const cleanLine = (s: string) => s.replace(/\u00a7./g, '').replace(/\x1b\[[0-9;]*m/g, '').trim()

export class MinecraftInstance extends EventEmitter {
  readonly id:         number
  readonly folderPath: string

  private process:    ChildProcessWithoutNullStreams | null = null
  private _status:    InstanceStatus = 'offline'
  // Proxy Velocity (otra forma de arrancar, apagar y contar jugadores)
  proxyMode = false
  private _players:   Set<string>    = new Set()
  private _console:   ConsoleMessage[] = []   // Historial en memoria
  // Consulta de TPS que manda el panel: su respuesta no se muestra en la consola
  private _tpsProbe: { until: number; resolve: (tps: number | null) => void } | null = null
  // Jugadores conectados: UUID, IP y desde cuándo (sale del log)
  private _sessions: Map<string, PlayerSession> = new Map()
  private _pendingUuid: Map<string, string> = new Map()
  // Comandos del panel cuya respuesta se lee (y no se muestra en la consola)
  private _captures: Capture[] = []
  private _captureChain: Promise<unknown> = Promise.resolve()
  // Para saber si una salida fue una caída y si alcanzó a encender
  private _reachedOnline = false
  private _startedAt = 0

  constructor(id: number, folderName: string) {
    super()
    this.id         = id
    this.folderPath = path.join(MC_CONFIG.serversDir, folderName)
  }

  // ── Getters ───────────────────────────────────────────
  get status():      InstanceStatus { return this._status }
  get players():     string[]        { return [...this._players] }
  get playerCount(): number          { return this._players.size }
  get consoleLog():  ConsoleMessage[] { return [...this._console] }
  get isRunning():   boolean          { return this._status !== 'offline' }
  get pid():         number | null    { return this.process?.pid ?? null }
  get sessions():    Map<string, PlayerSession> { return new Map(this._sessions) }

  // Manda un comando y junta las líneas de respuesta que cumplan `test`.
  // Termina `settleMs` después de la última línea útil o al vencer el plazo.
  // Los comandos se mandan de a uno para no mezclar respuestas.
  capture(command: string | string[], test: (text: string) => boolean, opts: { timeoutMs?: number; settleMs?: number; hide?: boolean } = {}): Promise<string[]> {
    const { timeoutMs = 3000, settleMs = 350, hide = true } = opts
    const run = () => new Promise<string[]>((resolve) => {
      if (this._status !== 'online') return resolve([])
      let settle: NodeJS.Timeout | null = null
      const cap: Capture = { test, lines: [], hide, onLine: () => {
        if (settle) clearTimeout(settle)
        settle = setTimeout(finish, settleMs)
      } }
      const finish = () => {
        clearTimeout(timer)
        if (settle) clearTimeout(settle)
        this._captures = this._captures.filter((c) => c !== cap)
        resolve(cap.lines)
      }
      const timer = setTimeout(finish, timeoutMs)
      this._captures.push(cap)
      for (const c of Array.isArray(command) ? command : [command]) this.sendCommand(c)
    })
    const p = this._captureChain.then(run, run)
    this._captureChain = p.catch(() => undefined)
    return p
  }

  // Pide los TPS al servidor (Paper/Spigot: "tps"; Forge/NeoForge: "forge tps")
  // y devuelve el promedio del último minuto, o null si no respondió
  probeTps(command: string, timeoutMs = 4000): Promise<number | null> {
    if (this._status !== 'online' || this._tpsProbe) return Promise.resolve(null)
    return new Promise((resolve) => {
      const done = (v: number | null) => { clearTimeout(timer); this._tpsProbe = null; resolve(v) }
      const timer = setTimeout(() => done(null), timeoutMs)
      this._tpsProbe = { until: Date.now() + timeoutMs + 1000, resolve: done }
      this.sendCommand(command)
    })
  }

  // ── Start ─────────────────────────────────────────────
  async start(opts: {
    jarFile?:  string    // Ruta absoluta al JAR (java -jar)
    argsFile?: string    // Ruta RELATIVA a unix_args.txt (Forge 1.17+/NeoForge)
    ramMb:     number    // RAM en MB
    javaFlags: string    // Flags extra JVM
    javaPath?: string    // Java a usar (por defecto MC_CONFIG.javaExecutable)
    proxy?:    boolean   // Velocity: sin "nogui", se apaga con "end"
  }): Promise<void> {
    if (this.isRunning) throw new Error('El servidor ya está corriendo')
    this.proxyMode = !!opts.proxy

    if (opts.jarFile && !fs.existsSync(opts.jarFile)) {
      throw new Error(`JAR no encontrado: ${opts.jarFile}`)
    }
    if (opts.argsFile && !fs.existsSync(path.join(this.folderPath, opts.argsFile))) {
      throw new Error(`Archivo de arranque no encontrado: ${opts.argsFile}`)
    }
    if (!opts.jarFile && !opts.argsFile) throw new Error('No se indicó cómo arrancar el servidor')

    // Acepta el EULA automáticamente (los modpacks suelen traer eula=false)
    const eulaPath = path.join(this.folderPath, 'eula.txt')
    let eula = ''
    try { eula = fs.readFileSync(eulaPath, 'utf8') } catch { /* no existe */ }
    if (!/^\s*eula\s*=\s*true/m.test(eula)) {
      fs.writeFileSync(eulaPath, 'eula=true\n')
    }

    this._setStatus('starting')
    this._reachedOnline = false
    this._startedAt = Date.now()

    // Construye los argumentos de Java
    const javaArgs = [
      `-Xmx${opts.ramMb}M`,
      `-Xms${Math.floor(opts.ramMb / 2)}M`,
      // Flags de performance G1GC recomendados para Minecraft
      '-XX:+UseG1GC',
      '-XX:+ParallelRefProcEnabled',
      '-XX:MaxGCPauseMillis=200',
      '-XX:+UnlockExperimentalVMOptions',
      '-XX:+DisableExplicitGC',
      '-XX:G1NewSizePercent=30',
      '-XX:G1MaxNewSizePercent=40',
      '-XX:G1HeapRegionSize=8M',
      '-XX:G1ReservePercent=20',
      '-XX:G1HeapWastePercent=5',
      '-XX:G1MixedGCCountTarget=4',
      '-XX:InitiatingHeapOccupancyPercent=15',
      '-XX:G1MixedGCLiveThresholdPercent=90',
      '-XX:G1RSetUpdatingPauseTimePercent=5',
      '-XX:SurvivorRatio=32',
      '-XX:+PerfDisableSharedMem',
      '-XX:MaxTenuringThreshold=1',
      // Consola en UTF-8 (ñ, tildes y símbolos se leen bien aunque el
      // sistema no tenga un locale configurado)
      '-Dstdout.encoding=UTF-8',
      '-Dstderr.encoding=UTF-8',
      // Flags extra del usuario
      ...opts.javaFlags.split(' ').filter(Boolean),
      // Forge/NeoForge modernos: los argumentos vienen en archivos @...
      ...(opts.argsFile
        ? [
            ...(fs.existsSync(path.join(this.folderPath, 'user_jvm_args.txt')) ? ['@user_jvm_args.txt'] : []),
            `@${opts.argsFile}`,
          ]
        : ['-jar', opts.jarFile as string]),
      ...(opts.proxy ? [] : ['nogui']),   // Sin ventana de Swing (Velocity no la tiene)
    ]

    const javaBin = opts.javaPath || MC_CONFIG.javaExecutable
    this.log(`[Panel] Arrancando con ${javaBin} (${opts.argsFile ? `@${opts.argsFile}` : path.basename(opts.jarFile as string)}, ${opts.ramMb} MB)`)

    // Lanza el proceso Java en la carpeta del servidor
    const [runBin, runArgs] = wrapCommand('minecraft', this.id, javaBin, javaArgs)
    if (runBin !== javaBin) this.log(`[Panel] Con límites: ${describeLimits(limitsOf('minecraft', this.id))}`)
    this.process = spawn(runBin, runArgs, {
      cwd:   this.folderPath,
      stdio: ['pipe', 'pipe', 'pipe'],
    })

    // ── Lee stdout línea por línea ──────────────────────
    let stdoutBuffer = ''
    this.process.stdout.on('data', (chunk: Buffer) => {
      stdoutBuffer += chunk.toString()
      const lines = stdoutBuffer.split('\n')
      stdoutBuffer = lines.pop() || ''   // El último fragmento puede estar incompleto

      for (const line of lines) {
        if (!line.trim()) continue
        this._handleLogLine(line)
      }
    })

    // ── Lee stderr (también tiene logs útiles) ──────────
    let stderrBuffer = ''
    this.process.stderr.on('data', (chunk: Buffer) => {
      stderrBuffer += chunk.toString()
      const lines = stderrBuffer.split('\n')
      stderrBuffer = lines.pop() || ''

      for (const line of lines) {
        if (!line.trim()) continue
        this._handleLogLine(line)
      }
    })

    // ── Proceso terminó ─────────────────────────────────
    this.process.on('close', (code, signal) => {
      // Se cerró sin que nadie lo apagara y con error (o sin llegar a
      // encender) → se cayó
      const requested = this._status === 'stopping'
      const reachedOnline = this._reachedOnline
      const crashed = !requested && (code !== 0 || !reachedOnline)
      this.process = null
      this._players.clear()
      this._sessions.clear()
      this._pendingUuid.clear()
      this._setStatus('offline')
      this._addConsole({
        timestamp: new Date().toISOString(),
        level: code === 0 ? 'INFO' : 'WARN',
        text: `Proceso terminado con código ${code}`,
        raw: `Proceso terminado con código ${code}`,
      })
      this.emit('exited', { code, signal, requested, reachedOnline, startedAt: this._startedAt })
      if (crashed) this.emit('crash', code ?? signal)
    })

    this.process.on('error', (err) => {
      this._setStatus('offline')
      this.emit('error', err)
    })
  }

  // ── Stop ──────────────────────────────────────────────
  async stop(): Promise<void> {
    if (!this.isRunning || !this.process) return

    this._setStatus('stopping')

    // Envía el comando /stop al servidor ("end" en Velocity)
    this.sendCommand(this.proxyMode ? 'end' : 'stop')

    // Si no termina en el timeout, fuerza el kill
    const timeout = setTimeout(() => {
      if (this.process) {
        this.process.kill('SIGKILL')
      }
    }, MC_CONFIG.stopTimeoutMs)

    // Cuando cierre limpiamente, cancela el timeout
    this.process.once('close', () => clearTimeout(timeout))
  }

  // Apagado del panel: manda "stop" y espera a que el proceso cierre
  // (guarda el mundo). Si no responde, stop() lo mata al vencer el plazo.
  async stopAndWait(): Promise<void> {
    const p = this.process
    if (!p || p.exitCode !== null) return
    const closed = new Promise<void>((resolve) => p.once('close', () => resolve()))
    if (this._status !== 'stopping') await this.stop()
    await closed
  }

  // ── Restart ───────────────────────────────────────────
  async restart(opts: Parameters<MinecraftInstance['start']>[0]): Promise<void> {
    if (this.isRunning) await this.stop()

    // Espera hasta que esté offline
    await new Promise<void>(resolve => {
      if (this._status === 'offline') return resolve()
      this.once('status', (s: InstanceStatus) => {
        if (s === 'offline') resolve()
      })
    })

    await this.start(opts)
  }

  // Espera una línea de consola que cumpla `re` (o el timeout → false)
  waitForLine(re: RegExp, timeoutMs: number): Promise<boolean> {
    return new Promise((resolve) => {
      const onLine = (msg: ConsoleMessage) => {
        if (re.test(msg.raw)) { cleanup(); resolve(true) }
      }
      const timer = setTimeout(() => { cleanup(); resolve(false) }, timeoutMs)
      const cleanup = () => { clearTimeout(timer); this.off('console', onLine) }
      this.on('console', onLine)
    })
  }

  // Espera a que el servidor quede en `status` (o el timeout → false)
  waitForStatus(status: InstanceStatus, timeoutMs: number): Promise<boolean> {
    if (this._status === status) return Promise.resolve(true)
    return new Promise((resolve) => {
      const onStatus = (s: InstanceStatus) => {
        if (s === status) { cleanup(); resolve(true) }
      }
      const timer = setTimeout(() => { cleanup(); resolve(false) }, timeoutMs)
      const cleanup = () => { clearTimeout(timer); this.off('status', onStatus) }
      this.on('status', onStatus)
    })
  }

  // ── Enviar comando ────────────────────────────────────
  sendCommand(command: string): void {
    if (!this.process?.stdin.writable) return
    this.process.stdin.write(command + '\n')
  }

  // Mensaje del panel en la consola (instalación de modpacks, avisos…)
  log(text: string, level: ConsoleMessage['level'] = 'INFO'): void {
    this._addConsole({ timestamp: new Date().toISOString(), level, text, raw: text })
  }

  // Ejecuta un proceso auxiliar (p. ej. el instalador de Forge) en la
  // carpeta del servidor mostrando su salida en la consola del panel.
  runTask(bin: string, args: string[]): Promise<number> {
    if (this.isRunning) return Promise.reject(new Error('El servidor está corriendo'))
    this._setStatus('starting')
    return new Promise((resolve, reject) => {
      const p = spawn(bin, args, { cwd: this.folderPath, stdio: ['ignore', 'pipe', 'pipe'] })
      const onData = (chunk: Buffer) => {
        for (const line of chunk.toString().split('\n')) if (line.trim()) this.log(line)
      }
      p.stdout.on('data', onData)
      p.stderr.on('data', onData)
      p.on('error', (err) => { this._setStatus('offline'); reject(err) })
      p.on('close', (code) => { this._setStatus('offline'); resolve(code ?? 1) })
    })
  }

  // ── Privados ──────────────────────────────────────────

  private _setStatus(status: InstanceStatus): void {
    this._status = status
    this.emit('status', status)
  }

  private _handleLogLine(raw: string): void {
    // Respuesta a la consulta de TPS del panel: se lee y no se muestra
    const probe = this._tpsProbe
    if (probe && Date.now() < probe.until) {
      const clean = raw.replace(/\u00a7./g, '').replace(/\x1b\[[0-9;]*m/g, '')
      const paper = clean.match(/TPS from last 1m, 5m, 15m:\s*\*?([\d.]+)/)
      const forge = clean.match(/Overall\s*:.*Mean TPS:\s*([\d.]+)/i)
      // Las líneas de Spark ("[⚡] TPS from last 5s…") no son para esta consulta
      const spark = /\[(?:⚡|\?)\]/.test(clean)
      // Si otra consulta también espera esta línea (TPS en vivo, prueba de carga), se le pasa
      const wanted = this._captures.some((c) => c.test(cleanLine(parseLogLine(raw).text)))
      if (!spark && (paper || forge)) {
        probe.resolve(Math.min(20, parseFloat((paper ?? forge)![1])))
        if (!wanted) return
      } else if (!spark && !wanted && /Mean tick time:|TPS from last/i.test(clean)) return
    }
    const msg = parseLogLine(raw)
    if (this._captures.length) {
      const text = cleanLine(msg.text)
      let hidden = false
      for (const cap of this._captures) {
        if (cap.test(text)) { cap.lines.push(text); cap.onLine(); if (cap.hide) hidden = true }
      }
      if (hidden) return
    }
    this._addConsole(msg)

    // El puerto ya lo usa otro proceso: Minecraft sigue cargando, se marca
    // "online" y nadie puede entrar. Se avisa claro y se apaga.
    if (/FAILED TO BIND TO PORT/i.test(raw)) {
      this._addConsole({
        timestamp: new Date().toISOString(), level: 'ERROR', raw,
        text: '[Panel] El puerto de este servidor ya lo está usando otro programa (otro servidor o uno que quedó encendido de antes). Se apaga: cambia el puerto en Configuración o libera ese puerto.',
      })
      this.emit('portInUse')
      setTimeout(() => { if (this.isRunning) void this.stop() }, 1000)
    }

    // Detecta cuando el servidor terminó de cargar
    if (
      raw.includes('Done (') && raw.includes('For help, type "help"')
      || raw.includes('Done! For help')
      || (this.proxyMode && /\bDone \(\d+(?:[.,]\d+)?s\)!/.test(raw))
    ) {
      this._reachedOnline = true
      this._setStatus('online')
    }

    // "UUID of player Steve is 069a79f4-…" (llega antes del "logged in")
    const uuidMatch = raw.match(/UUID of player (\S+) is ([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i)
    if (uuidMatch) this._pendingUuid.set(uuidMatch[1], uuidMatch[2].toLowerCase())

    // "Steve[/1.2.3.4:51234] logged in with entity id …"
    const joinMatch = raw.match(/([\w.*-]{1,40})\[\/?([^\]]*)\] logged in/)
    if (joinMatch) {
      const name = joinMatch[1]
      const addr = joinMatch[2]
      const ip = addr.startsWith('[') ? addr.slice(1, addr.indexOf(']')) : addr.replace(/:\d+$/, '')
      this._players.add(name)
      this._sessions.set(name, { uuid: this._pendingUuid.get(name) ?? null, ip: ip && ip !== 'local' ? ip : null, since: Date.now() })
      this._pendingUuid.delete(name)
      this.emit('playerJoin', name)
    }

    // Velocity: "[connected player] Steve (/1.2.3.4:5555) has connected" / "has disconnected"
    if (this.proxyMode) {
      const v = raw.match(/\[connected player\] ([\w.*-]{1,40}) \(\/?([^)]*)\) has (connected|disconnected)/)
      if (v) {
        const [, name, addr, what] = v
        if (what === 'connected') {
          const ip = addr.startsWith('[') ? addr.slice(1, addr.indexOf(']')) : addr.replace(/:\d+$/, '')
          this._players.add(name)
          this._sessions.set(name, { uuid: null, ip: ip || null, since: Date.now() })
          this.emit('playerJoin', name)
        } else {
          this._players.delete(name)
          this._sessions.delete(name)
          this.emit('playerLeave', name)
        }
      }
    }

    // Detecta jugadores desconectándose: "Steve lost connection"
    const leaveMatch = raw.match(/([\w.*-]{1,40}) lost connection/)
    if (leaveMatch) {
      this._players.delete(leaveMatch[1])
      this._sessions.delete(leaveMatch[1])
      this.emit('playerLeave', leaveMatch[1])
    }
  }

  private _addConsole(msg: ConsoleMessage): void {
    this._console.push(msg)
    diskLog('minecraft', this.id).write(`${msg.timestamp} [${msg.level}] ${msg.text}`)

    // Mantiene solo los últimos MAX_CONSOLE_LINES mensajes
    if (this._console.length > MC_CONFIG.maxConsoleLines) {
      this._console.shift()
    }

    // Emite el mensaje a todos los listeners (WebSockets)
    this.emit('console', msg)
  }
}