// =========================================================
// PACK DE MODS PARA LOS AMIGOS
// ---------------------------------------------------------
// Arma, desde la carpeta mods/ del servidor, lo que un amigo
// necesita para entrar:
//   .mrpack → se importa con un clic en Modrinth App, Prism
//             Launcher o ATLauncher (instala el loader solo).
//             Los mods que están en Modrinth van como enlace; el
//             resto se incluye adentro (carpeta overrides/).
//   .zip    → solo los .jar, para copiarlos a mano a .minecraft/mods
// Los mods "solo de servidor" (según Modrinth) no se incluyen.
// El enlace para descargar es público pero firmado y con
// vencimiento; "revocar" invalida todos los anteriores.
// =========================================================

import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import type { Readable } from 'stream'
import yazl from 'yazl'
import { MODRINTH, UA } from './modpacks'

export type ModSide = 'both' | 'server' | 'client' | 'unknown'

export interface PackMod {
  file: string
  title: string
  side: ModSide
  // De dónde la baja el launcher (null = va incluido en el pack)
  url: string | null
  size: number
  sha1: string
  sha512: string
}

export interface PackInfo {
  supported: boolean
  reason?: string
  loader: string | null
  loaderVersion: string | null
  mcVersion: string
  mods: PackMod[]
  included: number        // mods que van en el pack
  skipped: number         // solo de servidor
  bundledMb: number       // MB que van dentro del pack (no están en Modrinth)
}

const LOADER_DEP: Record<string, string> = { fabric: 'fabric-loader', quilt: 'quilt-loader', forge: 'forge', neoforge: 'neoforge' }
export const MOD_LOADERS = Object.keys(LOADER_DEP)

interface MrVersionFile { url: string; filename: string; size: number; hashes: { sha1?: string; sha512?: string } }
interface MrVersion { project_id: string; files: MrVersionFile[] }
interface MrProject { id: string; title: string; client_side: string; server_side: string }

// Caché por huella: los .jar no cambian de contenido
const lookupCache = new Map<string, { project: MrProject; file: MrVersionFile } | null>()

async function mrPost<T>(p: string, body: unknown): Promise<T> {
  const res = await fetch(`${MODRINTH}${p}`, {
    method: 'POST', body: JSON.stringify(body),
    headers: { 'User-Agent': UA, 'Content-Type': 'application/json', Accept: 'application/json' },
    signal: AbortSignal.timeout(20_000),
  })
  if (!res.ok) throw new Error(`Modrinth respondió ${res.status}`)
  return res.json() as Promise<T>
}
async function mrGet<T>(p: string): Promise<T> {
  const res = await fetch(`${MODRINTH}${p}`, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(20_000) })
  if (!res.ok) throw new Error(`Modrinth respondió ${res.status}`)
  return res.json() as Promise<T>
}

function hashFile(file: string): Promise<{ sha1: string; sha512: string; size: number }> {
  return new Promise((resolve, reject) => {
    const a = crypto.createHash('sha1'), b = crypto.createHash('sha512')
    let size = 0
    fs.createReadStream(file)
      .on('data', (c: string | Buffer) => { const buf = Buffer.isBuffer(c) ? c : Buffer.from(c); a.update(buf); b.update(buf); size += buf.length })
      .on('error', reject)
      .on('end', () => resolve({ sha1: a.digest('hex'), sha512: b.digest('hex'), size }))
  })
}

// Lado del mod según Modrinth: lo que importa es si el cliente lo necesita
export function sideOf(p: { client_side: string; server_side: string }): ModSide {
  if (p.client_side === 'unsupported') return 'server'
  if (p.server_side === 'unsupported') return 'client'
  return 'both'
}

// Nombre legible a partir del archivo ("fabric-api-0.92.13+1.20.1.jar" → "fabric api")
export function titleFromFile(file: string): string {
  return file.replace(/\.jar$/i, '').replace(/[-_ ]?v?\d[\w.+-]*$/, '').replace(/[-_]+/g, ' ').trim() || file
}

export async function scanMods(dir: string, opts: { loader: string | null; loaderVersion: string | null; mcVersion: string }): Promise<PackInfo> {
  const base: PackInfo = { supported: false, loader: opts.loader, loaderVersion: opts.loaderVersion, mcVersion: opts.mcVersion, mods: [], included: 0, skipped: 0, bundledMb: 0 }
  if (!opts.loader || !MOD_LOADERS.includes(opts.loader)) return { ...base, reason: 'Solo los servidores con mods (Fabric, Quilt, Forge o NeoForge) necesitan un pack: con plugins los amigos entran con el Minecraft normal.' }
  const modsDir = path.join(dir, 'mods')
  const jars = fs.existsSync(modsDir)
    ? fs.readdirSync(modsDir, { withFileTypes: true }).filter((e) => e.isFile() && /\.jar$/i.test(e.name)).map((e) => e.name).sort()
    : []
  if (!jars.length) return { ...base, reason: 'La carpeta mods/ está vacía: agrega mods primero.' }

  const hashed = await Promise.all(jars.map(async (file) => ({ file, ...(await hashFile(path.join(modsDir, file))) })))

  // Buscar en Modrinth las huellas que no están en caché (si falla, se incluyen todos)
  const missing = hashed.filter((h) => !lookupCache.has(h.sha1)).map((h) => h.sha1)
  if (missing.length) {
    try {
      const versions = await mrPost<Record<string, MrVersion>>('/version_files', { hashes: missing, algorithm: 'sha1' })
      const ids = [...new Set(Object.values(versions).map((v) => v.project_id))]
      const projects = new Map<string, MrProject>()
      for (let i = 0; i < ids.length; i += 100) {
        const chunk = ids.slice(i, i + 100)
        const list = await mrGet<MrProject[]>(`/projects?ids=${encodeURIComponent(JSON.stringify(chunk))}`)
        for (const p of list) projects.set(p.id, p)
      }
      for (const sha1 of missing) {
        const v = versions[sha1]
        const file = v?.files.find((f) => f.hashes.sha1 === sha1)
        const project = v ? projects.get(v.project_id) : undefined
        lookupCache.set(sha1, file && project ? { project, file } : null)
      }
    } catch {
      // Sin Modrinth: todos van incluidos y se marcan como desconocidos (no se cachea)
    }
  }

  const mods: PackMod[] = hashed.map((h) => {
    const hit = lookupCache.get(h.sha1)
    return {
      file: h.file,
      title: hit?.project.title ?? titleFromFile(h.file),
      side: hit ? sideOf(hit.project) : 'unknown',
      url: hit?.file.url ?? null,
      size: h.size, sha1: h.sha1, sha512: h.sha512,
    }
  })
  const keep = mods.filter((m) => m.side !== 'server')
  const bundled = keep.filter((m) => !m.url).reduce((a, m) => a + m.size, 0)
  return {
    ...base, supported: true, mods,
    included: keep.length, skipped: mods.length - keep.length,
    bundledMb: Math.round((bundled / 1024 / 1024) * 10) / 10,
  }
}

