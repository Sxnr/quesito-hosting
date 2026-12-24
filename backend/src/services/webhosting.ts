// =========================================================
// WEB HOSTING SERVICE — Sitios web nativos en el host
// Cada sitio es una carpeta en el disco del servidor, servida
// por el Nginx del host (y php-fpm nativo si se habilita PHP).
// Sin Docker.
// =========================================================

import { execSync, execFileSync } from 'child_process'
import { helper, isRoot } from '../utils/privileged'
import { EventEmitter } from 'events'
import path from 'path'
import fs from 'fs'
import type { Pool } from 'pg'
import { WEB_MODULE_CONFIG } from '../config/webhosting'
import { safeResolve } from '../utils/safePath'
import { cloudflareService, normalizeSubdomain } from './cloudflare'
import { isReservedSubdomain, subdomainTaken } from './subdomains'
import { MC_CONFIG } from '../config/minecraft'
import { asError, errMsg } from '../utils/errors'
import { isValidRepoUrl } from '../utils/gitUrl'

// ── Plantillas de sitio (backend/templates/web/<id>) ─────
export const WEB_TEMPLATES_DIR = path.join(__dirname, '../../templates/web')
export interface WebTemplate { id: string; name: string; php: boolean; description: string }
export function listWebTemplates(): WebTemplate[] {
  try { return JSON.parse(fs.readFileSync(path.join(WEB_TEMPLATES_DIR, 'index.json'), 'utf8')) } catch { return [] }
}

export interface SiteRow {
  id: number
  name: string
  root_dir: string
  publish_dir?: string | null
  deploy_branch?: string | null
  build_command?: string | null
  deploy_secret_enc?: string | null
  build_env_enc?: string | null
  php_enabled: boolean
  php_version: string | null
  fpm_port: number | null
  ssl: boolean
  status: string
  created_by: number | null
  subdomain?: string | null
  dns_created?: boolean
}


// Config de Nginx de un sitio. Siempre deja pasar /.well-known/acme-challenge
// (para emitir y renovar certificados); con SSL y certificado, el puerto 80
// solo redirige a https. Igual que deploy/sin-root/quesito-helper.
export function buildNginxConf(
  site: Pick<SiteRow, 'id' | 'name' | 'root_dir' | 'php_enabled' | 'fpm_port' | 'ssl'> & Partial<Pick<SiteRow, 'build_command'>>,
  cert: { fullchain: string; privkey: string } | null,
  acmeDir = WEB_MODULE_CONFIG.acmeDir,
): string {
  const php = site.php_enabled
    ? `    location ~ \\.php$ {\n      include snippets/fastcgi-php.conf;\n      fastcgi_pass 127.0.0.1:${site.fpm_port};\n    }`
    : `    location ~ \\.php$ { return 403; }`
  const acme = `    location ^~ /.well-known/acme-challenge/ { root ${acmeDir}; default_type text/plain; }`
  const body = [
    `    root ${site.root_dir};`,
    `    index index.html index.htm index.php;`,
    `    location / {`,
    // Sitios con build (React, Vue…): las rutas de la app caen en index.html
    `        try_files $uri $uri/ ${isSpa(site) ? '/index.html' : '=404'};`,
    `    }`,
    // Archivos ocultos (.git, .env, papelera, versiones…) nunca se sirven.
    // Va antes que PHP: nginx usa la primera regla que calza.
    `    location ~ /\\.(?!well-known) { return 404; }`,
    php,
    `    access_log /var/log/nginx/completo-web-${site.id}.log;`,
    `    error_log /var/log/nginx/completo-web-${site.id}.error.log;`,
  ].join('\n')
  if (site.ssl && cert) {
    return [
      `server {`, `    listen 80;`, `    server_name ${site.name};`, acme,
      `    location / { return 301 https://$host$request_uri; }`, `}`,
      `server {`, `    listen 443 ssl http2;`, `    server_name ${site.name};`,
      `    ssl_certificate ${cert.fullchain};`, `    ssl_certificate_key ${cert.privkey};`,
      `    ssl_protocols TLSv1.2 TLSv1.3;`, `    ssl_session_cache shared:quesito_ssl:10m;`,
      `    add_header Strict-Transport-Security "max-age=31536000" always;`,
      acme, body, `}`, ``,
    ].join('\n')
  }
  return [`server {`, `    listen 80;`, `    server_name ${site.name};`, acme, body, `}`, ``].join('\n')
}

