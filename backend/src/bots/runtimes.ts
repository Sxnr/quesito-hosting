// =========================================================
// Bots — lenguajes (runtimes) y sus versiones
// ---------------------------------------------------------
// Cada bot puede elegir con qué corre: Node, Bun, Deno, Python,
// Java, Go, Rust o un comando propio. Las versiones de Node, Bun,
// Deno y Go se descargan solas (archivos oficiales, con suma de
// verificación cuando el proyecto la publica) a <BOTS_DIR>/.runtimes.
// Python, Java y Rust usan lo instalado en el servidor.
// =========================================================

import fs from 'fs'
import os from 'os'
import path from 'path'
import crypto from 'crypto'
import { execFileSync, spawnSync } from 'child_process'
import AdmZip from 'adm-zip'
import { listJavaRuntimes } from '../minecraft/serverLayout'

export type RuntimeKind = 'node' | 'bun' | 'deno' | 'python' | 'java' | 'go' | 'rust' | 'custom'

export interface BotRuntimeChoice {
  kind: RuntimeKind | 'auto'
  /** 'system' = lo que haya en el servidor; si no, número de versión */
  version?: string
}

export interface RuntimeInfo {
  kind: RuntimeKind
  name: string
  /** Archivos que delatan este lenguaje */
  detect: string[]
  /** Comando de arranque sugerido */
  defaultRun: string
  /** Se descargan versiones (si no, solo las del servidor) */
  downloadable: boolean
  hint: string
}

export const RUNTIMES: RuntimeInfo[] = [
  { kind: 'node', name: 'Node.js', detect: ['package.json'], defaultRun: 'npm start', downloadable: true,
    hint: 'discord.js, Eris y la mayoría de bots de JavaScript o TypeScript.' },
  { kind: 'bun', name: 'Bun', detect: ['bun.lockb', 'bun.lock', 'bunfig.toml'], defaultRun: 'bun run start', downloadable: true,
    hint: 'Alternativa rápida a Node que también corre TypeScript sin compilar.' },
  { kind: 'deno', name: 'Deno', detect: ['deno.json', 'deno.jsonc'], defaultRun: 'deno run -A main.ts', downloadable: true,
    hint: 'TypeScript sin configurar nada, con permisos explícitos.' },
  { kind: 'python', name: 'Python', detect: ['requirements.txt', 'pyproject.toml', 'main.py', 'bot.py'], defaultRun: 'python main.py', downloadable: false,
    hint: 'discord.py, nextcord, pycord. Usa un entorno virtual propio por bot.' },
  { kind: 'java', name: 'Java', detect: ['pom.xml', 'build.gradle', 'build.gradle.kts'], defaultRun: 'java -jar bot.jar', downloadable: false,
    hint: 'JDA o Javacord. Con Maven o Gradle se compila solo al instalar.' },
  { kind: 'go', name: 'Go', detect: ['go.mod'], defaultRun: './.quesito-bot', downloadable: true,
    hint: 'discordgo o arikawa. Se compila a un solo ejecutable al instalar.' },
  { kind: 'rust', name: 'Rust', detect: ['Cargo.toml'], defaultRun: 'cargo run --release', downloadable: false,
    hint: 'serenity o twilight. Necesita cargo instalado en el servidor (rustup).' },
  { kind: 'custom', name: 'Otro (comando propio)', detect: [], defaultRun: './start.sh', downloadable: false,
    hint: 'Cualquier otro lenguaje: el panel solo ejecuta el comando que escribas.' },
]

export const RUNTIME_KINDS = new Set<string>(RUNTIMES.map((r) => r.kind))
export const runtimeInfo = (k: RuntimeKind) => RUNTIMES.find((r) => r.kind === k)!

// Orden de detección: lo más específico primero (Bun y Deno antes que Node)
const DETECT_ORDER: RuntimeKind[] = ['bun', 'deno', 'node', 'go', 'rust', 'java', 'python']

export function detectKind(dir: string): RuntimeKind | null {
  const has = (f: string) => fs.existsSync(path.join(dir, f))
  for (const k of DETECT_ORDER) if (runtimeInfo(k).detect.some(has)) return k
  try {
    if (fs.readdirSync(dir).some((f) => f.endsWith('.jar'))) return 'java'
  } catch { /* carpeta vacía o inexistente */ }
  return null
}

export function resolveKind(choice: BotRuntimeChoice | undefined, dir: string): RuntimeKind | null {
  if (choice && choice.kind !== 'auto') return choice.kind
  return detectKind(dir)
}

