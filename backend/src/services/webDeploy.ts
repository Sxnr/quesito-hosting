// =========================================================
// PUBLICAR SITIOS DESDE GITHUB — Cada push a la rama elegida (o el
// botón "Publicar ahora") baja el código, corre el comando de build
// si hay uno (npm run build, por ejemplo) y publica la carpeta
// elegida (dist, public, build…). Queda un historial con la salida
// de cada publicación.
// =========================================================

import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { spawn, execFileSync } from 'child_process'
import type { Pool } from 'pg'
import { encrypt, decrypt } from '../utils/secretBox'
import { PUBLISH_DIR, GIT_ENV, repoWithToken, gitErrorText, hideCredentials, type WebHostingManager, type SiteRow } from './webhosting'

export const BRANCH = /^[\w./-]{1,100}$/
const MAX_OUTPUT = 64 * 1024
const BUILD_TIMEOUT_MS = 15 * 60_000
const KEEP_DEPLOYS = 30

export const webHookPath = (id: number) => `/api/hooks/github/web/${id}`

// Lo que hereda el build: nada de los secretos del panel
const SAFE_ENV = ['PATH', 'HOME', 'LANG', 'LC_ALL', 'TZ', 'TMPDIR', 'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY',
  'http_proxy', 'https_proxy', 'no_proxy', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'NODE_USE_ENV_PROXY']
// Sin NODE_ENV=production: si no, "npm ci" se salta las devDependencies (Vite, TypeScript…)
// y el build falla. Cada herramienta pone su propio modo producción al construir.
function buildEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { CI: 'true' }
  for (const k of SAFE_ENV) if (process.env[k] !== undefined) env[k] = process.env[k]
  return { ...env, ...extra }
}

// Nombres que no se dejan pisar desde las variables del build
const RESERVED_ENV = new Set(['PATH', 'HOME', 'CI', 'NODE_OPTIONS', 'LD_PRELOAD', 'LD_LIBRARY_PATH', 'SHELL', 'USER', 'PWD'])
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,99}$/
const bad = (message: string) => Object.assign(new Error(message), { statusCode: 400 })

/** Lee un .env pegado: NOMBRE=valor por línea; ignora comentarios y "export "; quita comillas */
export function parseBuildEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim()
    if (!t || t.startsWith('#')) continue
    const m = /^(?:export\s+)?([^=\s]+)\s*=\s*(.*)$/.exec(t)
    if (!m) throw bad(`Línea no válida: «${t.slice(0, 40)}». Usa NOMBRE=valor`)
    const [, k, rawV] = m
    if (!ENV_NAME.test(k)) throw bad(`Nombre de variable no válido: ${k.slice(0, 40)}`)
    if (RESERVED_ENV.has(k.toUpperCase())) throw bad(`${k} la pone el panel, no se puede cambiar`)
    let v = rawV
    const quoted = v.length > 1 && ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")))
    if (quoted) v = v.slice(1, -1)
    if (v.length > 8000) throw bad(`El valor de ${k} es demasiado largo`)
    out[k] = v
  }
  if (Object.keys(out).length > 100) throw bad('Máximo 100 variables')
  return out
}

function siteBuildEnv(site: SiteRow): Record<string, string> {
  try { return site.build_env_enc ? JSON.parse(decrypt(site.build_env_enc)) as Record<string, string> : {} }
  catch { return {} }
}

// Quita usuario:token de una URL de git antes de mostrarla
export function safeRemote(url: string | null): string | null {
  if (!url) return null
  return url.replace(/^(https?:\/\/)[^@/]+@/i, '$1')
}

export interface DeployInfo { trigger: 'push' | 'manual'; by?: string | null; commit?: string | null; message?: string | null }

export class WebDeployService {
  private running = new Map<number, { again: DeployInfo | null }>()

  constructor(private db: Pool, private web: WebHostingManager) {}

  private git(dir: string, args: string[], timeout = 120_000): string {
    return execFileSync('git', ['-C', dir, ...args], { stdio: 'pipe', timeout, env: GIT_ENV }).toString().trim()
  }

  isGit(site: SiteRow) { return fs.existsSync(path.join(site.root_dir, '.git')) }

  head(site: SiteRow): { branch: string | null; commit: string | null; message: string | null; remote: string | null } {
    if (!this.isGit(site)) return { branch: null, commit: null, message: null, remote: null }
    const tryGit = (a: string[]) => { try { return this.git(site.root_dir, a, 10_000) } catch { return null } }
    return {
      branch: tryGit(['rev-parse', '--abbrev-ref', 'HEAD']),
      commit: tryGit(['rev-parse', '--short', 'HEAD']),
      message: tryGit(['log', '-1', '--format=%s']),
      remote: safeRemote(tryGit(['remote', 'get-url', 'origin'])),
    }
  }