function certPaths(domain: string): { fullchain: string; privkey: string } | null {
  const dir = path.join(WEB_MODULE_CONFIG.letsencryptLive, domain)
  const fullchain = path.join(dir, 'fullchain.pem')
  return fs.existsSync(fullchain) ? { fullchain, privkey: path.join(dir, 'privkey.pem') } : null
}

// Texto = sin bytes nulos al principio (cualquier extensión, o sin ella)
function isTextFile(p: string): boolean {
  const fd = fs.openSync(p, 'r')
  try {
    const buf = Buffer.alloc(8192)
    return !buf.subarray(0, fs.readSync(fd, buf, 0, buf.length, 0)).includes(0)
  } finally { fs.closeSync(fd) }
}

// Traduce los errores típicos de certbot a algo accionable
export function sslHint(raw: string): string {
  const m = raw.toLowerCase()
  if (m.includes('nxdomain') || m.includes('dns problem')) return 'El dominio no existe o todavía no apunta a tu IP (revisa el DNS).'
  if (m.includes('timeout') || m.includes('connection refused') || m.includes('fetching http'))
    return 'Let\'s Encrypt no pudo entrar al sitio por el puerto 80: ábrelo en el router (TCP 80 y 443 hacia este equipo).'
  if (m.includes('too many') || m.includes('rate limit')) return 'Let\'s Encrypt limitó los intentos para este dominio. Espera una hora y vuelve a probar.'
  if (m.includes('unauthorized') || m.includes('404')) return 'Let\'s Encrypt llegó a otro servidor: el dominio no apunta a esta casa (o Cloudflare lo está desviando).'
  const last = raw.trim().split('\n').filter(Boolean).slice(-2).join(' ')
  return 'No se pudo emitir el certificado: ' + (last || 'error desconocido')
}

// ── Git: repos privados con token y errores en simple ─────
/** git nunca se queda esperando usuario/contraseña: falla y se explica */
export const GIT_ENV: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: 'echo', SSH_ASKPASS: 'echo' }

const TOKEN = /^[A-Za-z0-9_-]{20,255}$/

/** Mete el token en la URL https (así lo aceptan GitHub, GitLab y Gitea) */
export function repoWithToken(repo: string, token?: string | null): string {
  const t = token?.trim()
  if (!t) return repo
  if (!TOKEN.test(t)) throw Object.assign(new Error('El token no tiene un formato válido: cópialo entero, sin espacios'), { statusCode: 400 })
  let u: URL
  try { u = new URL(repo) } catch { throw Object.assign(new Error('La URL del repositorio no es válida'), { statusCode: 400 }) }
  if (u.protocol !== 'https:') throw Object.assign(new Error('Con token, la URL tiene que empezar con https://'), { statusCode: 400 })
  u.username = 'x-access-token'
  u.password = t
  return u.toString()
}

/** Quita usuario/token de cualquier texto antes de mostrarlo */
export function hideCredentials(text: string): string {
  return text.replace(/(https?:\/\/)[^@\s/]+@/gi, '$1')
}

/** Traduce los errores típicos de git a algo entendible */
export function gitErrorText(raw: string, hadToken: boolean): string {
  const m = raw.toLowerCase()
  if (m.includes('could not read username') || m.includes('terminal prompts disabled') || m.includes('authentication failed')
      || m.includes('invalid username or password') || m.includes('repository not found') || m.includes('not found')) {
    return hadToken
      ? 'GitHub rechazó el token: revisa que no haya vencido y que tenga permiso de lectura ("Contents: Read") sobre ese repositorio, o que la URL esté bien escrita.'
      : 'El repositorio es privado o la URL está mal escrita. Si es privado, toca «¿El repositorio es privado?» y pega un token de acceso.'
  }
  if (m.includes('could not resolve host')) return 'No se pudo llegar a GitHub: revisa la conexión a internet del servidor.'
  if (m.includes('timed out') || m.includes('etimedout')) return 'GitHub tardó demasiado en responder. Vuelve a intentarlo en un rato.'
  return hideCredentials(raw.trim().split('\n').filter(Boolean).slice(-2).join(' ')) || 'error desconocido'
}