// Una versión escrita a mano: solo números y puntos (o "system")
export function validVersion(kind: RuntimeKind, v: string | undefined): boolean {
  if (!v || v === 'system') return true
  if (kind === 'java') return /^\d{1,2}$/.test(v)
  if (kind === 'python') return /^3\.\d{1,2}$/.test(v)
  return /^\d{1,3}(\.\d{1,3}){0,2}$/.test(v)
}

// ── Carpetas ────────────────────────────────────────────
const ARCH = os.arch() === 'arm64' ? 'arm64' : 'x64'

export class RuntimeStore {
  private installing = new Map<string, Promise<string>>()
  private remoteCache = new Map<string, { at: number; list: string[] }>()

  constructor(private dir: string, private fetcher: typeof fetch = fetch) {}

  private home(kind: RuntimeKind, version: string) {
    return path.join(this.dir, kind, version)
  }

  /** Versiones ya descargadas */
  installed(kind: RuntimeKind): string[] {
    try {
      return fs.readdirSync(path.join(this.dir, kind))
        .filter((v) => fs.existsSync(path.join(this.home(kind, v), '.ok')))
        .sort(cmpVersionDesc)
    } catch { return [] }
  }

  /** Versión que trae el servidor (texto corto) o null si no está */
  systemVersion(kind: RuntimeKind): string | null {
    const probe: Record<string, [string, string[]]> = {
      node: ['node', ['--version']], bun: ['bun', ['--version']], deno: ['deno', ['--version']],
      python: ['python3', ['--version']], go: ['go', ['version']], rust: ['cargo', ['--version']],
      java: ['java', ['-version']],
    }
    const p = probe[kind]
    if (!p) return null
    // java -version escribe en stderr
    const r = spawnSync(p[0], p[1], { timeout: 5000, encoding: 'utf8' })
    if (r.error || r.status !== 0) return null
    const out = `${r.stdout ?? ''}${r.stderr ?? ''}`
    return out.match(/\d+\.\d+(\.\d+)?/)?.[0] ?? null
  }

  /** Pythons y Javas instalados en el servidor */
  localChoices(kind: RuntimeKind): string[] {
    if (kind === 'python') {
      const found = new Set<string>()
      for (const d of ['/usr/bin', '/usr/local/bin']) {
        try {
          for (const f of fs.readdirSync(d)) {
            const m = f.match(/^python(3\.\d{1,2})$/)
            if (m) found.add(m[1])
          }
        } catch { /* sigue */ }
      }
      return [...found].sort(cmpVersionDesc)
    }
    if (kind === 'java') {
      return listJavaRuntimes(process.env.JAVA_PATH || 'java').map((j) => String(j.major)).reverse()
    }
    return []
  }

  /** Versiones que se pueden descargar (las más nuevas de cada rama) */
  async remoteChoices(kind: RuntimeKind): Promise<string[]> {
    const cached = this.remoteCache.get(kind)
    if (cached && Date.now() - cached.at < 6 * 3600_000) return cached.list
    let list: string[] = []
    try {
      if (kind === 'node') {
        const idx = await (await this.fetcher('https://nodejs.org/dist/index.json')).json() as Array<{ version: string; lts: string | false }>
        // La última de cada versión mayor LTS, más la actual
        const seen = new Set<string>()
        for (const r of idx) {
          if (!/^v\d+\.\d+\.\d+$/.test(r.version)) continue
          const major = r.version.replace(/^v/, '').split('.')[0]
          if (seen.has(major)) continue
          if (r.lts || seen.size === 0) { seen.add(major); list.push(r.version.replace(/^v/, '')) }
          if (list.length >= 5) break
        }
      } else if (kind === 'go') {
        const rel = await (await this.fetcher('https://go.dev/dl/?mode=json')).json() as Array<{ version: string; stable: boolean }>
        list = rel.filter((r) => r.stable).map((r) => r.version.replace(/^go/, '')).slice(0, 4)
      } else if (kind === 'deno') {
        const t = (await (await this.fetcher('https://dl.deno.land/release-latest.txt')).text()).trim()
        list = [t.replace(/^v/, '')]
      } else if (kind === 'bun') {
        // El registro de npm publica cada versión de Bun (sin límite de consultas)
        const j = await (await this.fetcher('https://registry.npmjs.org/bun/latest')).json() as { version?: string }
        if (j.version) list = [j.version]
      }
    } catch { list = [] }
    if (list.length) this.remoteCache.set(kind, { at: Date.now(), list })
    return list
  }