  async status(id: number) {
    const site = await this.web.getSite(id)
    if (!site) return null
    const { rows } = await this.db.query(
      `SELECT id, started_at, finished_at, trigger, by_user, commit, message, status
         FROM web_deploys WHERE site_id = $1 ORDER BY id DESC LIMIT 15`, [id])
    return {
      git: this.isGit(site),
      head: this.head(site),
      webhook: !!site.deploy_secret_enc,
      path: webHookPath(id),
      branch: site.deploy_branch ?? null,
      buildCommand: site.build_command ?? null,
      publishDir: site.publish_dir ?? null,
      buildEnvNames: Object.keys(siteBuildEnv(site)),
      running: this.running.has(id),
      deploys: rows,
    }
  }

  async output(siteId: number, deployId: number): Promise<string | null> {
    const { rows } = await this.db.query('SELECT output FROM web_deploys WHERE id = $1 AND site_id = $2', [deployId, siteId])
    return rows[0]?.output ?? null
  }

  async configure(id: number, patch: { branch?: string | null; buildCommand?: string | null; publishDir?: string | null; token?: string | null; buildEnv?: string | null }) {
    const site = await this.web.getSite(id)
    if (!site) throw Object.assign(new Error('Sitio no encontrado'), { statusCode: 404 })
    // Token nuevo (o vencido): se reescribe la URL del remoto
    if (patch.token?.trim() && this.isGit(site)) {
      const plain = safeRemote(this.git(site.root_dir, ['remote', 'get-url', 'origin'], 10_000))
      if (plain) this.git(site.root_dir, ['remote', 'set-url', 'origin', repoWithToken(plain, patch.token)], 10_000)
    }
    const sets: string[] = []
    const vals: unknown[] = []
    if (patch.branch !== undefined) {
      const b = patch.branch?.trim() || null
      if (b && !BRANCH.test(b)) throw Object.assign(new Error('Nombre de rama no válido'), { statusCode: 400 })
      vals.push(b); sets.push(`deploy_branch = $${vals.length}`)
    }
    if (patch.buildCommand !== undefined) {
      const c = patch.buildCommand?.trim() || null
      if (c && (c.length > 300 || /[\r\n]/.test(c))) throw Object.assign(new Error('Comando de build no válido (una línea, máximo 300 caracteres)'), { statusCode: 400 })
      vals.push(c); sets.push(`build_command = $${vals.length}`)
    }
    if (patch.publishDir !== undefined) {
      const d = patch.publishDir?.trim().replace(/^\/+|\/+$/g, '') || null
      if (d && !PUBLISH_DIR.test(d)) throw Object.assign(new Error('Carpeta no válida (por ejemplo: dist, public o build)'), { statusCode: 400 })
      vals.push(d); sets.push(`publish_dir = $${vals.length}`)
    }
    if (typeof patch.buildEnv === 'string') {
      // Vacío = borrar todas. Un valor "••••" = mantener el que ya estaba
      const prev = siteBuildEnv(site)
      const next = parseBuildEnv(patch.buildEnv)
      for (const [k, v] of Object.entries(next)) if (/^•+$/.test(v) && k in prev) next[k] = prev[k]
      vals.push(Object.keys(next).length ? encrypt(JSON.stringify(next)) : null); sets.push(`build_env_enc = $${vals.length}`)
    }
    if (!sets.length) return
    vals.push(id)
    await this.db.query(`UPDATE web_sites SET ${sets.join(', ')} WHERE id = $${vals.length}`, vals)
    // La carpeta publicada y el modo app (rutas a index.html) van en la config de nginx
    if (patch.publishDir !== undefined || patch.buildCommand !== undefined) await this.web.republish(id)
  }

  /** Activa el webhook: devuelve el secreto UNA vez */
  async enableWebhook(id: number): Promise<string> {
    const secret = crypto.randomBytes(24).toString('hex')
    await this.db.query('UPDATE web_sites SET deploy_secret_enc = $1 WHERE id = $2', [encrypt(secret), id])
    return secret
  }

  async disableWebhook(id: number) {
    await this.db.query('UPDATE web_sites SET deploy_secret_enc = NULL WHERE id = $1', [id])
  }