// Clona un repositorio (git crea la carpeta). Si falla, no deja restos.
function cloneRepo(repo: string, dest: string, token?: string | null): void {
  const url = repoWithToken(repo, token)
  try {
    execFileSync('git', ['clone', '--depth', '1', '--', url, dest], { stdio: 'pipe', timeout: 120_000, env: GIT_ENV })
  } catch (err) {
    fs.rmSync(dest, { recursive: true, force: true })
    const e = asError(err)
    const detail = gitErrorText(e.stderr?.toString() || e.message || '', !!token?.trim())
    throw Object.assign(new Error(`No se pudo clonar el repositorio: ${detail}`), { statusCode: 400 })
  }
}

// ── PHP: versiones instaladas y carpeta publicada ────────
export const PHP_VERSION = /^[5-9]\.\d$/
const PHP_ETC = process.env.PHP_ETC_DIR || '/etc/php'

export function listPhpVersions(dir = PHP_ETC): string[] {
  try {
    return fs.readdirSync(dir)
      .filter((v) => PHP_VERSION.test(v) && fs.existsSync(path.join(dir, v, 'fpm', 'pool.d')))
      .sort((a, b) => Number(b) - Number(a))
  } catch { return [] }
}

// Carpeta que publica Nginx: la del sitio, o una subcarpeta (dist, public…)
// si se eligió y existe (antes del primer build se sirve la raíz).
export const PUBLISH_DIR = /^(?!.*(?:^|\/)\.\.?(?:\/|$))[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/
export function publishedRoot(site: Pick<SiteRow, 'root_dir' | 'publish_dir'>): string {
  const sub = site.publish_dir?.trim()
  if (!sub || !PUBLISH_DIR.test(sub)) return site.root_dir
  const full = path.join(site.root_dir, sub)
  return fs.existsSync(full) && fs.statSync(full).isDirectory() ? full : site.root_dir
}

/** Sitio construido (tiene comando de build): se sirve como app de una página */
export function isSpa(site: Partial<Pick<SiteRow, 'build_command'>>): boolean {
  return !!site.build_command?.trim()
}

/** El sitio sin el secreto del webhook (para mandarlo al navegador) */
export function publicSite<T extends Partial<SiteRow>>(site: T): Omit<T, 'deploy_secret_enc' | 'build_env_enc'> & { deploy_webhook: boolean } {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { deploy_secret_enc, build_env_enc, ...rest } = site
  return { ...rest, deploy_webhook: !!deploy_secret_enc }
}

// Página de bienvenida para sitios vacíos
function welcomePage(name: string): string {
  const safe = name.replace(/[<>&"]/g, '')
  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${safe}</title>
<style>body{margin:0;min-height:100dvh;display:grid;place-items:center;font-family:system-ui,sans-serif;background:#0f0e0d;color:#f4f1ec}
main{text-align:center;padding:24px}p{color:#a39b90}code{color:#ffb347}</style></head>
<body><main><h1>${safe}</h1><p>El sitio está listo. Sube tus archivos o reemplaza <code>index.html</code> desde el panel.</p></main></body></html>
`
}

export class WebHostingManager extends EventEmitter {
  private db: Pool
  private sites: Map<number, SiteRow> = new Map()
  private phpProcesses: Map<number, any> = new Map()

  constructor(db: Pool) { super(); this.db = db }

  async init(): Promise<void> {
    fs.mkdirSync(WEB_MODULE_CONFIG.baseDir, { recursive: true })
    const { rows } = await this.db.query<SiteRow>('SELECT * FROM web_sites ORDER BY id ASC')
    for (const r of rows) this.sites.set(r.id, r)
    console.log(`✅ WebHostingManager: ${rows.length} sitios cargados`)
    this.upgradeConfigs(rows)
  }

  /** Configs viejas tenían la regla de archivos ocultos después de la de PHP: se reescriben una vez */
  private upgradeConfigs(rows: SiteRow[]): void {
    let changed = 0
    for (const site of rows) {
      if (site.status !== 'online') continue
      try {
        const conf = fs.readFileSync(this.nginxConfPath(site.id, site.name), 'utf8')
        const php = conf.indexOf('location ~ \\.php$')
        const hidden = conf.indexOf('location ~ /\\.(?!well-known)')
        if (php >= 0 && hidden > php) { this.writeNginxConfig(site); changed++ }
      } catch { /* sin config o sin permiso de lectura: se arregla al próximo cambio */ }
    }
    if (changed) {
      try { this.reloadNginx(); console.log(`🔒 Web: ${changed} config(s) de nginx actualizadas`) }
      catch (e) { console.error('No se pudo recargar nginx:', (e as Error).message) }
    }
  }

  // ── Helpers de Nginx ────────────────────────────────────
  private nginxConfPath(id: number, name: string): string {
    return path.join(WEB_MODULE_CONFIG.nginxAvailable, `completo-web-${id}-${name}`)
  }

  private nginxEnabledPath(id: number, name: string): string {
    return path.join(WEB_MODULE_CONFIG.nginxEnabled, `completo-web-${id}-${name}`)
  }

  private writeNginxConfig(site: SiteRow): void {
    const root = publishedRoot(site)
    // Sin root: el helper genera el archivo con datos validados
    if (!isRoot()) {
      helper(['nginx-site', 'write', String(site.id), site.name, root,
        site.php_enabled ? String(site.fpm_port) : '0', site.ssl ? '1' : '0', isSpa(site) ? '1' : '0'])
      return
    }
    fs.writeFileSync(this.nginxConfPath(site.id, site.name), buildNginxConf({ ...site, root_dir: root }, certPaths(site.name)))
    const enabled = this.nginxEnabledPath(site.id, site.name)
    if (fs.existsSync(enabled)) fs.unlinkSync(enabled)
    fs.symlinkSync(this.nginxConfPath(site.id, site.name), enabled)
  }

  private removeNginxConfig(site: SiteRow): void {
    if (!isRoot()) { helper(['nginx-site', 'remove', String(site.id), site.name]); return }
    for (const p of [this.nginxEnabledPath(site.id, site.name), this.nginxConfPath(site.id, site.name)]) {
      if (fs.existsSync(p)) fs.unlinkSync(p)
    }
  }

  private reloadNginx(): void {
    // Sin root, "systemctl reload nginx" (el valor de los .env antiguos) no
    // funciona: se recarga por quesito-helper. Solo un comando distinto se respeta.
    const custom = (process.env.NGINX_RELOAD_CMD || '').trim()
    if (!isRoot() && (!custom || /^(sudo\s+)?systemctl\s+(reload|restart)\s+nginx(\.service)?$/.test(custom))) {
      try { helper(['reload', 'nginx']) } catch (e) { throw new Error('No se pudo recargar Nginx: ' + (e as Error).message) }
      return
    }
    try { execSync(WEB_MODULE_CONFIG.nginxReloadCmd, { timeout: 10000 }) }
    catch (e) { throw new Error('No se pudo recargar Nginx: ' + errMsg(e)) }
  }

  // ── PHP-FPM (nativo, una versión por sitio) ─────────────
  // Cada versión instalada tiene su carpeta /etc/php/<versión>/fpm/pool.d
  private poolsDir(version: string | null | undefined): string {
    if (version && PHP_VERSION.test(version)) return path.join(PHP_ETC, version, 'fpm', 'pool.d')
    return WEB_MODULE_CONFIG.phpFpmPoolsDir
  }

  private phpPoolPath(site: SiteRow): string {
    return path.join(this.poolsDir(site.php_version), `completo-web-${site.id}.conf`)
  }

  private writePhpPool(site: SiteRow): void {
    if (!site.php_enabled) return
    const root = publishedRoot(site)
    if (!isRoot()) {
      helper(['php-pool', 'write', String(site.id), String(site.fpm_port), root,
        ...(site.php_version && PHP_VERSION.test(site.php_version) ? [site.php_version] : [])])
      return
    }
    const pool = [
      `[completo-web-${site.id}]`,
      `user = www-data`,
      `group = www-data`,
      `listen = 127.0.0.1:${site.fpm_port}`,
      `pm = dynamic`,
      `pm.max_children = 5`,
      `pm.start_servers = 2`,
      `pm.min_spare_servers = 1`,
      `pm.max_spare_servers = 3`,
      `chdir = ${root}`,
      ``,
    ].join('\n')
    fs.mkdirSync(this.poolsDir(site.php_version), { recursive: true })
    fs.writeFileSync(this.phpPoolPath(site), pool)
  }

  // Borra el pool del sitio en TODAS las versiones (por si se cambió de versión)
  private removePhpPool(site: SiteRow): void {
    if (!isRoot()) { try { helper(['php-pool', 'remove', String(site.id)]) } catch { /* sin php-fpm */ } return }
    for (const dir of [WEB_MODULE_CONFIG.phpFpmPoolsDir, ...listPhpVersions().map((v) => this.poolsDir(v))]) {
      const p = path.join(dir, `completo-web-${site.id}.conf`)
      if (fs.existsSync(p)) fs.unlinkSync(p)
    }
  }

  private reloadPhpFpm(version?: string | null): void {
    const v = version && PHP_VERSION.test(version) ? version : null
    if (!isRoot()) { try { helper(['reload', 'php', ...(v ? [v] : [])]) } catch { /* php-fpm puede no estar instalado */ } return }
    try { execFileSync('systemctl', ['reload', `php${v ?? '8.2'}-fpm`], { timeout: 10000, stdio: 'pipe' }) }
    catch { /* php-fpm puede no estar instalado */ }
  }

  /** Versiones de PHP-FPM instaladas en el servidor */
  phpVersions(): string[] { return listPhpVersions() }

  /** Activa, apaga o cambia la versión de PHP de un sitio */
  async setPhp(id: number, enabled: boolean, version: string | null): Promise<SiteRow> {
    const site = await this.getSite(id)
    if (!site) throw Object.assign(new Error('Sitio no encontrado'), { statusCode: 404 })
    if (enabled) {
      const installed = listPhpVersions()
      if (!version || !PHP_VERSION.test(version)) throw Object.assign(new Error('Versión de PHP no válida'), { statusCode: 400 })
      if (!installed.includes(version)) {
        throw Object.assign(new Error(`PHP ${version} no está instalado en el servidor (sudo apt install php${version}-fpm)`), { statusCode: 400 })
      }
    }
    const before = site.php_version
    const port = enabled ? (site.fpm_port ?? await this._nextFpmPort()) : site.fpm_port
    const { rows } = await this.db.query<SiteRow>(
      'UPDATE web_sites SET php_enabled = $1, php_version = $2, fpm_port = $3 WHERE id = $4 RETURNING *',
      [enabled, enabled ? version : site.php_version, port, id])
    const next = rows[0]
    this.sites.set(id, next)
    this.removePhpPool(site)
    if (next.status === 'online') {
      if (next.php_enabled) this.writePhpPool(next)
      this.writeNginxConfig(next)
      this.reloadNginx()
    }
    if (site.php_enabled) this.reloadPhpFpm(before)
    if (next.php_enabled && (before !== next.php_version || !site.php_enabled)) this.reloadPhpFpm(next.php_version)
    return next
  }

  /** Vuelve a escribir la config del sitio (p. ej. al cambiar la carpeta publicada) */
  async republish(id: number): Promise<void> {
    const site = await this.getSite(id)
    if (!site || site.status !== 'online') return
    this.writeNginxConfig(site)
    if (site.php_enabled) this.writePhpPool(site)
    this.reloadNginx()
    if (site.php_enabled) this.reloadPhpFpm(site.php_version)
  }

  // ── CRUD ────────────────────────────────────────────────
  async createSite(opts: {
    name: string; phpEnabled?: boolean; phpVersion?: string; ssl?: boolean; createdBy?: number; subdomain?: string;
    template?: string; repo?: string; repoToken?: string;
  }): Promise<SiteRow> {
    // Contenido inicial: plantilla, repositorio Git o la página de bienvenida
    const tpl = opts.template ? listWebTemplates().find(t => t.id === opts.template) : undefined
    if (opts.template && !tpl) throw Object.assign(new Error('Plantilla desconocida'), { statusCode: 400 })
    if (tpl?.php) opts = { ...opts, phpEnabled: true }
    // Versión de PHP: la pedida si está instalada; si no, la más nueva que haya
    if (opts.phpEnabled) {
      const installed = listPhpVersions()
      if (installed.length && !installed.includes(opts.phpVersion ?? '')) opts = { ...opts, phpVersion: installed[0] }
    }
    if (opts.repo && !isValidRepoUrl(opts.repo)) {
      throw Object.assign(new Error('URL de repositorio no válida: usa https://... o git@host:usuario/repo.git'), { statusCode: 400 })
    }
    // Subdominio automático: misitio.<dominio del panel> con DNS en Cloudflare
    let sub: string | null = null
    if (opts.subdomain) {
      sub = normalizeSubdomain(opts.subdomain)
      if (!sub || sub.length < 2) throw Object.assign(new Error('Subdominio no válido'), { statusCode: 400 })
      if (isReservedSubdomain(sub)) throw Object.assign(new Error('Ese subdominio está reservado'), { statusCode: 400 })
      if (await subdomainTaken(this.db, sub)) throw Object.assign(new Error('Ese subdominio ya lo usa otro servidor o sitio'), { statusCode: 409 })
      if (!cloudflareService.isConfigured()) throw Object.assign(new Error('Cloudflare no está configurado: no se pueden crear subdominios'), { statusCode: 400 })
      opts = { ...opts, name: `${sub}.${MC_CONFIG.domain}` }
    }
    const dup = await this.db.query('SELECT 1 FROM web_sites WHERE lower(name) = lower($1)', [opts.name])
    if (dup.rowCount) throw Object.assign(new Error('Ya hay un sitio con ese dominio'), { statusCode: 409 })
    const folder = opts.name.toLowerCase().replace(/[^a-z0-9.-]+/g, '-').replace(/^-|-$/g, '') + '-' + Date.now()
    const rootDir = path.join(WEB_MODULE_CONFIG.baseDir, folder)
    fs.mkdirSync(WEB_MODULE_CONFIG.baseDir, { recursive: true })
    if (opts.repo) {
      cloneRepo(opts.repo, rootDir, opts.repoToken)
    } else if (tpl) {
      fs.cpSync(path.join(WEB_TEMPLATES_DIR, tpl.id), rootDir, { recursive: true })
    } else {
      fs.mkdirSync(rootDir, { recursive: true })
      fs.writeFileSync(path.join(rootDir, 'index.html'), welcomePage(opts.name))
    }

    const fpmPort = opts.phpEnabled ? await this._nextFpmPort() : null

    const { rows } = await this.db.query<SiteRow>(
      `INSERT INTO web_sites (name, root_dir, php_enabled, php_version, fpm_port, ssl, created_by, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'offline') RETURNING *`,
      [opts.name, rootDir, opts.phpEnabled ?? false, opts.phpVersion ?? null, fpmPort, opts.ssl ?? false, opts.createdBy ?? null],
    )
    let site = rows[0]
    if (sub) {
      try {
        await cloudflareService.ensureWebRecord(sub)
        const up = await this.db.query<SiteRow>(
          'UPDATE web_sites SET subdomain = $1, dns_created = true WHERE id = $2 RETURNING *', [sub, site.id])
        site = up.rows[0]
      } catch (err) {
        await this.db.query('DELETE FROM web_sites WHERE id = $1', [site.id])
        fs.rmSync(rootDir, { recursive: true, force: true })
        throw new Error('No se pudo crear el subdominio en Cloudflare: ' + (err as Error).message)
      }
    }
    this.sites.set(site.id, site)

    this.writeNginxConfig(site)
    if (site.php_enabled) this.writePhpPool(site)
    this.reloadNginx()
    if (site.php_enabled) this.reloadPhpFpm(site.php_version)

    return site
  }

  async listSites() {
    const { rows } = await this.db.query<SiteRow & { status: string }>('SELECT * FROM web_sites ORDER BY created_at DESC')
    return rows.map(r => ({ ...publicSite(r), git: fs.existsSync(path.join(r.root_dir, '.git')) }))
  }

  /** Trae los últimos cambios del repositorio del sitio (git pull) */
  async gitPull(id: number): Promise<string> {
    const site = await this.getSite(id)
    if (!site) throw Object.assign(new Error('Sitio no encontrado'), { statusCode: 404 })
    if (!fs.existsSync(path.join(site.root_dir, '.git'))) {
      throw Object.assign(new Error('Este sitio no viene de un repositorio Git'), { statusCode: 400 })
    }
    try {
      const out = execFileSync('git', ['-C', site.root_dir, 'pull', '--ff-only'], { stdio: 'pipe', timeout: 120_000, env: GIT_ENV })
      return out.toString().trim() || 'Sin cambios'
    } catch (err) {
      const e = asError(err)
      throw Object.assign(new Error(`git pull falló: ${gitErrorText(e.stderr?.toString() || e.message, true)}`), { statusCode: 400 })
    }
  }

  async getSite(id: number): Promise<SiteRow | null> {
    const { rows } = await this.db.query<SiteRow>('SELECT * FROM web_sites WHERE id=$1', [id])
    return rows[0] || null
  }

  async deleteSite(id: number): Promise<void> {
    const site = await this.getSite(id)
    if (site) {
      this.removeNginxConfig(site)
      this.removePhpPool(site)
      if (site.ssl) this.deleteCert(site.name)
      if (site.subdomain && site.dns_created) {
        try { await cloudflareService.deleteDns(site.subdomain) } catch { /* se borra igual el sitio */ }
      }
      if (fs.existsSync(site.root_dir)) fs.rmSync(site.root_dir, { recursive: true, force: true })
    }
    await this.db.query('DELETE FROM web_sites WHERE id=$1', [id])
    this.sites.delete(id)
    this.reloadNginx()
    if (site?.php_enabled) this.reloadPhpFpm(site.php_version)
  }

  async startSite(id: number): Promise<void> {
    const site = await this.getSite(id)
    if (!site) throw new Error('Sitio no encontrado')
    this.writeNginxConfig(site)
    if (site.php_enabled) this.writePhpPool(site)
    this.reloadNginx()
    if (site.php_enabled) this.reloadPhpFpm(site.php_version)
    await this.db.query("UPDATE web_sites SET status='online' WHERE id=$1", [id])
  }

  async stopSite(id: number): Promise<void> {
    const site = await this.getSite(id)
    if (!site) throw new Error('Sitio no encontrado')
    this.removeNginxConfig(site)
    this.removePhpPool(site)
    this.reloadNginx()
    if (site.php_enabled) this.reloadPhpFpm(site.php_version)
    await this.db.query("UPDATE web_sites SET status='offline' WHERE id=$1", [id])
  }

  // ── SSL (Let's Encrypt) ─────────────────────────────────
  // Emite el certificado por webroot: el sitio tiene que estar publicado y
  // el dominio debe apuntar a esta casa con el puerto 80 abierto.
  async enableSsl(id: number): Promise<{ expires: string | null }> {
    const site = await this.getSite(id)
    if (!site) throw new Error('Sitio no encontrado')
    if (site.status !== 'online') throw new Error('Publica el sitio antes de activar HTTPS')
    if (!site.name.includes('.')) throw new Error('Para HTTPS el sitio necesita un dominio real (ej: misitio.com)')
    // 1. Config con la ruta de verificación (sin SSL todavía)
    this.writeNginxConfig({ ...site, ssl: false })
    this.reloadNginx()
    // 2. Pedir el certificado
    const email = WEB_MODULE_CONFIG.acmeEmail
    try {
      if (isRoot()) {
        fs.mkdirSync(WEB_MODULE_CONFIG.acmeDir, { recursive: true })
        execFileSync('certbot', ['certonly', '--webroot', '-w', WEB_MODULE_CONFIG.acmeDir, '-d', site.name,
          '--non-interactive', '--agree-tos', '--keep-until-expiring',
          ...(email ? ['--email', email] : ['--register-unsafely-without-email'])],
        { timeout: 180_000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
      } else {
        helper(['ssl', 'issue', site.name, ...(email ? [email] : [])], 300_000)
      }
    } catch (e) {
      const msg = (e as { stderr?: string; message: string }).stderr || (e as Error).message
      throw new Error(sslHint(msg))
    }
    const expires = this.sslExpiry(site.name)
    if (!expires) throw new Error('Certbot terminó pero no se encontró el certificado')
    // 3. Config final con https
    await this.db.query('UPDATE web_sites SET ssl = true WHERE id = $1', [id])
    const updated = { ...site, ssl: true }
    this.sites.set(id, updated)
    this.writeNginxConfig(updated)
    this.reloadNginx()
    return { expires }
  }

  async disableSsl(id: number): Promise<void> {
    const site = await this.getSite(id)
    if (!site) throw new Error('Sitio no encontrado')
    await this.db.query('UPDATE web_sites SET ssl = false WHERE id = $1', [id])
    const updated = { ...site, ssl: false }
    this.sites.set(id, updated)
    if (site.status === 'online') { this.writeNginxConfig(updated); this.reloadNginx() }
  }

  private deleteCert(domain: string): void {
    try {
      if (isRoot()) execFileSync('certbot', ['delete', '--cert-name', domain, '--non-interactive'], { stdio: 'ignore', timeout: 60_000 })
      else helper(['ssl', 'delete', domain], 60_000)
    } catch { /* sin certbot o sin certificado */ }
  }

  // Fecha de vencimiento del certificado (ISO) o null si no hay
  sslExpiry(domain: string): string | null {
    try {
      let out: string
      if (isRoot()) {
        const c = certPaths(domain)
        if (!c) return null
        out = execFileSync('openssl', ['x509', '-enddate', '-noout', '-in', c.fullchain], { encoding: 'utf8' })
          .trim().replace(/^notAfter=/, '')
      } else {
        out = helper(['ssl', 'status', domain])
      }
      if (!out || out === 'none') return null
      const d = new Date(out)
      return Number.isNaN(d.getTime()) ? null : d.toISOString()
    } catch { return null }
  }

  private async _nextFpmPort(): Promise<number> {
    const { rows } = await this.db.query<{ fpm_port: number | null }>(
      'SELECT fpm_port FROM web_sites WHERE fpm_port IS NOT NULL ORDER BY fpm_port ASC')
    const used = new Set(rows.map(r => r.fpm_port!))
    let p = WEB_MODULE_CONFIG.fpmBasePort
    while (used.has(p)) p++
    return p
  }

  // ── File manager (mismo disco del host) ──────────────────
  listFiles(id: number, dir = ''): Array<{ name: string; isDir: boolean; size: number | null; modified: string }> {
    const site = this._row(id)
    const target = safeResolve(site.root_dir, dir)
    const entries = fs.readdirSync(target, { withFileTypes: true })
    return entries.map(e => ({
      name: e.name,
      isDir: e.isDirectory(),
      size: e.isFile() ? fs.statSync(path.join(target, e.name)).size : null,
      modified: fs.statSync(path.join(target, e.name)).mtime.toISOString(),
    })).sort((a, b) => (a.isDir === b.isDir) ? a.name.localeCompare(b.name) : (a.isDir ? -1 : 1))
  }

  readFile(id: number, relPath: string): string {
    const site = this._row(id)
    const fp = safeResolve(site.root_dir, relPath)
    if (!fs.statSync(fp).isFile() || !isTextFile(fp)) throw new Error('Archivo no editable')
    return fs.readFileSync(fp, 'utf8')
  }

  writeFile(id: number, relPath: string, content: string): void {
    const site = this._row(id)
    const fp = safeResolve(site.root_dir, relPath)
    fs.mkdirSync(path.dirname(fp), { recursive: true })
    fs.writeFileSync(fp, content, 'utf8')
  }

  deletePath(id: number, relPath: string): void {
    const site = this._row(id)
    const fp = safeResolve(site.root_dir, relPath)
    fs.rmSync(fp, { recursive: true, force: true })
  }

  uploadFile(id: number, relPath: string, data: Buffer): void {
    const site = this._row(id)
    const fp = safeResolve(site.root_dir, relPath)
    fs.mkdirSync(path.dirname(fp), { recursive: true })
    fs.writeFileSync(fp, data)
  }

  private _row(id: number): SiteRow {
    const s = this.sites.get(id)
    if (s) return s
    throw new Error('Sitio no encontrado en memoria')
  }
}
