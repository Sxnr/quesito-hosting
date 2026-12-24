// =========================================================
// BOT MANAGER — Supervisor de procesos para bots 24/7
// - Spawn del proceso con child_process (shell)
// - Autoreinicio en crash con backoff + protección anti bucle
// - Buffer de consola + EventEmitter por bot (consola WS)
// - Persistencia de metadata en JSON (sin migración de DB)
// Tipos y plantillas: botTypes.ts · entorno: botEnv.ts
// archivos: botFiles.ts · apagar procesos: processTree.ts
// =========================================================

import { buildSpawn, envWarnings, hintFor, missingEntry } from './launchHints'
import { inMaintenance } from '../utils/maintenance'
import { diskLog, removeLogs } from '../utils/diskLog'
import { EventEmitter } from 'events'
import { spawn, execSync, execFileSync, type ChildProcess } from 'child_process'
import fs from 'fs'
import path from 'path'
import { BOT_CONFIG } from '../config/bots'
import { asError, errMsg } from '../utils/errors'
import { isValidRepoUrl, isValidSubdir, parseRepoUrl } from '../utils/gitUrl'
import {
  TEMPLATES_DIR, listTemplates, detectRuntime, publicMeta,
  type BotMeta, type BotRuntime, type BotStatus, type BotWebhook, type PackageJson, type PublicBotMeta,
} from './botTypes'
import { baseEnv, formatEnvValue, parseEnvFile } from './botEnv'
import { killTree, procsInBotDirs, treeRssMb } from './processTree'
import { RuntimeStore, resolveKind, installSteps, needsInstall as kindNeedsInstall, runtimeInfo, type BotRuntimeChoice } from './runtimes'
import * as botFiles from './botFiles'

// Lo que otros módulos importaban desde aquí
export {
  TEMPLATES_DIR, listTemplates, detectRuntime, publicMeta, baseEnv,
  type BotMeta, type BotStatus, type BotWebhook, type PublicBotMeta,
}
export type { BotTemplate, BotLang } from './botTypes'

export class BotManager {
  private metas = new Map<number, BotMeta>()
  private runtimes = new Map<number, BotRuntime>()
  private nextId = 1
  private dataFile: string
  readonly runtimesStore: RuntimeStore
  private memTimer: NodeJS.Timeout | null = null
  // Secretos compartidos (los entrega services/sharedSecrets)
  sharedEnv: (names: string[]) => Record<string, string> = () => ({})
  // Aviso cuando un bot se reinicia (o se apaga) por pasar su límite de memoria
  onMemory: (id: number, info: { name: string; usedMb: number; limitMb: number; stopped: boolean }) => void = () => {}

  constructor(readonly baseDir: string) {
    this.dataFile = path.join(baseDir, 'bots.json')
    this.runtimesStore = new RuntimeStore(path.join(baseDir, '.runtimes'))
  }

  // ── Init ──────────────────────────────────────────────
  async init(): Promise<void> {
    fs.mkdirSync(this.baseDir, { recursive: true })
    this.reapOrphans()
    this.reload()
    if (!this.memTimer) {
      this.memTimer = setInterval(() => this.memoryCheck(), 15_000)
      this.memTimer.unref()
    }
  }

  // ── Memoria: mide cada bot y lo reinicia si pasa su límite ──
  // Hacen falta 2 mediciones seguidas por encima (30 s) para no
  // reiniciar por un pico de un instante.
  private memoryCheck(): void {
    for (const [id, rt] of this.runtimes) {
      const pid = rt.proc?.pid
      if (!pid || rt.status !== 'online') { rt.memoryMb = null; rt.overLimit = 0; continue }
      rt.memoryMb = treeRssMb(pid)
      const limit = this.metas.get(id)?.memoryLimitMb ?? 0
      if (!limit || rt.memoryMb <= limit) { rt.overLimit = 0; continue }
      rt.overLimit++
      if (rt.overLimit < 2) continue
      rt.overLimit = 0
      rt.memoryRestarts++
      const now = Date.now()
      rt.memoryRestartsAt = [...(rt.memoryRestartsAt ?? []).filter((t) => now - t < 10 * 60_000), now]
      const stopped = rt.memoryRestartsAt.length >= 3
      try { this.onMemory(id, { name: this.metas.get(id)?.name ?? `#${id}`, usedMb: rt.memoryMb, limitMb: limit, stopped }) } catch { /* aviso opcional */ }
      // 3 veces en 10 minutos: es una fuga de memoria, no un pico; se apaga
      if (stopped) {
        rt.memoryRestartsAt = []
        this.pushLog(id, `[Panel] El bot pasó su límite de ${limit} MB 3 veces en 10 minutos: se apagó para no reiniciarlo en bucle. Revisa si tiene una fuga de memoria o sube el límite.`)
        this.stopBot(id)
        continue
      }
      this.pushLog(id, `[Panel] El bot usa ${rt.memoryMb} MB, más que su límite de ${limit} MB: reiniciando.`)
      this.restartBot(id)
    }
  }

