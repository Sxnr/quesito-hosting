// =========================================================
// PLUGINS Y MODS — Buscar e instalar desde Modrinth y Hangar.
// Según el software del servidor:
//   Paper/Spigot/Purpur/Arclight → plugins/  (Modrinth + Hangar)
//   Fabric/Quilt/Forge/NeoForge  → mods/     (Modrinth)
// Cada descarga se verifica con el hash que publica el sitio y se
// anota en quesito-addons.json para poder actualizar o quitar.
// =========================================================

import crypto from 'crypto'
import fs from 'fs'
import path from 'path'

const MODRINTH = 'https://api.modrinth.com/v2'
const HANGAR = 'https://hangar.papermc.io/api/v1'
const UA = 'quesito-hosting/1.0 (panel de servidores)'
const MAX_BYTES = 200 * 1024 * 1024
const META_FILE = 'quesito-addons.json'

export type Source = 'modrinth' | 'hangar' | 'geysermc' | 'tcpshield'

export class AddonError extends Error {
  constructor(message: string, readonly status = 400) { super(message) }
}

export interface Target {
  kind: 'plugin' | 'mod'
  folder: string             // ruta absoluta de plugins/ o mods/
  serverDir: string
  loaders: string[]          // loaders de Modrinth compatibles
  hangar: boolean            // Paper/Purpur: también Hangar
  gameVersion: string | null // "1.21.1" (null si no se sabe)
}

export interface SearchHit {
  source: Source
  id: string                 // Modrinth: project_id · Hangar: slug
  slug: string
  title: string
  description: string
  author: string
  downloads: number
  icon: string | null
  url: string
}

export interface Installed {
  file: string
  size: number
  source?: Source
  id?: string
  title?: string
  version?: string
  dependency?: boolean       // se instaló como dependencia de otro
}

interface Meta { [file: string]: { source: Source; id: string; title: string; version: string; versionId: string; dependency?: boolean } }

// ── Qué se puede instalar en cada servidor ─────────────────
const PLUGIN_LOADERS: Record<string, string[]> = {
  paper: ['paper', 'spigot', 'bukkit'],
  purpur: ['purpur', 'paper', 'spigot', 'bukkit'],
  // Folia: solo plugins que dicen funcionar con Folia
  folia: ['folia'],
  spigot: ['spigot', 'bukkit'],
  arclight: ['spigot', 'bukkit'],
}
const MOD_LOADERS: Record<string, string[]> = {
  fabric: ['fabric'],
  quilt: ['quilt', 'fabric'],
  forge: ['forge'],
  neoforge: ['neoforge'],
}

export function targetFor(software: string, version: string, serverDir: string): Target {
  const sw = (software || '').toLowerCase()
  const gameVersion = /^\d+\.\d+(\.\d+)?$/.test(version || '') ? version : null
  if (PLUGIN_LOADERS[sw]) {
    return { kind: 'plugin', folder: path.join(serverDir, 'plugins'), serverDir, loaders: PLUGIN_LOADERS[sw], hangar: sw === 'paper' || sw === 'purpur', gameVersion }
  }
  if (MOD_LOADERS[sw]) {
    return { kind: 'mod', folder: path.join(serverDir, 'mods'), serverDir, loaders: MOD_LOADERS[sw], hangar: false, gameVersion }
  }
  throw new AddonError(sw === 'vanilla'
    ? 'Vanilla no acepta plugins ni mods. Cambia el software a Paper (plugins) o Fabric (mods).'
    : `Este servidor (${software}) no admite plugins ni mods desde el panel.`)
}

// ── HTTP ──────────────────────────────────────────────────
async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(15_000) })
  if (res.status === 404) throw new AddonError('No se encontró en el sitio de descargas', 404)
  if (!res.ok) throw new AddonError(`El sitio de descargas respondió ${res.status}`, 502)
  return res.json() as Promise<T>
}