  /** Publica en segundo plano. Si ya hay una en curso, se hace una más al terminar. */
  deploy(id: number, info: DeployInfo): 'started' | 'queued' {
    const cur = this.running.get(id)
    if (cur) { cur.again = info; return 'queued' }
    this.running.set(id, { again: null })
    void (async () => {
      let next: DeployInfo | null = info
      while (next) {
        const job = next
        await this.run(id, job).catch(() => { /* queda en el historial */ })
        next = this.running.get(id)?.again ?? null
        if (next) this.running.set(id, { again: null })
      }
      this.running.delete(id)
    })()
    return 'started'
  }

  isRunning(id: number) { return this.running.has(id) }

  private async run(id: number, info: DeployInfo): Promise<boolean> {
    const site = await this.web.getSite(id)
    if (!site) return false
    const { rows } = await this.db.query(
      `INSERT INTO web_deploys (site_id, trigger, by_user, commit, message) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [id, info.trigger, info.by ?? null, info.commit ?? null, info.message ?? null])
    const deployId = rows[0].id as number
    let out = ''
    const log = (s: string) => {
      out += s.endsWith('\n') ? s : s + '\n'
      if (out.length > MAX_OUTPUT) out = '[…recortado…]\n' + out.slice(-MAX_OUTPUT)
    }
    const started = Date.now()
    let ok = false
    try {
      if (!this.isGit(site)) throw new Error('Este sitio no viene de un repositorio Git')
      const branch = site.deploy_branch || this.head(site).branch
      if (!branch || branch === 'HEAD' || !BRANCH.test(branch)) throw new Error('No se sabe qué rama publicar: elige una')
      log(`$ git fetch origin ${branch}`)
      log(this.git(site.root_dir, ['fetch', '--depth', '1', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`]) || '(sin salida)')
      // El sitio queda igual al repositorio (lo editado a mano en el panel se pierde)
      log(this.git(site.root_dir, ['checkout', '-B', branch, `refs/remotes/origin/${branch}`]))
      log(this.git(site.root_dir, ['reset', '--hard', `refs/remotes/origin/${branch}`]))
      const head = this.head(site)
      log(`Versión publicada: ${head.commit} · ${head.message ?? ''}`)
      if (site.build_command) {
        log(`\n$ ${site.build_command}`)
        await this.shell(site.root_dir, site.build_command, log, siteBuildEnv(site))
      }
      if (site.publish_dir) {
        const full = path.join(site.root_dir, site.publish_dir)
        if (!fs.existsSync(full)) throw new Error(`La carpeta a publicar "${site.publish_dir}" no existe después del build`)
      }
      await this.web.republish(id)
      log(`\nListo en ${((Date.now() - started) / 1000).toFixed(1)} s.`)
      ok = true
      await this.db.query(
        `UPDATE web_deploys SET status='ok', finished_at=NOW(), output=$2, commit=COALESCE(commit,$3), message=COALESCE(message,$4) WHERE id=$1`,
        [deployId, out, head.commit, head.message])
    } catch (err) {
      const e = err as Error & { stderr?: Buffer }
      const raw = (e.stderr?.toString() || e.message).trim()
      log(`\n✗ ${/could not read username|authentication failed|terminal prompts disabled|repository not found/i.test(raw) ? gitErrorText(raw, true) : hideCredentials(raw)}`)
      await this.db.query(`UPDATE web_deploys SET status='error', finished_at=NOW(), output=$2 WHERE id=$1`, [deployId, out])
    }
    // Se guardan las últimas KEEP_DEPLOYS publicaciones por sitio
    await this.db.query(
      `DELETE FROM web_deploys WHERE site_id = $1 AND id NOT IN (SELECT id FROM web_deploys WHERE site_id = $1 ORDER BY id DESC LIMIT ${KEEP_DEPLOYS})`, [id])
    return ok
  }

  private shell(cwd: string, cmd: string, log: (s: string) => void, extra: Record<string, string> = {}): Promise<void> {
    return new Promise((resolve, reject) => {
      const child = spawn('sh', ['-c', cmd], { cwd, env: buildEnv(extra), detached: true })
      const timer = setTimeout(() => {
        try { process.kill(-child.pid!, 'SIGKILL') } catch { /* ya terminó */ }
        reject(new Error('El build tardó más de 15 minutos y se cortó'))
      }, BUILD_TIMEOUT_MS)
      child.stdout.on('data', (d: Buffer) => log(d.toString()))
      child.stderr.on('data', (d: Buffer) => log(d.toString()))
      child.on('error', (e) => { clearTimeout(timer); reject(e) })
      child.on('close', (code) => {
        clearTimeout(timer)
        code === 0 ? resolve() : reject(new Error(`El build terminó con código ${code}`))
      })
    })
  }
}
