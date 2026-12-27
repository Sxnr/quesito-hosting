// =========================================================
// RED DE SERVIDORES (proxy Velocity)
// ---------------------------------------------------------
// Un proxy Velocity es la única puerta de entrada: los amigos se
// conectan a él y pasan entre servidores (lobby, survival,
// minijuegos…) con /server, sin desconectarse.
//
//  - El panel escribe velocity.toml (bind, [servers], try) y el
//    forwarding.secret (reenvío "modern": el proxy le pasa al
//    servidor el nombre y la skin reales, firmados con el secreto).
//  - Cada servidor de atrás (Paper/Purpur 1.19+) queda con
//    velocity activado en config/paper-global.yml, online-mode=false
//    y server-ip=127.0.0.1: SOLO se puede entrar pasando por el
//    proxy (si su puerto quedara abierto, cualquiera podría entrar
//    con cualquier nombre).
//  - Al sacarlo de la red se deja todo como estaba.
// BungeeCord no se ofrece: su reenvío no es seguro y Velocity lo
// reemplaza con ventaja.
// =========================================================

import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { compareVersions } from './manage'
import { readProperties } from './players'

export const PROXY_SOFTWARE = ['velocity']
export const BACKEND_SOFTWARE = ['paper', 'purpur', 'folia']
export const isProxy = (software: string) => PROXY_SOFTWARE.includes(software)

// Java que necesita cada Velocity: 4.x → 25, 3.4/3.5 → 21, más viejos → 17
export function proxyJava(version: string): number {
  const [major, minor] = version.split('.').map((n) => parseInt(n, 10) || 0)
  if (major >= 4) return 25
  if (major === 3 && minor >= 4) return 21
  return 17
}

export class ProxyError extends Error {
  constructor(message: string, public status = 400) { super(message) }
}

const NAME_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/

// "Mi Survival!" → "mi-survival" (nombre del servidor dentro del proxy: /server mi-survival)
export function serverKey(name: string, taken: string[] = []): string {
  const base = name.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'servidor'
  let key = /^[a-z0-9]/.test(base) ? base : `s-${base}`
  for (let i = 2; taken.includes(key); i++) key = `${base.slice(0, 20)}-${i}`
  return key
}

export function validKey(key: string): string {
  if (!NAME_RE.test(key)) throw new ProxyError('Nombre no válido: minúsculas, números, - y _ (máx. 32)')
  return key
}

// ¿Este servidor puede ir detrás del proxy?
export function backendProblem(row: { software: string; version: string; edition: string; launch_type?: string | null }): string | null {
  if (row.edition === 'bedrock') return 'Bedrock no se puede conectar a Velocity'
  if (isProxy(row.software)) return 'Un proxy no puede ir detrás de otro'
  if (!BACKEND_SOFTWARE.includes(row.software)) {
    return row.software === 'fabric' || row.software === 'forge' || row.software === 'neoforge'
      ? 'Por ahora solo Paper y Purpur (con mods hace falta un mod extra como FabricProxy-Lite)'
      : 'Solo Paper y Purpur se pueden conectar (Spigot y Vanilla no tienen el reenvío seguro)'
  }
  if (/^1\.\d+/.test(row.version) && compareVersions(row.version, '1.19') < 0) return 'Necesita 1.19 o más nuevo'
  return null
}

// ── forwarding.secret ──────────────────────────────────

export function ensureSecret(proxyDir: string): string {
  const file = path.join(proxyDir, 'forwarding.secret')
  try {
    const s = fs.readFileSync(file, 'utf8').trim()
    if (s.length >= 12) return s
  } catch { /* no existe */ }
  const s = crypto.randomBytes(18).toString('base64url')
  fs.mkdirSync(proxyDir, { recursive: true })
  fs.writeFileSync(file, s, { mode: 0o600 })
  return s
}

// ── velocity.toml ──────────────────────────────────────

export interface ProxyServer { key: string; port: number }