async function download(url: string, dest: string, hash: { algo: 'sha512' | 'sha256'; value: string } | null): Promise<number> {
  const res = await fetch(url, { headers: { 'User-Agent': UA }, redirect: 'follow', signal: AbortSignal.timeout(120_000) })
  if (!res.ok || !res.body) throw new AddonError(`No se pudo descargar (${res.status})`, 502)
  const len = Number(res.headers.get('content-length') || 0)
  if (len > MAX_BYTES) throw new AddonError('El archivo es demasiado grande')
  const buf = Buffer.from(await res.arrayBuffer())
  if (buf.length > MAX_BYTES) throw new AddonError('El archivo es demasiado grande')
  if (hash && crypto.createHash(hash.algo).update(buf).digest('hex') !== hash.value.toLowerCase()) {
    throw new AddonError('La descarga no coincide con la huella publicada: se descartó por seguridad', 502)
  }
  const tmp = `${dest}.part`
  fs.writeFileSync(tmp, buf)
  fs.renameSync(tmp, dest)
  return buf.length
}

const safeName = (name: string) => {
  const base = path.basename(name).replace(/[^A-Za-z0-9._+\-]/g, '_')
  if (!/\.jar$/i.test(base) || base.startsWith('.')) throw new AddonError('El archivo publicado no es un .jar')
  return base
}

const q = (v: unknown) => encodeURIComponent(JSON.stringify(v))

// ── Metadatos ─────────────────────────────────────────────
function readMeta(t: Target): Meta {
  try { return JSON.parse(fs.readFileSync(path.join(t.serverDir, META_FILE), 'utf8')) as Meta } catch { return {} }
}
function writeMeta(t: Target, meta: Meta) {
  fs.writeFileSync(path.join(t.serverDir, META_FILE), JSON.stringify(meta, null, 2))
}

// ── Buscar ────────────────────────────────────────────────
interface MrHit { project_id: string; slug: string; title: string; description: string; author: string; downloads: number; icon_url: string | null; project_type: string }
interface HgProject { name: string; namespace: { owner: string; slug: string }; description: string; stats: { downloads: number }; avatarUrl: string | null }

export async function search(t: Target, source: Source, query: string, offset = 0): Promise<{ hits: SearchHit[]; total: number }> {
  const text = query.trim().slice(0, 80)
  if (source === 'geysermc') throw new AddonError('Geyser y Floodgate se instalan desde la sección Bedrock')
  if (source === 'tcpshield') throw new AddonError('TCPShield se instala desde Red y Dominio')
  if (source === 'hangar') {
    if (!t.hangar) throw new AddonError('Hangar solo tiene plugins para Paper y Purpur')
    const params = new URLSearchParams({ q: text, limit: '20', offset: String(offset), platform: 'PAPER', sort: text ? '-stars' : '-downloads' })
    if (t.gameVersion) params.set('version', t.gameVersion)
    const r = await getJson<{ pagination: { count: number }; result: HgProject[] }>(`${HANGAR}/projects?${params}`)
    return {
      total: r.pagination.count,
      hits: r.result.map((p) => ({
        source: 'hangar', id: p.namespace.slug, slug: p.namespace.slug, title: p.name, description: p.description || '',
        author: p.namespace.owner, downloads: p.stats.downloads, icon: p.avatarUrl,
        url: `https://hangar.papermc.io/${p.namespace.owner}/${p.namespace.slug}`,
      })),
    }
  }
  const facets: string[][] = [[`project_type:${t.kind}`], t.loaders.map((l) => `categories:${l}`), ['server_side!=unsupported']]
  if (t.gameVersion) facets.push([`versions:${t.gameVersion}`])
  const r = await getJson<{ hits: MrHit[]; total_hits: number }>(
    `${MODRINTH}/search?query=${encodeURIComponent(text)}&limit=20&offset=${offset}&index=${text ? 'relevance' : 'downloads'}&facets=${q(facets)}`)
  return {
    total: r.total_hits,
    hits: r.hits.map((h) => ({
      source: 'modrinth', id: h.project_id, slug: h.slug, title: h.title, description: h.description,
      author: h.author, downloads: h.downloads, icon: h.icon_url,
      url: `https://modrinth.com/${h.project_type}/${h.slug}`,
    })),
  }
}