  /** Carpeta bin de una versión descargada (la descarga si falta) */
  async ensure(kind: RuntimeKind, version: string, log: (l: string) => void = () => {}): Promise<string> {
    if (!runtimeInfo(kind).downloadable) throw new Error(`${runtimeInfo(kind).name} no se descarga desde el panel`)
    if (!validVersion(kind, version) || version === 'system') throw new Error('Versión no válida')
    const home = this.home(kind, version)
    const bin = binDir(kind, home)
    if (fs.existsSync(path.join(home, '.ok'))) return bin
    const key = `${kind}@${version}`
    const running = this.installing.get(key)
    if (running) return running
    const job = this.download(kind, version, home, log).then(() => bin)
      .finally(() => this.installing.delete(key))
    this.installing.set(key, job)
    return job
  }

  private async download(kind: RuntimeKind, version: string, home: string, log: (l: string) => void) {
    const { url, sha256, type } = await this.source(kind, version)
    log(`[Sistema] Descargando ${runtimeInfo(kind).name} ${version}...`)
    const tmp = `${home}.part`
    fs.rmSync(tmp, { recursive: true, force: true })
    fs.mkdirSync(tmp, { recursive: true })
    const archive = path.join(tmp, `pkg.${type}`)
    const res = await this.fetcher(url)
    if (!res.ok || !res.body) throw new Error(`No se pudo descargar (${res.status})`)
    const buf = Buffer.from(await res.arrayBuffer())
    if (sha256) {
      const got = crypto.createHash('sha256').update(buf).digest('hex')
      if (got !== sha256) throw new Error('La descarga no coincide con su suma de verificación')
    }
    fs.writeFileSync(archive, buf)
    log(`[Sistema] Descomprimiendo (${(buf.length / 1048576).toFixed(0)} MB)...`)
    const out = path.join(tmp, 'x')
    fs.mkdirSync(out)
    if (type === 'zip') new AdmZip(archive).extractAllTo(out, true)
    else execFileSync('tar', ['-xf', archive, '-C', out, '--no-same-owner'], { stdio: 'pipe' })
    fs.rmSync(archive)
    // Todos traen una carpeta raíz (node-v…, go, bun-linux-x64) salvo deno
    const entries = fs.readdirSync(out)
    const root = entries.length === 1 && fs.statSync(path.join(out, entries[0])).isDirectory()
      ? path.join(out, entries[0]) : out
    fs.rmSync(home, { recursive: true, force: true })
    fs.mkdirSync(path.dirname(home), { recursive: true })
    fs.renameSync(root, home)
    for (const exe of ['bun', 'deno']) {
      const p = path.join(home, exe)
      if (fs.existsSync(p)) fs.chmodSync(p, 0o755)
    }
    fs.writeFileSync(path.join(home, '.ok'), new Date().toISOString())
    fs.rmSync(tmp, { recursive: true, force: true })
    log(`[Sistema] ${runtimeInfo(kind).name} ${version} listo.`)
  }

  private async source(kind: RuntimeKind, version: string): Promise<{ url: string; sha256?: string; type: 'tar' | 'zip' }> {
    if (kind === 'node') {
      // "22" → la última 22.x
      let v = version
      if (!/^\d+\.\d+\.\d+$/.test(v)) {
        const idx = await (await this.fetcher('https://nodejs.org/dist/index.json')).json() as Array<{ version: string }>
        const hit = idx.find((r) => r.version.replace(/^v/, '').startsWith(`${v}.`))
        if (!hit) throw new Error(`No existe Node ${version}`)
        v = hit.version.replace(/^v/, '')
      }
      const file = `node-v${v}-linux-${ARCH}.tar.xz`
      const sums = await (await this.fetcher(`https://nodejs.org/dist/v${v}/SHASUMS256.txt`)).text()
      const sha = sums.split('\n').find((l) => l.endsWith(`  ${file}`))?.split(/\s+/)[0]
      return { url: `https://nodejs.org/dist/v${v}/${file}`, sha256: sha, type: 'tar' }
    }
    if (kind === 'go') {
      const rel = await (await this.fetcher('https://go.dev/dl/?mode=json&include=all')).json() as
        Array<{ version: string; files: Array<{ filename: string; os: string; arch: string; sha256: string; kind: string }> }>
      const want = rel.find((r) => r.version === `go${version}`) ?? rel.find((r) => r.version.startsWith(`go${version}.`))
      const f = want?.files.find((x) => x.os === 'linux' && x.arch === (ARCH === 'x64' ? 'amd64' : 'arm64') && x.kind === 'archive')
      if (!f) throw new Error(`No existe Go ${version}`)
      return { url: `https://go.dev/dl/${f.filename}`, sha256: f.sha256, type: 'tar' }
    }
    if (kind === 'bun') {
      const file = `bun-linux-${ARCH === 'x64' ? 'x64' : 'aarch64'}.zip`
      const base = `https://github.com/oven-sh/bun/releases/download/bun-v${version}`
      let sha: string | undefined
      try {
        const sums = await (await this.fetcher(`${base}/SHASUMS256.txt`)).text()
        sha = sums.split('\n').find((l) => l.trim().endsWith(file))?.split(/\s+/)[0]
      } catch { /* sin sumas */ }
      return { url: `${base}/${file}`, sha256: sha, type: 'zip' }
    }
    if (kind === 'deno') {
      const file = `deno-${ARCH === 'x64' ? 'x86_64' : 'aarch64'}-unknown-linux-gnu.zip`
      const base = `https://github.com/denoland/deno/releases/download/v${version}`
      let sha: string | undefined
      try {
        const t = await (await this.fetcher(`${base}/${file}.sha256sum`)).text()
        sha = t.trim().split(/\s+/)[0]
      } catch { /* sin sumas */ }
      return { url: `${base}/${file}`, sha256: sha && /^[a-f0-9]{64}$/.test(sha) ? sha : undefined, type: 'zip' }
    }
    throw new Error('Sin descarga para este lenguaje')
  }

