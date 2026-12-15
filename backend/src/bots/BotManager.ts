// =========================================================
// BOT MANAGER — Supervisor de procesos para bots 24/7
// - Spawn del proceso con child_process (shell)
// - Autoreinicio en crash con backoff + protección anti bucle
// - Buffer de consola + EventEmitter por bot (consola WS)
// - File manager (listar/leer/escribir/subir) dentro del bot
// - Persistencia de metadata en JSON (sin migración de DB)
// =========================================================

import { diskLog, removeLogs } from '../utils/diskLog'
import { EventEmitter } from 'events'
import { spawn, execSync, execFileSync, type ChildProcess } from 'child_process'
import fs from 'fs'
import path from 'path'
import { BOT_CONFIG } from '../config/bots'
import { safeResolve } from '../utils/safePath'
import { asError, errMsg } from '../utils/errors'

// URL de repositorio aceptada para clonar bots
function isValidRepoUrl(url: string): boolean {
  if (/[\s'"`$;&|<>\\]/.test(url) || url.startsWith('-')) return false
  return /^https:\/\/([\w.%-]+(:[\w.%-]+)?@)?[\w.-]+(:\d+)?\/[\w./~-]+$/.test(url)
    || /^git@[\w.-]+:[\w./~-]+$/.test(url)
}

// ── Plantillas (backend/templates/bots/<id>) ─────────────
export const TEMPLATES_DIR = path.join(__dirname, '../../templates/bots')
export interface BotTemplate { id: string; name: string; runtime: 'node' | 'python'; runCommand: string; description: string; env: string[] }
export function listTemplates(): BotTemplate[] {
  try { return JSON.parse(fs.readFileSync(path.join(TEMPLATES_DIR, 'index.json'), 'utf8')) } catch { return [] }
}

// ── Node o Python según los archivos del bot ─────────────
export type BotLang = 'node' | 'python' | null
export function detectRuntime(dir: string): BotLang {
  const has = (f: string) => fs.existsSync(path.join(dir, f))
  if (has('package.json')) return 'node'
  if (has('requirements.txt') || has('pyproject.toml') || has('main.py') || has('bot.py')) return 'python'
  return null
}

// Variables que sí recibe un bot: nada de los secretos del panel
// (DB, JWT, PANEL_SECRET_KEY…). El resto sale de su .env.
const SAFE_ENV = ['PATH', 'HOME', 'LANG', 'LC_ALL', 'TZ', 'TERM', 'TMPDIR',
  'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy',
  'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'NODE_USE_ENV_PROXY']
export function baseEnv(dir: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { NODE_ENV: 'production', PYTHONUNBUFFERED: '1' }
  for (const k of SAFE_ENV) if (process.env[k] !== undefined) env[k] = process.env[k]
  // Python: el entorno virtual del bot va primero en el PATH
  const venv = path.join(dir, '.venv')
  if (fs.existsSync(path.join(venv, 'bin'))) {
    env.VIRTUAL_ENV = venv
    env.PATH = `${path.join(venv, 'bin')}:${env.PATH ?? '/usr/bin:/bin'}`
  }
  return env
}

interface PackageJson { name?: string; main?: string; scripts?: Record<string, string> }

export type BotStatus =
  | 'offline' | 'starting' | 'online' | 'stopping' | 'crashed' | 'installing'

export interface BotMeta {
  id: number
  name: string
  source: 'upload' | 'git' | 'template'
  repo?: string
  template?: string
  runCommand: string
  autostart: boolean
  createdAt: string
  // env NO se serializa en las listas (se mantiene en el servidor)
  env?: Record<string, string>
  // Auto-deploy por webhook de GitHub (secreto cifrado con secretBox)
  webhook?: BotWebhook
}

export interface BotWebhook {
  secret: string
  branch: string | null        // null = la rama que tiene clonada el bot
  last?: { at: string; ok: boolean; message: string; commit?: string }
}

// Lo que se puede mostrar de un bot (sin env ni secreto del webhook)
export type PublicBotMeta = Omit<BotMeta, 'env' | 'webhook'> & { autoDeploy: boolean }
export function publicMeta(m: BotMeta): PublicBotMeta {
  const { env: _env, webhook, ...rest } = m
  void _env
  return { ...rest, autoDeploy: !!webhook }
}

interface BotRuntime extends EventEmitter {
  proc: ChildProcess | null
  status: BotStatus
  consoleLog: string[]
  stopRequested: boolean
  restartCount: number
  restartsAt: number[]
  startedAt: number | null
}


function isTextFile(filePath: string): boolean {
  return /\.(txt|properties|json|yml|yaml|toml|cfg|conf|ini|log|xml|csv|env|mcmeta|js|ts|py|md|lock|gitignore|gitattributes)$/i.test(
    filePath,
  )
}

export class BotManager {
  private metas = new Map<number, BotMeta>()
  private runtimes = new Map<number, BotRuntime>()
  private nextId = 1
  private dataFile: string

  constructor(private baseDir: string) {
    this.dataFile = path.join(baseDir, 'bots.json')
  }

  // ── Init ──────────────────────────────────────────────
  async init(): Promise<void> {
    fs.mkdirSync(this.baseDir, { recursive: true })
    this.reload()
  }

  // Recarga los metas desde bots.json (fuente de verdad en disco)
  reload(): void {
    try {
      if (fs.existsSync(this.dataFile)) {
        const data = JSON.parse(fs.readFileSync(this.dataFile, 'utf8'))
        this.metas = new Map(data.metas ?? [])
        this.nextId = data.nextId ?? this.metas.size + 1
      }
    } catch (err) {
      console.error('[BotManager] No se pudo cargar bots.json:', err)
    }
  }

  private save(): void {
    const data = {
      nextId: this.nextId,
      metas: Array.from(this.metas.entries()),
    }
    fs.writeFileSync(this.dataFile, JSON.stringify(data, null, 2))
  }

  // ── Listado (sin env por seguridad) ───────────────────
  listBots(): Array<PublicBotMeta & { status: BotStatus; startedAt: number | null }> {
    this.reload()
    return Array.from(this.metas.values()).map((m) => {
      const rt = this.runtimes.get(m.id)
      return {
        ...publicMeta(m),
        status: rt?.status ?? 'offline',
        startedAt: rt?.startedAt ?? null,
      }
    })
  }

  getMeta(id: number): BotMeta | undefined {
    let m = this.metas.get(id)
    if (!m) {
      this.reload()
      m = this.metas.get(id)
    }
    return m
  }

  getBotDir(id: number): string {
    const meta = this.getMeta(id)
    if (!meta) throw new Error('Bot no encontrado')
    return path.join(this.baseDir, `bot_${id}`)
  }

  getRuntime(id: number): BotRuntime | undefined {
    return this.runtimes.get(id)
  }

  // ── Crear ─────────────────────────────────────────────
  async createBot(input: {
    name: string
    source: 'upload' | 'git' | 'template'
    repo?: string
    template?: string
    runCommand?: string
    env?: Record<string, string>
    autostart?: boolean
  }): Promise<BotMeta> {
    const tpl = input.source === 'template' ? listTemplates().find((t) => t.id === input.template) : undefined
    if (input.source === 'template' && !tpl) throw new Error('Plantilla no encontrada')
    const id = this.nextId++
    const meta: BotMeta = {
      id,
      name: input.name,
      source: input.source,
      repo: input.repo,
      template: tpl?.id,
      runCommand: input.runCommand || tpl?.runCommand || BOT_CONFIG.defaultRunCommand,
      autostart: input.autostart ?? true,
      createdAt: new Date().toISOString(),
      env: input.env || {},
    }

    const botDir = path.join(this.baseDir, `bot_${id}`)

    // Si es git, clona el repo directo a la carpeta destino (git crea la carpeta)
    if (meta.source === 'git' && meta.repo) {
      // Solo URLs de repositorio reconocibles (https:// o git@host:ruta).
      // Además se llama a git SIN shell y con "--" para que la URL nunca
      // se interprete como comando ni como opción de git.
      if (!isValidRepoUrl(meta.repo)) {
        throw new Error('URL de repositorio no válida: usa https://... o git@host:usuario/repo.git')
      }
      try {
        execFileSync('git', ['clone', '--depth', '1', '--', meta.repo, botDir], {
          stdio: 'pipe',
        })
      } catch (err) {
        const e = asError(err)
        // Limpia y propaga con el detalle real
        fs.rmSync(botDir, { recursive: true, force: true })
        const detail = e.stderr?.toString() || e.stdout?.toString() || e.message || ''
        throw new Error(`Error clonando repo: ${detail}`.trim())
      }
    } else if (tpl) {
      fs.cpSync(path.join(TEMPLATES_DIR, tpl.id), botDir, { recursive: true })
      const example = path.join(botDir, '.env.example')
      if (fs.existsSync(example)) fs.renameSync(example, path.join(botDir, '.env'))
    } else {
      fs.mkdirSync(botDir, { recursive: true })
    }

    // Guarda el .env en el servidor (no se expone al frontend). En una
    // plantilla se completan sus variables (DISCORD_TOKEN…) con lo enviado.
    if (meta.env && Object.keys(meta.env).length > 0) {
      const current = this.parseEnvFile(path.join(botDir, '.env'))
      const given = Object.fromEntries(Object.entries(meta.env).filter(([, v]) => v !== ''))
      this.writeEnv(botDir, { ...current, ...given })
    }
    // Los valores quedan solo en el .env del bot (no en bots.json)
    meta.env = {}

    this.metas.set(id, meta)
    this.save()

    // Git o plantilla: instala dependencias de una vez (visible en la consola)
    if (meta.source === 'git' || meta.source === 'template') {
      this.ensureRuntime(id)
      void this.installDeps(id).catch((err: Error) => this.pushLog(id, `[Error] Instalación falló: ${err.message}`))
    }

    return meta
  }

  private writeEnv(botDir: string, env: Record<string, string>): void {
    const content = Object.entries(env)
      .map(([k, v]) => `${k}=${v}`)
      .join('\n')
    fs.writeFileSync(path.join(botDir, '.env'), content)
  }

  // ── Eliminar ──────────────────────────────────────────
  async deleteBot(id: number): Promise<void> {
    this.stopBot(id)
    const botDir = this.getBotDir(id)
    fs.rmSync(botDir, { recursive: true, force: true })
    this.metas.delete(id)
    this.runtimes.delete(id)
    removeLogs('bots', id)
    this.save()
  }

  // ── Ejecuta un comando auxiliar y envía su salida a la consola ──
  private spawnCmd(id: number, cmd: string, args: string[]): Promise<void> {
    return new Promise((resolve, reject) => {
      const dir = this.getBotDir(id)
      const child = spawn(cmd, args, { cwd: dir, shell: true, env: baseEnv(dir) })
      const sink = (d: Buffer) => this.pushLog(id, d.toString().replace(/\n+$/, ''))
      child.stdout?.on('data', sink)
      child.stderr?.on('data', sink)
      child.on('error', (e) => reject(e))
      child.on('close', (code) =>
        code === 0 ? resolve() : reject(new Error(`${cmd} salió con código ${code}`)),
      )
    })
  }

  // Instala dependencias (npm install) mostrando salida en la consola
  // Node: npm install · Python: entorno virtual .venv + pip install
  private async installDeps(id: number, opts: { dev?: boolean } = {}): Promise<void> {
    const dir = this.getBotDir(id)
    const rt = detectRuntime(dir)
    if (rt === 'python') {
      if (!fs.existsSync(path.join(dir, '.venv', 'bin', 'python'))) {
        this.pushLog(id, '[Sistema] Creando entorno de Python (.venv)...')
        try {
          await this.spawnCmd(id, 'python3', ['-m', 'venv', '.venv'])
        } catch (err) {
          fs.rmSync(path.join(dir, '.venv'), { recursive: true, force: true })
          this.pushLog(id, '[Error] No se pudo crear el entorno de Python. En el servidor: sudo apt install python3-venv')
          throw err
        }
      }
      if (fs.existsSync(path.join(dir, 'requirements.txt'))) {
        this.pushLog(id, '[Sistema] Instalando dependencias (pip install -r requirements.txt)...')
        await this.spawnCmd(id, '.venv/bin/pip', ['install', '--disable-pip-version-check', '-q', '-r', 'requirements.txt'])
      } else if (fs.existsSync(path.join(dir, 'pyproject.toml'))) {
        this.pushLog(id, '[Sistema] Instalando el proyecto (pip install .)...')
        await this.spawnCmd(id, '.venv/bin/pip', ['install', '--disable-pip-version-check', '-q', '.'])
      }
      this.pushLog(id, '[Sistema] Dependencias instaladas.')
      return
    }
    if (rt === 'node') {
      this.pushLog(id, `[Sistema] Instalando dependencias (npm install${opts.dev ? '' : ' --omit=dev'})...`)
      await this.spawnCmd(id, 'npm', ['install', '--no-audit', '--no-fund', ...(opts.dev ? [] : ['--omit=dev'])])
      this.pushLog(id, '[Sistema] Dependencias instaladas.')
      return
    }
    this.pushLog(id, '[Sistema] No hay package.json ni requirements.txt: nada que instalar.')
  }

  private needsInstall(dir: string): boolean {
    const rt = detectRuntime(dir)
    if (rt === 'node') return !fs.existsSync(path.join(dir, 'node_modules'))
    if (rt === 'python') return !fs.existsSync(path.join(dir, '.venv'))
    return false
  }

  // Registra los slash commands si el package.json tiene script "deploy" (una vez)
  private async maybeDeploy(id: number): Promise<void> {
    const dir = this.getBotDir(id)
    const pkgPath = path.join(dir, 'package.json')
    if (!fs.existsSync(pkgPath)) return
    let pkg: PackageJson
    try { pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) } catch { return }
    if (!pkg?.scripts?.deploy) return
    const marker = path.join(dir, '.deployed_commands')
    if (fs.existsSync(marker)) return
    this.pushLog(id, '[Sistema] Registrando slash commands (npm run deploy)...')
    await this.spawnCmd(id, 'npm', ['run', 'deploy'])
    fs.writeFileSync(marker, new Date().toISOString())
  }

  // ── Start (supervisado) ──────────────────────────────
  startBot(id: number): void {
    const meta = this.metas.get(id)
    if (!meta) throw new Error('Bot no encontrado')
    const rt = this.ensureRuntime(id)
    if (rt.proc && rt.status === 'online') return
    rt.stopRequested = false
    this.pushLog(id, `[${meta.name}] [Panel] Iniciando bot...`)
    // Preparación asíncrona (instalar deps + deploy) y luego lanza
    void this.prepareAndStart(id)
  }

  private async prepareAndStart(id: number): Promise<void> {
    const rt = this.runtimes.get(id)
    if (!rt) return
    const meta = this.metas.get(id)
    if (!meta) return
    const botDir = this.getBotDir(id)

    if (!fs.existsSync(botDir)) {
      rt.status = 'crashed'
      rt.emit('status', rt.status)
      rt.emit('console', '[Error] El directorio del bot no existe.')
      return
    }

    if (this.needsInstall(botDir)) {
      rt.status = 'installing'
      rt.emit('status', rt.status)
      try {
        await this.installDeps(id)
      } catch (err) {
        rt.status = 'crashed'
        rt.emit('status', rt.status)
        this.pushLog(id, `[Error] Falló la instalación de dependencias: ${errMsg(err)}`)
        return
      }
    }

    try {
      await this.maybeDeploy(id)
    } catch (err) {
      this.pushLog(id, `[Aviso] No se pudo registrar comandos: ${errMsg(err)}`)
    }

    this.launch(id)
  }

  private launch(id: number): void {
    const meta = this.metas.get(id)
    const rt = this.runtimes.get(id)
    if (!meta || !rt) return

    rt.status = 'starting'
    rt.startedAt = Date.now()
    rt.emit('status', rt.status)

    const botDir = this.getBotDir(id)
    // Entorno limpio + el .env del bot (+ variables antiguas guardadas en bots.json)
    const env = { ...baseEnv(botDir), ...this.parseEnvFile(path.join(botDir, '.env')), ...(meta.env || {}) }

    let proc: ChildProcess
    try {
      // Sin shell para que el stdin llegue directo al proceso del bot
      // (comando parseado: "npm start" -> ['npm','start'])
      const parts = meta.runCommand.trim().split(/\s+/)
      const cmd = parts[0]
      const args = parts.slice(1)
      proc = spawn(cmd, args, {
        cwd: botDir,
        env,
        detached: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      })
    } catch (err) {
      rt.status = 'crashed'
      rt.emit('status', rt.status)
      rt.emit('console', `[Error] No se pudo iniciar: ${errMsg(err)}`)
      return
    }

    rt.proc = proc
    const tag = `[${meta.name}]`
    proc.stdout?.on('data', (d) => this.pushLog(id, `${tag} ${d.toString().trim()}`))
    proc.stderr?.on('data', (d) => this.pushLog(id, `${tag} ${d.toString().trim()}`))

    proc.on('spawn', () => {
      rt.status = 'online'
      rt.emit('status', rt.status)
      this.pushLog(id, `${tag} Proceso iniciado.`)
    })

    proc.on('exit', (code, signal) => {
      rt.proc = null
      if (rt.stopRequested) {
        rt.status = 'offline'
        rt.emit('status', rt.status)
        this.pushLog(id, `${tag} Detenido.`)
        return
      }
      // Crash → reinicio con backoff + protección anti bucle
      this.pushLog(id, `${tag} Salió (code=${code ?? signal}). Reiniciando...`)
      const now = Date.now()
      rt.restartsAt = rt.restartsAt.filter((t) => now - t < BOT_CONFIG.crashLoopWindowMs)
      rt.restartsAt.push(now)
      if (rt.restartsAt.length > BOT_CONFIG.crashLoopMaxRestarts) {
        rt.status = 'crashed'
        rt.emit('status', rt.status)
        this.pushLog(id, `${tag} Demasiados reinicios seguidos (crash loop). Revisa los logs.`)
        return
      }
      const delay = BOT_CONFIG.restartBackoffBaseMs * rt.restartsAt.length
      setTimeout(() => {
        if (!rt.stopRequested) this.startBot(id)
      }, delay)
    })
  }

  private ensureRuntime(id: number): BotRuntime {
    let rt = this.runtimes.get(id)
    if (!rt) {
      rt = new EventEmitter() as BotRuntime
      rt.proc = null
      rt.status = 'offline'
      rt.consoleLog = []
      rt.stopRequested = false
      rt.restartCount = 0
      rt.restartsAt = []
      rt.startedAt = null
      this.runtimes.set(id, rt)
    }
    return rt
  }

  private fmtTime(d = new Date()): string {
    const p = (n: number) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
  }

  private pushLog(id: number, line: string): void {
    const rt = this.runtimes.get(id)
    if (!rt) return
    const text = `[${this.fmtTime()}] ${line}`
    rt.consoleLog.push(text)
    diskLog('bots', id).write(text)
    if (rt.consoleLog.length > BOT_CONFIG.logRetention) {
      rt.consoleLog = rt.consoleLog.slice(-BOT_CONFIG.logRetention)
    }
    rt.emit('console', text)
  }

  // Limpia el historial de consola (frontend + backend)
  clearConsole(id: number): void {
    const rt = this.runtimes.get(id)
    if (rt) rt.consoleLog = []
  }

  getConsole(id: number): string[] {
    return this.runtimes.get(id)?.consoleLog ?? []
  }

  // Mata el proceso y todo su árbol hijo (grupo de procesos + walk de /proc)
  private killTree(proc: ChildProcess, signal: NodeJS.Signals): void {
    if (!proc.pid) return
    const pid = proc.pid
    // 1) Grupo de procesos (el bot se lanza con detached:true)
    try { process.kill(-pid, signal) } catch {}
    // 2) Walk recursivo de hijos leyendo /proc (Linux) — garantiza matar node/Discord
    try { this.killProcTree(pid, signal) } catch {}
    // 3) Por si acaso, el proceso directo
    try { proc.kill(signal) } catch {}
  }

  // Recorre /proc y mata todos los descendientes del pid dado (Linux)
  private killProcTree(pid: number, signal: NodeJS.Signals): void {
    let children: number[] = []
    try {
      children = fs.readdirSync('/proc')
        .map((p) => parseInt(p, 10))
        .filter((n) => Number.isInteger(n))
        .filter((p) => {
          try {
            const stat = fs.readFileSync(`/proc/${p}/stat`, 'utf8')
            const rest = stat.slice(stat.indexOf(')') + 2)
            const ppid = parseInt(rest.split(' ')[1], 10)
            return ppid === pid
          } catch {
            return false
          }
        })
    } catch {}
    for (const c of children) this.killProcTree(c, signal)
    try { process.kill(pid, signal) } catch {}
  }

  // ── Stop ──────────────────────────────────────────────
  stopBot(id: number): void {
    const rt = this.runtimes.get(id)
    if (!rt) return
    const name = this.metas.get(id)?.name ?? `bot_${id}`
    rt.stopRequested = true
    rt.status = 'stopping'
    rt.emit('status', rt.status)
    this.pushLog(id, `[${name}] [Panel] Apagando bot...`)
    const target = rt.proc
    if (target?.pid) {
      this.killTree(target, 'SIGTERM')
      // Fuerza a los pocos segundos si no terminó (usamos el proc capturado,
      // no rt.proc, para no matar un proceso nuevo si se reinicia entretanto)
      setTimeout(() => {
        try { this.killTree(target, 'SIGKILL') } catch {}
      }, 5000)
    } else {
      rt.status = 'offline'
      rt.emit('status', rt.status)
    }
  }

  restartBot(id: number): void {
    const name = this.metas.get(id)?.name ?? `bot_${id}`
    this.pushLog(id, `[${name}] [Panel] Reiniciando bot...`)
    this.stopBot(id)
    setTimeout(() => this.startBot(id), 1500)
  }

  sendCommand(id: number, command: string): void {
    const rt = this.runtimes.get(id)
    if (rt?.proc?.stdin) {
      try {
        rt.proc.stdin.write(command + '\n')
        this.pushLog(id, `> ${command}`)
      } catch {}
    }
  }

  // ── Git pull (solo fuente git) ───────────────────────
  pullRepo(id: number): void {
    const meta = this.metas.get(id)
    if (meta?.source !== 'git') throw new Error('El bot no es de origen git')
    const botDir = this.getBotDir(id)
    this.pushLog(id, `[${meta.name}] [Panel] Ejecutando git pull del repositorio...`)
    try {
      const out = execSync('git pull', { cwd: botDir, stdio: 'pipe' }).toString().trim()
      this.pushLog(id, `[${meta.name}] git pull:\n${out || '(sin cambios)'}`)
    } catch (err) {
      const e = asError(err)
      const detail = e.stderr?.toString() || e.stdout?.toString() || e.message || ''
      this.pushLog(id, `[${meta.name}] [Error] git pull falló:\n${detail}`)
      throw err
    }
  }

  // ── Git pull forzado: sobreescribe cambios locales ────
  forcePullRepo(id: number): void {
    const meta = this.metas.get(id)
    if (meta?.source !== 'git') throw new Error('El bot no es de origen git')
    const botDir = this.getBotDir(id)
    this.pushLog(id, `[${meta.name}] [Panel] Ejecutando git pull FORZADO (sobreescribe cambios locales)...`)
    try {
      // 1) Trae todo
      execSync('git fetch --all', { cwd: botDir, stdio: 'pipe' }).toString().trim()
      // 2) Determina la rama remota de seguimiento (o head)
      let upstream = ''
      try { upstream = execSync('git rev-parse --abbrev-ref --symbolic-full-name @{upstream}', { cwd: botDir, stdio: 'pipe' }).toString().trim() } catch {}
      if (!upstream) {
        const branch = execSync('git rev-parse --abbrev-ref HEAD', { cwd: botDir, stdio: 'pipe' }).toString().trim()
        upstream = branch && branch !== 'HEAD' ? `origin/${branch}` : 'origin/main'
      }
      // 3) Descarta cambios locales y limpia no rastreados
      execSync('git reset --hard', { cwd: botDir, stdio: 'pipe' })
      execFileSync('git', ['reset', '--hard', upstream], { cwd: botDir, stdio: 'pipe' }).toString().trim()
      execSync('git clean -fdx', { cwd: botDir, stdio: 'pipe' }).toString().trim()
      this.pushLog(id, `[${meta.name}] git pull forzado: repo actualizado a ${upstream} (cambios locales descartados)`)
    } catch (err) {
      const e = asError(err)
      const detail = e.stderr?.toString() || e.stdout?.toString() || e.message || ''
      this.pushLog(id, `[${meta.name}] [Error] git pull forzado falló:\n${detail}`)
      throw err
    }
  }

  // Lee el package.json del bot (o null)
  private readPkg(id: number): PackageJson | null {
    const pkgPath = path.join(this.getBotDir(id), 'package.json')
    if (!fs.existsSync(pkgPath)) return null
    try { return JSON.parse(fs.readFileSync(pkgPath, 'utf8')) } catch { return null }
  }

  // Espera a que el bot quede offline (tras un stop)
  private waitOffline(id: number, timeoutMs = 8000): Promise<void> {
    return new Promise((resolve) => {
      const rt = this.runtimes.get(id)
      if (!rt || !rt.proc || rt.status === 'offline') return resolve()
      const timer = setTimeout(() => resolve(), timeoutMs)
      rt.once('exit', () => { clearTimeout(timer); resolve() })
    })
  }

  // ── Install dependencies ────────────────────────────
  installDependencies(id: number): void {
    const meta = this.metas.get(id)
    if (!meta) throw new Error('Bot no encontrado')
    void (async () => {
      try {
        await this.installDeps(id, { dev: true })
      } catch (err) {
        this.pushLog(id, `[${meta.name}] [Error] La instalación falló: ${errMsg(err)}`)
      }
    })()
  }

  // ── Rebuild (npm run build si existe el script) ──────
  rebuild(id: number): void {
    const meta = this.metas.get(id)
    if (!meta) throw new Error('Bot no encontrado')
    void (async () => {
      const pkg = this.readPkg(id)
      if (!pkg?.scripts?.build) {
        this.pushLog(id, `[${meta.name}] [Aviso] Este bot no tiene script "build" en package.json.`)
        return
      }
      try {
        this.pushLog(id, `[${meta.name}] [Panel] Compilando (npm run build)...`)
        await this.spawnCmd(id, 'npm', ['run', 'build'])
        this.pushLog(id, `[${meta.name}] [OK] Compilación terminada.`)
      } catch (err) {
        this.pushLog(id, `[${meta.name}] [Error] npm run build falló: ${errMsg(err)}`)
      }
    })()
  }

  // ── Restart and install ─────────────────────────────
  restartAndInstall(id: number): void {
    const meta = this.metas.get(id)
    if (!meta) throw new Error('Bot no encontrado')
    void (async () => {
      try {
        this.pushLog(id, `[${meta.name}] [Panel] Reiniciar e instalar: deteniendo...`)
        this.stopBot(id)
        await this.waitOffline(id)
        await this.installDeps(id, { dev: true })
        this.pushLog(id, `[${meta.name}] [Panel] Iniciando bot...`)
        this.startBot(id)
        this.pushLog(id, `[${meta.name}] [OK] Bot reiniciado con dependencias actualizadas.`)
      } catch (err) {
        this.pushLog(id, `[${meta.name}] [Error] restart & install falló: ${errMsg(err)}`)
      }
    })()
  }

  // ── Redeploy (git pull + install + build + restart) ─
  redeploy(id: number): void {
    void this.runRedeploy(id, { startAfter: true })
  }

  // pull + install + build y (si corresponde) arrancar. Devuelve si salió bien.
  // Si llega otro pedido mientras corre, se hace UNA vez más al terminar.
  private deploying = new Map<number, { again: boolean; startAfter: boolean }>()
  async runRedeploy(id: number, opts: { startAfter: boolean }): Promise<boolean> {
    const meta = this.metas.get(id)
    if (!meta) throw new Error('Bot no encontrado')
    if (meta.source !== 'git') throw new Error('El bot no es de origen git')
    const running = this.deploying.get(id)
    if (running) { running.again = true; running.startAfter ||= opts.startAfter; return true }
    const state = { again: false, startAfter: opts.startAfter }
    this.deploying.set(id, state)
    let ok = true
    try {
      do {
        state.again = false
        try {
          this.pushLog(id, `[${meta.name}] [Panel] Redeploy: deteniendo...`)
          this.stopBot(id)
          await this.waitOffline(id)
          this.pushLog(id, `[${meta.name}] [Panel] git pull...`)
          this.pullRepo(id)
          await this.installDeps(id, { dev: true })
          const pkg = this.readPkg(id)
          if (pkg?.scripts?.build) {
            this.pushLog(id, `[${meta.name}] [Panel] Compilando (npm run build)...`)
            await this.spawnCmd(id, 'npm', ['run', 'build'])
          }
          if (state.startAfter) {
            this.pushLog(id, `[${meta.name}] [Panel] Iniciando bot...`)
            this.startBot(id)
          }
          this.pushLog(id, `[${meta.name}] [OK] Redeploy completado.`)
          ok = true
        } catch (err) {
          ok = false
          this.pushLog(id, `[${meta.name}] [Error] redeploy falló: ${(err as Error).message}`)
        }
      } while (state.again)
    } finally {
      this.deploying.delete(id)
    }
    return ok
  }

  isRunning(id: number): boolean {
    const st = this.runtimes.get(id)?.status
    return st === 'online' || st === 'starting' || st === 'installing'
  }

  // Rama y commit actuales del repo clonado
  gitHead(id: number): { branch: string | null; commit: string | null } {
    const cwd = this.getBotDir(id)
    const run = (args: string[]) => {
      try { return execFileSync('git', args, { cwd, stdio: 'pipe', encoding: 'utf8' }).trim() } catch { return null }
    }
    const branch = run(['rev-parse', '--abbrev-ref', 'HEAD'])
    return { branch: branch && branch !== 'HEAD' ? branch : null, commit: run(['rev-parse', '--short', 'HEAD']) }
  }

  // ── Webhook de GitHub ────────────────────────────────
  setWebhook(id: number, hook: BotWebhook | null): void {
    const meta = this.getMeta(id)
    if (!meta) throw new Error('Bot no encontrado')
    if (hook) meta.webhook = hook
    else delete meta.webhook
    this.save()
  }

  private parseEnvFile(filePath: string): Record<string, string> {
    const out: Record<string, string> = {}
    if (!fs.existsSync(filePath)) return out
    for (const raw of fs.readFileSync(filePath, 'utf8').split('\n')) {
      const line = raw.trim()
      if (!line || line.startsWith('#')) continue
      const idx = line.indexOf('=')
      if (idx === -1) continue
      out[line.slice(0, idx).trim()] = line.slice(idx + 1).trim()
    }
    return out
  }

  // Devuelve el contenido crudo del .env (para edición directa)
  getEnvRaw(id: number): string {
    const meta = this.getMeta(id)
    if (!meta) throw new Error('Bot no encontrado')
    const p = path.join(this.getBotDir(id), '.env')
    return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : ''
  }

  // Guarda el .env directamente desde el editor crudo
  updateEnv(id: number, content: string): void {
    const meta = this.getMeta(id)
    if (!meta) throw new Error('Bot no encontrado')
    const dir = this.getBotDir(id)
    fs.writeFileSync(path.join(dir, '.env'), content ?? '')
    meta.env = this.parseEnvFile(path.join(dir, '.env'))
    this.save()
  }

  // ── Autostart al arrancar el backend ─────────────────
  autoStartAll(): void {
    for (const meta of this.metas.values()) {
      if (meta.autostart) {
        try { this.startBot(meta.id) } catch (err) {
          console.error(`[BotManager] No se pudo autostart bot ${meta.id}:`, errMsg(err))
        }
      }
    }
  }

  // Detiene todos los bots (al apagar el backend, evita huérfanos)
  stopAll(): void {
    for (const rt of this.runtimes.values()) {
      if (rt.proc?.pid) {
        try { this.killTree(rt.proc, 'SIGTERM') } catch {}
      }
    }
  }

  // ── File manager ─────────────────────────────────────
  listFiles(id: number, dir = ''): { entries: Array<{ name: string; path: string; isDir: boolean; size?: number; mtime?: string }>; current: string } {
    const baseDir = this.getBotDir(id)
    const target = safeResolve(baseDir, dir)
    if (!fs.existsSync(target)) throw new Error('Directorio no encontrado')
    const entries = fs.readdirSync(target, { withFileTypes: true })
    const files = entries
      .map((e) => ({
        name: e.name,
        path: e.name,
        isDir: e.isDirectory(),
        size: e.isFile() ? fs.statSync(path.join(target, e.name)).size : undefined,
        mtime: fs.statSync(path.join(target, e.name)).mtime.toISOString(),
      }))
      .sort((a, b) => (a.isDir !== b.isDir ? (a.isDir ? -1 : 1) : a.name.localeCompare(b.name)))
    return { entries: files, current: dir }
  }

  readFile(id: number, relPath: string): { path: string; content: string } {
    const filePath = safeResolve(this.getBotDir(id), relPath)
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory())
      throw new Error('Archivo no encontrado')
    if (!isTextFile(filePath)) throw new Error('Solo se pueden editar archivos de texto')
    return { path: relPath, content: fs.readFileSync(filePath, 'utf8') }
  }

  writeFile(id: number, relPath: string, content: string): void {
    const filePath = safeResolve(this.getBotDir(id), relPath)
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    fs.writeFileSync(filePath, content ?? '', 'utf8')
  }

  deletePath(id: number, relPath: string): void {
    const target = safeResolve(this.getBotDir(id), relPath)
    fs.rmSync(target, { recursive: true, force: true })
  }

  uploadFile(id: number, relPath: string, buffer: Buffer): string {
    const filePath = safeResolve(this.getBotDir(id), relPath)
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    fs.writeFileSync(filePath, buffer)
    return relPath
  }
}

export const botManager = new BotManager(BOT_CONFIG.baseDir)