// ── Instalar ──────────────────────────────────────────────
interface MrVersion {
  id: string; project_id: string; version_number: string
  files: Array<{ url: string; filename: string; primary: boolean; size: number; hashes: { sha512: string } }>
  dependencies: Array<{ project_id: string | null; version_id: string | null; dependency_type: string }>
}
interface HgVersion {
  name: string
  downloads: Record<string, { fileInfo: { name: string; sizeBytes: number; sha256Hash: string } | null; externalUrl: string | null; downloadUrl: string | null }>
  pluginDependencies?: Record<string, Array<{ name: string; required: boolean }>>
}

export interface InstallResult { installed: Array<{ file: string; title: string; version: string }>; notes: string[] }

export async function install(t: Target, source: Source, id: string, opts: { dependency?: boolean; seen?: Set<string> } = {}): Promise<InstallResult> {
  if (!/^[A-Za-z0-9_.-]{1,64}$/.test(id)) throw new AddonError('Proyecto no válido')
  fs.mkdirSync(t.folder, { recursive: true })
  const seen = opts.seen ?? new Set<string>()
  const out: InstallResult = { installed: [], notes: [] }
  if (seen.has(`${source}:${id}`)) return out
  seen.add(`${source}:${id}`)
  const meta = readMeta(t)

  if (source === 'hangar') {
    if (!t.hangar) throw new AddonError('Hangar solo tiene plugins para Paper y Purpur')
    const project = await getJson<{ name: string; namespace: { slug: string } }>(`${HANGAR}/projects/${encodeURIComponent(id)}`)
    const params = new URLSearchParams({ limit: '1', platform: 'PAPER', channel: 'Release' })
    if (t.gameVersion) params.set('platformVersion', t.gameVersion)
    const r = await getJson<{ result: HgVersion[] }>(`${HANGAR}/projects/${encodeURIComponent(project.namespace.slug)}/versions?${params}`)
    const v = r.result[0]
    if (!v) throw new AddonError(`${project.name} no tiene una versión estable para Minecraft ${t.gameVersion ?? ''}`.trim(), 404)
    const dl = v.downloads.PAPER
    if (!dl?.downloadUrl || !dl.fileInfo) {
      throw new AddonError(`${project.name} se descarga desde una página externa: bájalo de ahí y súbelo en Archivos → plugins`)
    }
    const file = safeName(dl.fileInfo.name)
    removePrevious(t, meta, 'hangar', project.namespace.slug, file)
    await download(dl.downloadUrl, path.join(t.folder, file), { algo: 'sha256', value: dl.fileInfo.sha256Hash })
    meta[file] = { source: 'hangar', id: project.namespace.slug, title: project.name, version: v.name, versionId: v.name, dependency: opts.dependency }
    writeMeta(t, meta)
    out.installed.push({ file, title: project.name, version: v.name })
    const req = (v.pluginDependencies?.PAPER ?? []).filter((d) => d.required).map((d) => d.name)
    if (req.length) out.notes.push(`${project.name} necesita también: ${req.join(', ')} (búscalos e instálalos)`)
    return out
  }

  const project = await getJson<{ id: string; title: string }>(`${MODRINTH}/project/${encodeURIComponent(id)}`)
  const vq = [`loaders=${q(t.loaders)}`]
  if (t.gameVersion) vq.push(`game_versions=${q([t.gameVersion])}`)
  const versions = await getJson<MrVersion[]>(`${MODRINTH}/project/${project.id}/version?${vq.join('&')}`)
  const v = versions[0]
  if (!v) throw new AddonError(`${project.title} no tiene versión para ${t.loaders[0]} ${t.gameVersion ?? ''}`.trim(), 404)
  const f = v.files.find((x) => x.primary) ?? v.files[0]
  if (!f) throw new AddonError('La versión no tiene archivos')
  const file = safeName(f.filename)
  removePrevious(t, meta, 'modrinth', project.id, file)
  await download(f.url, path.join(t.folder, file), { algo: 'sha512', value: f.hashes.sha512 })
  meta[file] = { source: 'modrinth', id: project.id, title: project.title, version: v.version_number, versionId: v.id, dependency: opts.dependency }
  writeMeta(t, meta)
  out.installed.push({ file, title: project.title, version: v.version_number })

  // Dependencias obligatorias (si no están ya instaladas)
  const have = new Set(Object.values(readMeta(t)).filter((m) => m.source === 'modrinth').map((m) => m.id))
  for (const d of v.dependencies.filter((x) => x.dependency_type === 'required' && x.project_id)) {
    if (have.has(d.project_id!) || seen.has(`modrinth:${d.project_id}`)) continue
    try {
      const sub = await install(t, 'modrinth', d.project_id!, { dependency: true, seen })
      out.installed.push(...sub.installed)
      out.notes.push(...sub.notes)
    } catch (err) {
      out.notes.push(`No se pudo instalar una dependencia: ${(err as Error).message}`)
    }
  }
  return out
}