  remove(kind: RuntimeKind, version: string) {
    if (!validVersion(kind, version) || version === 'system') throw new Error('Versión no válida')
    fs.rmSync(this.home(kind, version), { recursive: true, force: true })
  }

  /** Carpetas a poner primero en el PATH para esta elección */
  pathFor(kind: RuntimeKind, version: string | undefined): string[] {
    if (!version || version === 'system') return []
    if (kind === 'java') {
      const j = listJavaRuntimes(process.env.JAVA_PATH || 'java').find((r) => String(r.major) === version)
      return j ? [path.dirname(fs.realpathSync(j.path))] : []
    }
    if (!runtimeInfo(kind).downloadable) return []
    const home = this.home(kind, version)
    return fs.existsSync(path.join(home, '.ok')) ? [binDir(kind, home)] : []
  }

  isInstalled(kind: RuntimeKind, version: string | undefined): boolean {
    if (!version || version === 'system' || !runtimeInfo(kind).downloadable) return true
    return fs.existsSync(path.join(this.home(kind, version), '.ok'))
  }
}

function binDir(kind: RuntimeKind, home: string) {
  return kind === 'node' || kind === 'go' ? path.join(home, 'bin') : home
}

export function cmpVersionDesc(a: string, b: string): number {
  const pa = a.split('.').map(Number); const pb = b.split('.').map(Number)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pb[i] ?? 0) - (pa[i] ?? 0)
    if (d) return d
  }
  return 0
}

// ── Instalar dependencias / compilar según el lenguaje ───
export interface InstallStep { label: string; cmd: string; args: string[] }

export function installSteps(kind: RuntimeKind, dir: string, opts: { dev?: boolean } = {}): InstallStep[] {
  const has = (f: string) => fs.existsSync(path.join(dir, f))
  switch (kind) {
    case 'node':
      return has('package.json')
        ? [{ label: `npm install${opts.dev ? '' : ' --omit=dev'}`, cmd: 'npm', args: ['install', '--no-audit', '--no-fund', ...(opts.dev ? [] : ['--omit=dev'])] }]
        : []
    case 'bun':
      return has('package.json') ? [{ label: 'bun install', cmd: 'bun', args: ['install'] }] : []
    case 'deno':
      return []
    case 'go':
      return has('go.mod') ? [{ label: 'go build', cmd: 'go', args: ['build', '-o', '.quesito-bot', '.'] }] : []
    case 'rust':
      return has('Cargo.toml') ? [{ label: 'cargo build --release', cmd: 'cargo', args: ['build', '--release'] }] : []
    case 'java':
      if (has('gradlew')) return [{ label: 'gradle build', cmd: 'sh', args: ['./gradlew', 'build', '-x', 'test', '--no-daemon'] }]
      if (has('build.gradle') || has('build.gradle.kts')) return [{ label: 'gradle build', cmd: 'gradle', args: ['build', '-x', 'test'] }]
      if (has('pom.xml')) return [{ label: 'mvn package', cmd: 'mvn', args: ['-q', 'package', '-DskipTests'] }]
      return []
    default:
      return []
  }
}

/** ¿Falta instalar o compilar antes de arrancar? */
export function needsInstall(kind: RuntimeKind | null, dir: string): boolean {
  const has = (f: string) => fs.existsSync(path.join(dir, f))
  switch (kind) {
    case 'node': case 'bun': return has('package.json') && !has('node_modules')
    case 'python': return !has('.venv')
    case 'go': return has('go.mod') && !has('.quesito-bot')
    case 'rust': return has('Cargo.toml') && !has('target/release')
    case 'java': return (has('pom.xml') && !has('target')) || ((has('build.gradle') || has('build.gradle.kts')) && !has('build'))
    default: return false
  }
}