const DEFAULT_TOML = `# Configuración de Velocity (creada por Quesito Hosting).
# El panel administra "bind" y las secciones servers y forced-hosts; lo demás puedes cambiarlo.
config-version = "2.7"
bind = "0.0.0.0:25577"
motd = "<#f59e0b>Quesito Hosting"
show-max-players = 100
online-mode = true
force-key-authentication = true
prevent-client-proxy-connections = false
player-info-forwarding-mode = "modern"
forwarding-secret-file = "forwarding.secret"
announce-forge = false
kick-existing-players = false
ping-passthrough = "DISABLED"
sample-players-in-ping = false
enable-player-address-logging = true

[servers]
try = []

[forced-hosts]

[advanced]
compression-threshold = 256
compression-level = -1
login-ratelimit = 3000
connection-timeout = 5000
read-timeout = 30000
haproxy-protocol = false
tcp-fast-open = false
bungee-plugin-message-channel = true
show-ping-requests = false
failover-on-unexpected-server-disconnect = true
announce-proxy-commands = true
log-command-executions = false
log-player-connections = true
accepts-transfers = false

[query]
enabled = false
port = 25577
map = "Velocity"
show-plugins = false
`

const q = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`

// Reemplaza el contenido de una sección [nombre] (hasta la próxima sección)
export function setSection(toml: string, name: string, body: string): string {
  const lines = toml.split('\n')
  const start = lines.findIndex((l) => l.trim() === `[${name}]`)
  if (start === -1) return `${toml.replace(/\n*$/, '\n')}\n[${name}]\n${body}\n`
  let end = lines.length
  for (let i = start + 1; i < lines.length; i++) if (/^\s*\[[^\]]+\]\s*$/.test(lines[i])) { end = i; break }
  // Se conserva la línea en blanco antes de la siguiente sección
  return [...lines.slice(0, start + 1), ...body.split('\n'), '', ...lines.slice(end)].join('\n').replace(/\n{3,}/g, '\n\n')
}

// Cambia una clave de la parte de arriba (antes de la primera sección)
export function setTopKey(toml: string, key: string, value: string): string {
  const lines = toml.split('\n')
  const firstSection = lines.findIndex((l) => /^\s*\[[^\]]+\]\s*$/.test(l))
  const top = firstSection === -1 ? lines.length : firstSection
  const re = new RegExp(`^\\s*${key.replace(/[-]/g, '\\-')}\\s*=`)
  const i = lines.slice(0, top).findIndex((l) => re.test(l))
  if (i !== -1) lines[i] = `${key} = ${value}`
  else lines.splice(top, 0, `${key} = ${value}`)
  return lines.join('\n')
}

export function readTopKey(toml: string, key: string): string | null {
  const m = toml.match(new RegExp(`^\\s*${key.replace(/[-]/g, '\\-')}\\s*=\\s*"?([^"\\n]*)"?\\s*$`, 'm'))
  return m ? m[1] : null
}

export function writeVelocityConfig(proxyDir: string, opts: { port: number; servers: ProxyServer[] }): void {
  const file = path.join(proxyDir, 'velocity.toml')
  let toml = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : DEFAULT_TOML
  toml = setTopKey(toml, 'bind', q(`0.0.0.0:${opts.port}`))
  // Sin reenvío "modern" los servidores de atrás no aceptan a nadie
  toml = setTopKey(toml, 'player-info-forwarding-mode', q('modern'))
  const servers = opts.servers.map((s) => `${validKey(s.key)} = ${q(`127.0.0.1:${s.port}`)}`)
  servers.push(`try = [${opts.servers.map((s) => q(s.key)).join(', ')}]`)
  toml = setSection(toml, 'servers', servers.join('\n'))
  // Los forced-hosts de ejemplo apuntan a servidores que no existen
  toml = setSection(toml, 'forced-hosts', '')
  fs.mkdirSync(proxyDir, { recursive: true })
  fs.writeFileSync(file, toml)
}

// ── Servidores de atrás ────────────────────────────────