// Al actualizar, borra el .jar anterior del mismo proyecto
function removePrevious(t: Target, meta: Meta, source: Source, id: string, newFile: string) {
  for (const [file, m] of Object.entries(meta)) {
    if (m.source === source && m.id === id && file !== newFile) {
      fs.rmSync(path.join(t.folder, file), { force: true })
      delete meta[file]
    }
  }
}

// ── Instalados / quitar / actualizaciones ─────────────────
export function listInstalled(t: Target): Installed[] {
  const meta = readMeta(t)
  let files: string[] = []
  try { files = fs.readdirSync(t.folder).filter((f) => /\.jar$/i.test(f)) } catch { /* sin carpeta aún */ }
  // Limpia de la lista lo que se borró a mano desde Archivos
  let changed = false
  for (const f of Object.keys(meta)) if (!files.includes(f)) { delete meta[f]; changed = true }
  if (changed) writeMeta(t, meta)
  return files.sort((a, b) => a.localeCompare(b)).map((file) => {
    const m = meta[file]
    let size = 0
    try { size = fs.statSync(path.join(t.folder, file)).size } catch { /* */ }
    return m ? { file, size, source: m.source, id: m.id, title: m.title, version: m.version, dependency: m.dependency } : { file, size }
  })
}

export function removeAddon(t: Target, file: string) {
  const name = path.basename(file)
  if (name !== file || !/\.jar$/i.test(name)) throw new AddonError('Archivo no válido')
  const p = path.join(t.folder, name)
  if (!fs.existsSync(p)) throw new AddonError('Ya no está instalado', 404)
  fs.rmSync(p)
  const meta = readMeta(t)
  delete meta[name]
  writeMeta(t, meta)
}

export async function checkUpdates(t: Target): Promise<Array<{ file: string; title: string; current: string; latest: string }>> {
  const meta = readMeta(t)
  const out: Array<{ file: string; title: string; current: string; latest: string }> = []
  for (const [file, m] of Object.entries(meta)) {
    try {
      if (m.source === 'modrinth') {
        const vq = [`loaders=${q(t.loaders)}`]
        if (t.gameVersion) vq.push(`game_versions=${q([t.gameVersion])}`)
        const v = (await getJson<MrVersion[]>(`${MODRINTH}/project/${m.id}/version?${vq.join('&')}`))[0]
        if (v && v.id !== m.versionId) out.push({ file, title: m.title, current: m.version, latest: v.version_number })
      } else if (m.source === 'geysermc') {
        const res = await fetch(`https://download.geysermc.org/v2/projects/${m.id}/versions/latest/builds/latest`, {
          headers: { 'User-Agent': UA }, redirect: 'follow', signal: AbortSignal.timeout(15_000) })
        if (res.ok) {
          const b = await res.json() as { version: string; build: number }
          const latest = `${b.version}-b${b.build}`
          if (latest !== m.version) out.push({ file, title: m.title, current: m.version, latest })
        }
      } else if (m.source === 'tcpshield') {
        const { latestPluginRelease } = await import('./tcpshield')
        const r = await latestPluginRelease()
        if (r.tag !== m.version) out.push({ file, title: m.title, current: m.version, latest: r.tag })
      } else if (t.hangar) {
        const params = new URLSearchParams({ limit: '1', platform: 'PAPER', channel: 'Release' })
        if (t.gameVersion) params.set('platformVersion', t.gameVersion)
        const v = (await getJson<{ result: HgVersion[] }>(`${HANGAR}/projects/${encodeURIComponent(m.id)}/versions?${params}`)).result[0]
        if (v && v.name !== m.version) out.push({ file, title: m.title, current: m.version, latest: v.name })
      }
    } catch { /* si un sitio no responde, se omite ese */ }
  }
  return out
}