export function mrpackIndex(info: PackInfo, name: string) {
  const deps: Record<string, string> = { minecraft: info.mcVersion }
  if (info.loader && info.loaderVersion) deps[LOADER_DEP[info.loader]] = info.loaderVersion
  return {
    formatVersion: 1,
    game: 'minecraft',
    versionId: new Date().toISOString().slice(0, 10),
    name,
    summary: `Mods para entrar a ${name} (generado por Quesito Hosting)`,
    files: info.mods
      .filter((m) => m.side !== 'server' && m.url)
      .map((m) => ({
        path: `mods/${m.file}`,
        hashes: { sha1: m.sha1, sha512: m.sha512 },
        env: { client: 'required', server: 'unsupported' },
        downloads: [m.url!],
        fileSize: m.size,
      })),
    dependencies: deps,
  }
}

// Arma el .mrpack o el .zip en streaming
export function buildPack(dir: string, info: PackInfo, name: string, format: 'mrpack' | 'zip'): Readable {
  const zip = new yazl.ZipFile()
  const modsDir = path.join(dir, 'mods')
  const keep = info.mods.filter((m) => m.side !== 'server')
  setImmediate(() => {
    try {
      if (format === 'mrpack') {
        zip.addBuffer(Buffer.from(JSON.stringify(mrpackIndex(info, name), null, 2)), 'modrinth.index.json')
        for (const m of keep) if (!m.url) zip.addFile(path.join(modsDir, m.file), `overrides/mods/${m.file}`, { compress: false })
      } else {
        for (const m of keep) zip.addFile(path.join(modsDir, m.file), `mods/${m.file}`, { compress: false })
        zip.addBuffer(Buffer.from(readme(info, name)), 'LEEME.txt')
      }
      zip.end()
    } catch (err) {
      zip.outputStream.emit('error', err)
    }
  })
  return zip.outputStream as unknown as Readable
}

function readme(info: PackInfo, name: string): string {
  return [
    `Mods para entrar a ${name}`,
    '',
    `1. Instala Minecraft ${info.mcVersion} con ${info.loader}${info.loaderVersion ? ` ${info.loaderVersion}` : ''}.`,
    '2. Copia todo lo que está en la carpeta "mods" de este zip a la carpeta .minecraft/mods',
    '   (en Windows: tecla Windows + R, escribe %appdata%\\.minecraft y Enter).',
    '3. Abre el juego con ese perfil y entra al servidor.',
    '',
    'Más fácil: usa el archivo .mrpack en Modrinth App o Prism Launcher (se instala todo solo).',
    '',
  ].join('\r\n')
}

// ── Enlace firmado ───────────────────────────────────────

const b64 = (b: Buffer) => b.toString('base64url')

function key(secret: string) {
  return crypto.createHmac('sha256', secret).update('quesito:modpack-link').digest()
}

export function signPackLink(secret: string, id: number, rev: number, expiresAt: Date): string {
  const payload = `${id}.${rev}.${Math.floor(expiresAt.getTime() / 1000)}`
  const sig = b64(crypto.createHmac('sha256', key(secret)).update(payload).digest().subarray(0, 18))
  return `${b64(Buffer.from(payload))}.${sig}`
}

export function verifyPackLink(secret: string, token: string): { id: number; rev: number; exp: Date } | null {
  if (typeof token !== 'string' || token.length > 200) return null
  const [p, sig] = token.split('.')
  if (!p || !sig) return null
  let payload: string
  try { payload = Buffer.from(p, 'base64url').toString() } catch { return null }
  const m = payload.match(/^(\d{1,9})\.(\d{1,9})\.(\d{1,12})$/)
  if (!m) return null
  const want = b64(crypto.createHmac('sha256', key(secret)).update(payload).digest().subarray(0, 18))
  const a = Buffer.from(sig), b = Buffer.from(want)
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null
  const exp = new Date(Number(m[3]) * 1000)
  if (exp.getTime() < Date.now()) return null
  return { id: Number(m[1]), rev: Number(m[2]), exp }
}

// Nombre de archivo seguro para Content-Disposition
export function packFileName(name: string, format: 'mrpack' | 'zip'): string {
  const clean = name.normalize('NFKD').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'servidor'
  return `${clean}-mods.${format}`
}