// Edita (o crea) el bloque proxies.velocity de config/paper-global.yml
export function setPaperVelocity(serverDir: string, opts: { enabled: boolean; secret: string }): void {
  const file = path.join(serverDir, 'config', 'paper-global.yml')
  const want: Record<string, string> = {
    enabled: String(opts.enabled),
    'online-mode': 'true',
    secret: `'${opts.secret.replace(/'/g, "''")}'`,
  }
  if (!fs.existsSync(file)) {
    if (!opts.enabled) return
    fs.mkdirSync(path.dirname(file), { recursive: true })
    // Paper completa el resto de la configuración al arrancar
    fs.writeFileSync(file, `proxies:\n  velocity:\n${Object.entries(want).map(([k, v]) => `    ${k}: ${v}`).join('\n')}\n`)
    return
  }
  const lines = fs.readFileSync(file, 'utf8').split('\n')
  const indent = (l: string) => l.length - l.trimStart().length
  const p = lines.findIndex((l) => /^proxies:\s*$/.test(l))
  if (p === -1) {
    lines.push('proxies:', '  velocity:', ...Object.entries(want).map(([k, v]) => `    ${k}: ${v}`))
  } else {
    // Fin del bloque "proxies:" (siguiente línea sin sangría)
    let end = lines.length
    for (let i = p + 1; i < lines.length; i++) if (lines[i].trim() && indent(lines[i]) === 0) { end = i; break }
    let v = -1
    for (let i = p + 1; i < end; i++) if (/^ {2}velocity:\s*$/.test(lines[i])) { v = i; break }
    if (v === -1) {
      lines.splice(end, 0, '  velocity:', ...Object.entries(want).map(([k, val]) => `    ${k}: ${val}`))
    } else {
      let vEnd = end
      for (let i = v + 1; i < end; i++) if (lines[i].trim() && indent(lines[i]) <= 2) { vEnd = i; break }
      for (const [k, val] of Object.entries(want)) {
        const at = lines.slice(v + 1, vEnd).findIndex((l) => new RegExp(`^ {4}${k}:`).test(l))
        if (at !== -1) lines[v + 1 + at] = `    ${k}: ${val}`
        else { lines.splice(vEnd, 0, `    ${k}: ${val}`); vEnd++ }
      }
    }
  }
  fs.writeFileSync(file, lines.join('\n'))
}

export function readPaperVelocity(serverDir: string): { enabled: boolean; secret: string } | null {
  try {
    const text = fs.readFileSync(path.join(serverDir, 'config', 'paper-global.yml'), 'utf8')
    const block = text.match(/^ {2}velocity:\s*\n((?: {4}.*\n?)*)/m)?.[1] ?? ''
    const enabled = /^ {4}enabled:\s*true/m.test(block)
    const raw = block.match(/^ {4}secret:[ \t]*(.*)$/m)?.[1]?.trim() ?? ''
    // YAML con comillas simples: 'a''b' → a'b
    const secret = raw.startsWith("'") && raw.endsWith("'") && raw.length >= 2
      ? raw.slice(1, -1).replace(/''/g, "'")
      : raw.replace(/^"|"$/g, '')
    return { enabled, secret }
  } catch {
    return null
  }
}

function setProps(dir: string, patch: Record<string, string>): void {
  const file = path.join(dir, 'server.properties')
  let text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
  for (const [k, v] of Object.entries(patch)) {
    const re = new RegExp(`^${k.replace(/[-.]/g, '\\$&')}=.*$`, 'm')
    text = re.test(text) ? text.replace(re, `${k}=${v}`) : `${text.replace(/\n?$/, '\n')}${k}=${v}\n`
  }
  fs.writeFileSync(file, text)
}

export interface PrevProps { onlineMode: string | null; serverIp: string | null }

// Devuelve los valores que tenía, para dejarlos igual al sacarlo de la red
export function linkBackend(serverDir: string, secret: string): PrevProps {
  const props = readProperties(serverDir)
  const prev = { onlineMode: props['online-mode'] ?? null, serverIp: props['server-ip'] ?? null }
  setPaperVelocity(serverDir, { enabled: true, secret })
  setProps(serverDir, { 'online-mode': 'false', 'server-ip': '127.0.0.1' })
  return prev
}

export function unlinkBackend(serverDir: string, prev?: PrevProps): void {
  setPaperVelocity(serverDir, { enabled: false, secret: '' })
  const ip = prev?.serverIp ?? ''
  setProps(serverDir, {
    'online-mode': prev?.onlineMode === 'false' ? 'false' : 'true',
    // Si antes no tenía nada (o justo 127.0.0.1), queda escuchando en todas
    'server-ip': ip === '127.0.0.1' ? '' : ip,
  })
}

// ¿El servidor de atrás quedó bien configurado? (por si alguien lo tocó a mano)
export function backendHealth(serverDir: string, secret: string): string[] {
  const issues: string[] = []
  const v = readPaperVelocity(serverDir)
  if (!v?.enabled) issues.push('Velocity no está activado en config/paper-global.yml')
  else if (v.secret !== secret) issues.push('El secreto no coincide con el del proxy')
  const props = readProperties(serverDir)
  if (props['online-mode'] !== 'false') issues.push('online-mode debería estar en false')
  if (props['server-ip'] !== '127.0.0.1') issues.push('server-ip debería ser 127.0.0.1 (si no, se puede entrar sin pasar por el proxy)')
  return issues
}