  // Entorno del proceso: sistema seguro + lenguaje elegido + secretos
  // compartidos + .env del bot (el .env manda sobre los compartidos)
  envFor(id: number): NodeJS.ProcessEnv {
    const meta = this.metas.get(id)
    const dir = this.getBotDir(id)
    const env: NodeJS.ProcessEnv = { ...baseEnv(dir) }
    const kind = resolveKind(meta?.runtime, dir)
    if (kind) {
      const extra = this.runtimesStore.pathFor(kind, meta?.runtime?.version)
      if (extra.length) env.PATH = `${extra.join(':')}:${env.PATH ?? '/usr/bin:/bin'}`
      if (kind === 'java' && extra.length) env.JAVA_HOME = path.dirname(extra[0])
      if (kind === 'go') env.GOPATH = path.join(this.baseDir, '.runtimes', 'gopath')
    }
    Object.assign(env, this.sharedEnv(meta?.sharedSecrets ?? []))
    Object.assign(env, parseEnvFile(path.join(dir, '.env')), meta?.env || {})
    return env
  }

  // Ajustes que se pueden cambiar después de crear el bot
  updateSettings(id: number, patch: {
    name?: string; runCommand?: string; autostart?: boolean
    runtime?: BotRuntimeChoice; memoryLimitMb?: number; sharedSecrets?: string[]
  }): BotMeta {
    const meta = this.metas.get(id)
    if (!meta) throw new Error('Bot no encontrado')
    if (patch.name !== undefined) meta.name = patch.name
    if (patch.runCommand !== undefined) meta.runCommand = patch.runCommand
    if (patch.autostart !== undefined) meta.autostart = patch.autostart
    if (patch.runtime !== undefined) meta.runtime = patch.runtime
    if (patch.memoryLimitMb !== undefined) meta.memoryLimitMb = patch.memoryLimitMb
    if (patch.sharedSecrets !== undefined) meta.sharedSecrets = patch.sharedSecrets
    this.save()
    return meta
  }

  // Bots que usan un secreto compartido (para avisar antes de borrarlo)
  botsUsingSecret(name: string): number[] {
    return [...this.metas.values()].filter((m) => m.sharedSecrets?.includes(name)).map((m) => m.id)
  }

  // Renombrar un secreto en todos los bots que lo usan
  renameSecret(from: string, to: string): void {
    for (const m of this.metas.values()) {
      if (m.sharedSecrets?.includes(from)) m.sharedSecrets = m.sharedSecrets.map((n) => (n === from ? to : n))
    }
    this.save()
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
  listBots(): Array<PublicBotMeta & { status: BotStatus; startedAt: number | null; memoryMb: number | null; runtimeKind: string | null }> {
    this.reload()
    return Array.from(this.metas.values()).map((m) => {
      const rt = this.runtimes.get(m.id)
      let kind: string | null = null
      try { kind = resolveKind(m.runtime, this.getBotDir(m.id)) } catch { /* carpeta borrada */ }
      return {
        ...publicMeta(m),
        status: rt?.status ?? 'offline',
        startedAt: rt?.startedAt ?? null,
        memoryMb: rt?.memoryMb ?? null,
        runtimeKind: kind,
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

  // Carpeta donde vive y corre el bot (si el bot está dentro de una
  // carpeta del repo, es esa subcarpeta)
  getBotDir(id: number): string {
    const meta = this.getMeta(id)
    if (!meta) throw new Error('Bot no encontrado')
    const root = path.join(this.baseDir, `bot_${id}`)
    return meta.subdir ? path.join(root, meta.subdir) : root
  }

  // Raíz del repositorio clonado (para git pull, rama, commit y borrar)
  getRepoDir(id: number): string {
    if (!this.getMeta(id)) throw new Error('Bot no encontrado')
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
    subdir?: string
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

    const repoDir = path.join(this.baseDir, `bot_${id}`)
    let botDir = repoDir

    // Si es git, clona el repo directo a la carpeta destino (git crea la carpeta)
    if (meta.source === 'git' && meta.repo) {
      // El enlace puede ser a una carpeta del repo (…/tree/main/mi-bot):
      // se clona el repo en esa rama y el bot corre desde esa carpeta
      const ref = parseRepoUrl(meta.repo)
      const subdir = (input.subdir?.trim().replace(/^\/+|\/+$/g, '') || ref.subdir) ?? null
      meta.repo = ref.repo
      if (ref.branch) meta.branch = ref.branch
      if (subdir) {
        if (!isValidSubdir(subdir)) throw new Error('URL de repositorio no válida: la carpeta del bot tiene caracteres no permitidos')
        meta.subdir = subdir
        botDir = path.join(repoDir, subdir)
      }
      // Solo URLs de repositorio reconocibles (https:// o git@host:ruta).
      // Además se llama a git SIN shell y con "--" para que la URL nunca
      // se interprete como comando ni como opción de git.
      if (!isValidRepoUrl(meta.repo) || (meta.branch && !/^[\w.-]+$/.test(meta.branch))) {
        throw new Error('URL de repositorio no válida: usa https://... o git@host:usuario/repo.git')
      }
      try {
        const branchArgs = meta.branch ? ['--branch', meta.branch] : []
        execFileSync('git', ['clone', '--depth', '1', ...branchArgs, '--', meta.repo, repoDir], {
          stdio: 'pipe',
        })
      } catch (err) {
        const e = asError(err)
        // Limpia y propaga con el detalle real
        fs.rmSync(repoDir, { recursive: true, force: true })
        const detail = e.stderr?.toString() || e.stdout?.toString() || e.message || ''
        throw new Error(`Error clonando repo: ${detail}`.trim())
      }
      if (meta.subdir && !(fs.existsSync(botDir) && fs.statSync(botDir).isDirectory())) {
        fs.rmSync(repoDir, { recursive: true, force: true })
        throw new Error(`Error clonando repo: la carpeta "${meta.subdir}" no existe en el repositorio${meta.branch ? ` (rama ${meta.branch})` : ''}`)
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
      const current = parseEnvFile(path.join(botDir, '.env'))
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
      .map(([k, v]) => `${k}=${formatEnvValue(v)}`)
      .join('\n')
    fs.writeFileSync(path.join(botDir, '.env'), content)
  }

  // ── Eliminar ──────────────────────────────────────────
  async deleteBot(id: number): Promise<void> {
    this.stopBot(id)
    fs.rmSync(this.getRepoDir(id), { recursive: true, force: true })
    this.metas.delete(id)
    this.runtimes.delete(id)
    removeLogs('bots', id)
    this.save()
  }

  // ── Ejecuta un comando auxiliar y envía su salida a la consola ──
  private spawnCmd(id: number, cmd: string, args: string[]): Promise<void> {
    return new Promise((resolve, reject) => {
      const dir = this.getBotDir(id)
      const child = spawn(cmd, args, { cwd: dir, shell: true, env: this.envFor(id) })
      const sink = (d: Buffer) => this.pushLog(id, d.toString().replace(/\n+$/, ''))
      child.stdout?.on('data', sink)
      child.stderr?.on('data', sink)
      child.on('error', (e) => reject(e))
      child.on('close', (code) =>
        code === 0 ? resolve() : reject(new Error(`${cmd} salió con código ${code}`)),
      )
    })
  }

  // Descarga la versión del lenguaje si hace falta y la deja lista
  private async ensureToolchain(id: number): Promise<void> {
    const meta = this.metas.get(id)
    const dir = this.getBotDir(id)
    const kind = resolveKind(meta?.runtime, dir)
    const version = meta?.runtime?.version
    if (!kind || !version || version === 'system' || !runtimeInfo(kind).downloadable) return
    if (this.runtimesStore.isInstalled(kind, version)) return
    await this.runtimesStore.ensure(kind, version, (l) => this.pushLog(id, l))
  }

  // Instala dependencias o compila según el lenguaje, con la salida en la consola
  // Python: entorno virtual .venv (con la versión elegida) + pip install
  private async installDeps(id: number, opts: { dev?: boolean } = {}): Promise<void> {
    const dir = this.getBotDir(id)
    const meta = this.metas.get(id)
    const kind = resolveKind(meta?.runtime, dir)
    await this.ensureToolchain(id)
    if (kind === 'python') {
      const want = meta?.runtime?.version && meta.runtime.version !== 'system' ? meta.runtime.version : null
      const py = want ? `python${want}` : 'python3'
      const cfg = path.join(dir, '.venv', 'pyvenv.cfg')
      if (want && fs.existsSync(cfg)) {
        const have = fs.readFileSync(cfg, 'utf8').match(/^version(?:_info)?\s*=\s*(\d+\.\d+)/m)?.[1]
        if (have && have !== want) {
          this.pushLog(id, `[Sistema] El entorno es de Python ${have}; se rehace con Python ${want}...`)
          fs.rmSync(path.join(dir, '.venv'), { recursive: true, force: true })
        }
      }
      if (!fs.existsSync(path.join(dir, '.venv', 'bin', 'python'))) {
        this.pushLog(id, `[Sistema] Creando entorno de Python (.venv con ${py})...`)
        try {
          await this.spawnCmd(id, py, ['-m', 'venv', '.venv'])
        } catch (err) {
          fs.rmSync(path.join(dir, '.venv'), { recursive: true, force: true })
          this.pushLog(id, `[Error] No se pudo crear el entorno de Python. En el servidor: sudo apt install ${want ? `python${want}-venv` : 'python3-venv'}`)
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
    const steps = kind ? installSteps(kind, dir, opts) : []
    if (!steps.length) {
      this.pushLog(id, '[Sistema] No hay dependencias que instalar ni nada que compilar.')
      return
    }
    for (const st of steps) {
      this.pushLog(id, `[Sistema] ${st.label}...`)
      await this.spawnCmd(id, st.cmd, st.args)
    }
    this.pushLog(id, '[Sistema] Listo: dependencias instaladas.')
  }

  private needsInstall(id: number): boolean {
    const dir = this.getBotDir(id)
    return kindNeedsInstall(resolveKind(this.metas.get(id)?.runtime, dir), dir)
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

    try {
      await this.ensureToolchain(id)
    } catch (err) {
      rt.status = 'crashed'
      rt.emit('status', rt.status)
      this.pushLog(id, `[Error] No se pudo preparar el lenguaje: ${errMsg(err)}`)
      return
    }

    if (this.needsInstall(id)) {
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
    // Entorno limpio + lenguaje + secretos compartidos + .env del bot
    const env = this.envFor(id)

    let proc: ChildProcess
    try {
      // Sin shell para que el stdin llegue directo al proceso del bot
      // (comando parseado: "npm start" -> ['npm','start'])
      const missing = missingEntry(meta.runCommand, botDir)
      if (missing) {
        rt.status = 'crashed'
        rt.emit('status', rt.status)
        this.pushLog(id, `[Panel] ${missing}`)
        return
      }
      for (const w of envWarnings(env)) this.pushLog(id, `[Panel] Ojo: ${w}`)
      // Con && | ; se usa shell; si no, directo (comando parseado: "npm start" -> ['npm','start'])
      const { cmd, args } = buildSpawn(meta.runCommand)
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
    // Errores típicos → explicación clara (una vez por arranque)
    const shown = new Set<string>()
    let fatal: string | null = null
    const onOut = (d: Buffer) => {
      const text = d.toString()
      this.pushLog(id, `${tag} ${text.trim()}`)
      const h = hintFor(text)
      if (!h || shown.has(h.key)) return
      shown.add(h.key)
      let msg = h.text
      if (h.key === 'discord-token' && !Object.keys(env).some((k) => /TOKEN/i.test(k))) {
        msg = 'Discord rechazó el token, y este bot no tiene ninguna variable de token. Agrega DISCORD_TOKEN (o el nombre que use tu código) '
          + 'en Variables de entorno con el token del bot, o pon el token en el código.'
      }
      this.pushLog(id, `[Panel] ${msg}`)
      if (h.fatal) fatal = msg
    }
    proc.stdout?.on('data', onOut)
    proc.stderr?.on('data', onOut)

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
      if (inMaintenance()) {
        rt.status = 'crashed'
        rt.emit('status', rt.status)
        this.pushLog(id, `${tag} Salió (code=${code ?? signal}). Modo mantenimiento: no se reinicia solo.`)
        return
      }
      // Error que no se arregla reiniciando: se detiene y se explica
      if (fatal) {
        rt.status = 'crashed'
        rt.emit('status', rt.status)
        this.pushLog(id, `${tag} Salió (code=${code ?? signal}). No se reinicia solo: arregla lo de arriba y dale Iniciar.`)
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
      rt.memoryMb = null
      rt.overLimit = 0
      rt.memoryRestarts = 0
      this.runtimes.set(id, rt)
    }
    return rt
  }

  private fmtTime(d = new Date()): string {
    const p = (n: number) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
  }

  // Línea en la consola del bot (también la usan los backups)
  log(id: number, line: string): void { this.pushLog(id, line) }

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
      killTree(target, 'SIGTERM')
      // Fuerza a los pocos segundos si no terminó (usamos el proc capturado,
      // no rt.proc, para no matar un proceso nuevo si se reinicia entretanto)
      setTimeout(() => {
        try { killTree(target, 'SIGKILL') } catch {}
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
    const botDir = this.getRepoDir(id)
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
    const botDir = this.getRepoDir(id)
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
      execFileSync('git', ['clean', '-fdx', '-e', '.env', '-e', '.venv'], { cwd: botDir, stdio: 'pipe' }).toString().trim()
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
    const cwd = this.getRepoDir(id)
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
    meta.env = parseEnvFile(path.join(dir, '.env'))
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

  // Detiene todos los bots (al apagar el backend, evita huérfanos).
  // Les da unos segundos para cerrar y al que no hizo caso lo mata.
  async stopAll(graceMs = 5000): Promise<void> {
    if (this.memTimer) { clearInterval(this.memTimer); this.memTimer = null }
    const procs = [...this.runtimes.values()].map((rt) => rt.proc).filter((p): p is ChildProcess => !!p?.pid)
    for (const rt of this.runtimes.values()) rt.stopRequested = true
    for (const p of procs) { try { killTree(p, 'SIGTERM') } catch {} }
    const alive = () => procs.some((p) => p.exitCode === null && p.signalCode === null) || procsInBotDirs(this.baseDir).length > 0
    const until = Date.now() + graceMs
    while (alive() && Date.now() < until) await new Promise((r) => setTimeout(r, 200))
    for (const p of procs) { try { killTree(p, 'SIGKILL') } catch {} }
    this.reapOrphans()
  }

  // Mata los procesos que quedaron corriendo en carpetas de bots sin que
  // el panel los controle (de un panel anterior que se cayó o reinició).
  reapOrphans(): number {
    const mine = new Set<number>()
    for (const rt of this.runtimes.values()) if (rt.proc?.pid && rt.proc.exitCode === null) mine.add(rt.proc.pid)
    let n = 0
    for (const pid of procsInBotDirs(this.baseDir)) {
      if (mine.has(pid)) continue
      try { process.kill(pid, 'SIGKILL'); n++ } catch { /* ya terminó o no es nuestro */ }
    }
    if (n) console.warn(`[bots] ${n} proceso(s) de bots huérfanos cerrados`)
    return n
  }

  // ── File manager (botFiles.ts) ───────────────────────
  listFiles(id: number, dir = '') { return botFiles.listFiles(this.getBotDir(id), dir) }
  readFile(id: number, relPath: string) { return botFiles.readFile(this.getBotDir(id), relPath) }
  writeFile(id: number, relPath: string, content: string): void { botFiles.writeFile(this.getBotDir(id), relPath, content) }
  deletePath(id: number, relPath: string): void { botFiles.deletePath(this.getBotDir(id), relPath) }
  uploadFile(id: number, relPath: string, buffer: Buffer): string { return botFiles.uploadFile(this.getBotDir(id), relPath, buffer) }
}

export const botManager = new BotManager(BOT_CONFIG.baseDir)
