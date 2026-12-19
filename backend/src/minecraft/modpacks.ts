// =========================================================
// MODPACKS — Buscar e instalar modpacks de Modrinth y CurseForge
// ---------------------------------------------------------
// Un modpack trae su propia versión de Minecraft y su loader,
// así que se instala como un servidor NUEVO:
//   Modrinth  → baja el .mrpack, descarga solo los archivos que
//               sirven en el servidor (env.server), copia overrides
//               y server-overrides, e instala el loader.
//   CurseForge → si el pack publica un "server pack" oficial, se usa
//               tal cual; si no, se arma desde manifest.json.
//               Necesita CURSEFORGE_API_KEY (gratis en
//               console.curseforge.com).
// Cada archivo se verifica con su hash y solo se descarga de los
// sitios oficiales de cada plataforma (nada de URLs arbitrarias).
// =========================================================

import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { Readable } from 'stream'
import { pipeline } from 'stream/promises'
import { Transform } from 'stream'
import { spawn } from 'child_process'
import { extractToTemp, mergeInto } from '../utils/fileManager'
import { isInside } from '../utils/safePath'
import { downloadUrl as vanillaJarUrl } from './jars'

export const MODRINTH = 'https://api.modrinth.com/v2'
export const CURSEFORGE = 'https://api.curseforge.com/v1'
export const CF_GAME_MINECRAFT = 432
const CF_CLASS_MODPACK = 4471
const CF_CLASS_MOD = 6
export const UA = 'quesito-hosting/1.0 (panel de servidores)'

const FILE_MAX_BYTES = 1024 ** 3          // 1 GB por archivo (server packs grandes)
const PACK_MAX_BYTES = 8 * 1024 ** 3      // 8 GB en total por modpack
const PARALLEL = 6

// Hosts desde donde se aceptan descargas (spec de .mrpack + CDN de CurseForge)
const MODRINTH_HOSTS = ['cdn.modrinth.com', 'github.com', 'raw.githubusercontent.com', 'gitlab.com']
export const CURSEFORGE_HOSTS = ['edge.forgecdn.net', 'mediafilez.forgecdn.net', 'media.forgecdn.net']

export type PackSource = 'modrinth' | 'curseforge'

export class ModpackError extends Error {
  constructor(message: string, readonly status = 400) { super(message) }
}

export interface PackHit {
  source: PackSource
  id: string
  slug: string
  title: string
  description: string
  author: string
  downloads: number
  icon: string | null
  url: string
  gameVersions: string[]
  loaders: string[]
}

export interface PackVersion {
  id: string
  name: string
  gameVersions: string[]
  loaders: string[]
  date: string
  serverPack: boolean
}

export interface InstallProgress {
  step: string
  done: number
  total: number
}

export interface InstallResult {
  notes: string[]
  title: string
  version: string
  spec: LoaderSpec | null   // null = server pack: se detecta de los archivos
}

// ── HTTP ──────────────────────────────────────────────────

export const curseforgeKey = () => (process.env.CURSEFORGE_API_KEY || '').trim()

export function cfHeaders(): Record<string, string> {
  const key = curseforgeKey()
  if (!key) {
    throw new ModpackError(
      'Falta la clave de CurseForge. Créala gratis en console.curseforge.com y ponla en el .env del panel como CURSEFORGE_API_KEY.',
      412,
    )
  }
  return { 'x-api-key': key }
}

export async function getJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  let res: Response
  try {
    res = await fetch(url, {
      ...init,
      headers: { 'User-Agent': UA, Accept: 'application/json', ...(init.headers as Record<string, string> | undefined) },
      signal: AbortSignal.timeout(20_000),
    })
  } catch {
    throw new ModpackError('No se pudo conectar con el sitio del modpack', 502)
  }
  if (res.status === 403 && url.startsWith(CURSEFORGE)) throw new ModpackError('CurseForge rechazó la clave (CURSEFORGE_API_KEY)', 502)
  if (res.status === 404) throw new ModpackError('No se encontró el modpack', 404)
  if (!res.ok) throw new ModpackError(`El sitio del modpack respondió ${res.status}`, 502)
  return res.json() as Promise<T>
}

export function allowedHost(url: string, hosts: string[]): boolean {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' && hosts.includes(u.hostname)
  } catch {
    return false
  }
}

export type Hash = { algo: 'sha512' | 'sha1'; value: string }

// Descarga a disco en streaming, con límite de tamaño y verificación de hash
export async function downloadTo(url: string, dest: string, hash: Hash | null, budget: { left: number }): Promise<number> {
  const res = await fetch(url, { headers: { 'User-Agent': UA }, redirect: 'follow', signal: AbortSignal.timeout(15 * 60_000) })
  if (!res.ok || !res.body) throw new ModpackError(`No se pudo descargar ${path.basename(dest)} (${res.status})`, 502)
  const len = Number(res.headers.get('content-length') || 0)
  if (len > FILE_MAX_BYTES || len > budget.left) throw new ModpackError(`${path.basename(dest)} es demasiado grande`)
  const hasher = hash ? crypto.createHash(hash.algo) : null
  let size = 0
  const meter = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      size += chunk.length
      if (size > FILE_MAX_BYTES || size > budget.left) return cb(new ModpackError(`${path.basename(dest)} es demasiado grande`))
      hasher?.update(chunk)
      cb(null, chunk)
    },
  })
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  const tmp = `${dest}.part`
  try {
    await pipeline(Readable.fromWeb(res.body as import('stream/web').ReadableStream), meter, fs.createWriteStream(tmp))
    if (hasher && hasher.digest('hex') !== hash!.value.toLowerCase()) {
      throw new ModpackError(`${path.basename(dest)} no coincide con la huella publicada: se descartó por seguridad`, 502)
    }
    fs.renameSync(tmp, dest)
  } catch (err) {
    fs.rmSync(tmp, { force: true })
    throw err
  }
  budget.left -= size
  return size
}

// Ejecuta tareas con un máximo en paralelo
async function pool<T>(items: T[], n: number, fn: (item: T) => Promise<void>): Promise<void> {
  let i = 0
  const workers = Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) await fn(items[i++])
  })
  await Promise.all(workers)
}

// Ruta relativa segura dentro de la carpeta del servidor
export function safeRel(dir: string, rel: string): string | null {
  if (typeof rel !== 'string' || !rel || rel.includes('\0') || rel.includes('\\')) return null
  if (path.isAbsolute(rel) || rel.split('/').some((p) => p === '..' || p === '')) return null
  const abs = path.resolve(dir, rel)
  return isInside(dir, abs) && abs !== path.resolve(dir) ? abs : null
}

// ── Buscar ────────────────────────────────────────────────

const MR_LOADERS = ['fabric', 'quilt', 'forge', 'neoforge']

interface MrHit {
  project_id: string; slug: string; title: string; description: string; author: string
  downloads: number; icon_url: string | null; versions: string[]; categories: string[]
}
interface CfMod {
  id: number; slug: string; name: string; summary: string; downloadCount: number
  logo?: { thumbnailUrl?: string } | null; authors?: Array<{ name: string }>; links?: { websiteUrl?: string }
  latestFilesIndexes?: Array<{ gameVersion: string; modLoader?: number | null }>
  classId?: number
}

const CF_LOADER: Record<number, string> = { 1: 'forge', 4: 'fabric', 5: 'quilt', 6: 'neoforge' }

export async function searchPacks(source: PackSource, query: string, offset = 0): Promise<{ hits: PackHit[]; total: number }> {
  const text = query.trim().slice(0, 80)
  if (source === 'curseforge') {
    const params = new URLSearchParams({
      gameId: String(CF_GAME_MINECRAFT), classId: String(CF_CLASS_MODPACK),
      searchFilter: text, sortField: text ? '1' : '2', sortOrder: 'desc', pageSize: '20', index: String(offset),
    })
    const r = await getJson<{ data: CfMod[]; pagination: { totalCount: number } }>(`${CURSEFORGE}/mods/search?${params}`, { headers: cfHeaders() })
    return {
      total: Math.min(r.pagination.totalCount, 10_000),
      hits: r.data.map((m) => {
        const idx = m.latestFilesIndexes ?? []
        return {
          source: 'curseforge', id: String(m.id), slug: m.slug, title: m.name, description: m.summary || '',
          author: m.authors?.[0]?.name ?? '', downloads: m.downloadCount, icon: m.logo?.thumbnailUrl ?? null,
          url: m.links?.websiteUrl || `https://www.curseforge.com/minecraft/modpacks/${m.slug}`,
          gameVersions: sortVersions([...new Set(idx.map((f) => f.gameVersion))]),
          loaders: [...new Set(idx.map((f) => CF_LOADER[f.modLoader ?? 0]).filter(Boolean))],
        }
      }),
    }
  }
  const facets = encodeURIComponent(JSON.stringify([['project_type:modpack'], ['server_side!=unsupported']]))
  const r = await getJson<{ hits: MrHit[]; total_hits: number }>(
    `${MODRINTH}/search?query=${encodeURIComponent(text)}&limit=20&offset=${offset}&index=${text ? 'relevance' : 'downloads'}&facets=${facets}`)
  return {
    total: r.total_hits,
    hits: r.hits.map((h) => ({
      source: 'modrinth', id: h.project_id, slug: h.slug, title: h.title, description: h.description,
      author: h.author, downloads: h.downloads, icon: h.icon_url,
      url: `https://modrinth.com/modpack/${h.slug}`,
      gameVersions: sortVersions(h.versions.filter((v) => /^\d+\.\d+(\.\d+)?$/.test(v))),
      loaders: h.categories.filter((c) => MR_LOADERS.includes(c)),
    })),
  }
}

// "1.20.1" > "1.19.4" (más nuevas primero)
export function sortVersions(list: string[]): string[] {
  const key = (v: string) => v.split('.').map((n) => parseInt(n, 10) || 0)
  return [...list].sort((a, b) => {
    const x = key(a), y = key(b)
    for (let i = 0; i < Math.max(x.length, y.length); i++) if ((y[i] ?? 0) !== (x[i] ?? 0)) return (y[i] ?? 0) - (x[i] ?? 0)
    return 0
  })
}

// ── Versiones de un modpack ───────────────────────────────

interface MrVersion {
  id: string; name: string; version_number: string; game_versions: string[]; loaders: string[]
  date_published: string; files: Array<{ url: string; filename: string; primary: boolean; size: number; hashes: { sha512?: string; sha1?: string } }>
}
interface CfFile {
  id: number; modId: number; displayName: string; fileName: string; fileDate: string; fileLength: number
  downloadUrl: string | null; gameVersions: string[]; hashes: Array<{ value: string; algo: number }>
  serverPackFileId?: number | null; isServerPack?: boolean
}

export async function listPackVersions(source: PackSource, id: string): Promise<PackVersion[]> {
  if (source === 'curseforge') {
    const modId = cfId(id)
    const r = await getJson<{ data: CfFile[] }>(`${CURSEFORGE}/mods/${modId}/files?pageSize=50`, { headers: cfHeaders() })
    return r.data
      .filter((f) => !f.isServerPack)
      .map((f) => ({
        id: String(f.id), name: f.displayName || f.fileName,
        gameVersions: f.gameVersions.filter((v) => /^\d+\.\d+(\.\d+)?$/.test(v)),
        loaders: f.gameVersions.map((v) => v.toLowerCase()).filter((v) => MR_LOADERS.includes(v)),
        date: f.fileDate, serverPack: !!f.serverPackFileId,
      }))
  }
  if (!/^[A-Za-z0-9]{1,64}$/.test(id)) throw new ModpackError('Modpack inválido')
  const list = await getJson<MrVersion[]>(`${MODRINTH}/project/${id}/version`)
  return list.map((v) => ({
    id: v.id, name: v.name || v.version_number, gameVersions: v.game_versions, loaders: v.loaders,
    date: v.date_published, serverPack: false,
  }))
}

const cfId = (v: string): number => {
  const n = Number(v)
  if (!Number.isInteger(n) || n <= 0) throw new ModpackError('Modpack inválido')
  return n
}

// ── Loader ────────────────────────────────────────────────

export interface LoaderSpec { mc: string; loader: 'fabric' | 'quilt' | 'forge' | 'neoforge' | 'vanilla'; version: string | null }

// De las dependencias de modrinth.index.json
export function loaderFromMrDeps(deps: Record<string, string>): LoaderSpec {
  const mc = deps.minecraft
  if (!mc) throw new ModpackError('El modpack no dice para qué versión de Minecraft es')
  if (deps['fabric-loader']) return { mc, loader: 'fabric', version: deps['fabric-loader'] }
  if (deps['quilt-loader']) return { mc, loader: 'quilt', version: deps['quilt-loader'] }
  if (deps.neoforge) return { mc, loader: 'neoforge', version: deps.neoforge }
  if (deps.forge) return { mc, loader: 'forge', version: deps.forge }
  return { mc, loader: 'vanilla', version: null }
}

// De manifest.json de CurseForge ("forge-47.2.0", "neoforge-21.1.77", "fabric-0.16.5")
export function loaderFromCfManifest(m: { minecraft?: { version?: string; modLoaders?: Array<{ id: string; primary?: boolean }> } }): LoaderSpec {
  const mc = m.minecraft?.version
  if (!mc) throw new ModpackError('El manifest.json no dice para qué versión de Minecraft es')
  const loaders = m.minecraft?.modLoaders ?? []
  const id = (loaders.find((l) => l.primary) ?? loaders[0])?.id ?? ''
  const dash = id.indexOf('-')
  const name = (dash > 0 ? id.slice(0, dash) : id).toLowerCase()
  const version = dash > 0 ? id.slice(dash + 1) : null
  if (name === 'forge' || name === 'neoforge' || name === 'fabric' || name === 'quilt') return { mc, loader: name, version }
  return { mc, loader: 'vanilla', version: null }
}

const SAFE_VER = /^[A-Za-z0-9._+-]{1,64}$/

// Descarga el loader del servidor dentro de `dir`. Forge y NeoForge
// dejan su instalador: el panel lo corre solo en el primer arranque.
export async function installLoader(dir: string, spec: LoaderSpec, java: string, budget: { left: number }): Promise<string[]> {
  const notes: string[] = []
  if (!SAFE_VER.test(spec.mc) || (spec.version && !SAFE_VER.test(spec.version))) throw new ModpackError('Versión de loader inválida')
  switch (spec.loader) {
    case 'fabric': {
      const installers = await getJson<Array<{ version: string; stable: boolean }>>('https://meta.fabricmc.net/v2/versions/installer')
      const inst = (installers.find((i) => i.stable) ?? installers[0])?.version
      if (!inst) throw new ModpackError('No se pudo obtener el instalador de Fabric', 502)
      const file = `fabric-server-mc.${spec.mc}-loader.${spec.version}-launcher.${inst}.jar`
      await downloadTo(`https://meta.fabricmc.net/v2/versions/loader/${spec.mc}/${spec.version}/${inst}/server/jar`, path.join(dir, file), null, budget)
      break
    }
    case 'forge': {
      const full = spec.version!.startsWith(`${spec.mc}-`) ? spec.version! : `${spec.mc}-${spec.version}`
      const file = `forge-${full}-installer.jar`
      await downloadTo(`https://maven.minecraftforge.net/net/minecraftforge/forge/${full}/${file}`, path.join(dir, file), null, budget)
      notes.push('Forge se instala solo en el primer arranque (tarda unos minutos)')
      break
    }
    case 'neoforge': {
      // NeoForge para 1.20.1 se publicaba con el nombre "forge"
      const legacy = spec.mc === '1.20.1'
      const v = spec.version!
      const url = legacy
        ? `https://maven.neoforged.net/releases/net/neoforged/forge/${spec.mc}-${v.replace(`${spec.mc}-`, '')}/forge-${spec.mc}-${v.replace(`${spec.mc}-`, '')}-installer.jar`
        : `https://maven.neoforged.net/releases/net/neoforged/neoforge/${v}/neoforge-${v}-installer.jar`
      await downloadTo(url, path.join(dir, path.posix.basename(url)), null, budget)
      notes.push('NeoForge se instala solo en el primer arranque (tarda unos minutos)')
      break
    }
    case 'quilt': {
      const meta = await fetch('https://maven.quiltmc.org/repository/release/org/quiltmc/quilt-installer/maven-metadata.xml', { headers: { 'User-Agent': UA } })
      const inst = (await meta.text()).match(/<release>([^<]+)<\/release>/)?.[1]
      if (!inst || !SAFE_VER.test(inst)) throw new ModpackError('No se pudo obtener el instalador de Quilt', 502)
      const installer = path.join(dir, `quilt-installer-${inst}.jar`)
      await downloadTo(`https://maven.quiltmc.org/repository/release/org/quiltmc/quilt-installer/${inst}/quilt-installer-${inst}.jar`, installer, null, budget)
      await runJava(java, ['-jar', installer, 'install', 'server', spec.mc, spec.version!, '--download-server', `--install-dir=${dir}`], dir)
      fs.rmSync(installer, { force: true })
      break
    }
    case 'vanilla': {
      await downloadTo(await vanillaJarUrl('vanilla', spec.mc), path.join(dir, 'server.jar'), null, budget)
      break
    }
  }
  return notes
}

function runJava(java: string, args: string[], cwd: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn(java, args, { cwd, stdio: 'ignore' })
    const timer = setTimeout(() => { p.kill('SIGKILL'); reject(new ModpackError('El instalador tardó demasiado', 504)) }, 10 * 60_000)
    p.on('error', (err) => { clearTimeout(timer); reject(new ModpackError(`No se pudo correr Java: ${err.message}`, 500)) })
    p.on('exit', (code) => { clearTimeout(timer); code === 0 ? resolve() : reject(new ModpackError(`El instalador terminó con código ${code}`, 500)) })
  })
}

// ── Modrinth (.mrpack) ────────────────────────────────────

export interface MrIndexFile {
  path: string
  hashes: { sha1?: string; sha512?: string }
  env?: { client?: string; server?: string }
  downloads: string[]
  fileSize?: number
}

export interface PlannedFile { abs: string; rel: string; urls: string[]; hash: Hash | null; size: number; sha1?: string; envKnown?: boolean }

// Qué archivos del índice se bajan en el servidor (y a dónde)
export function planMrFiles(dir: string, files: MrIndexFile[]): { files: PlannedFile[]; skipped: string[] } {
  const out: PlannedFile[] = []
  const skipped: string[] = []
  for (const f of files) {
    if (f.env?.server === 'unsupported') continue // solo cliente
    const abs = safeRel(dir, f.path)
    const urls = (f.downloads || []).filter((u) => allowedHost(u, MODRINTH_HOSTS))
    if (!abs || !urls.length) { skipped.push(String(f.path)); continue }
    const hash: Hash | null = f.hashes?.sha512 ? { algo: 'sha512', value: f.hashes.sha512 } : f.hashes?.sha1 ? { algo: 'sha1', value: f.hashes.sha1 } : null
    out.push({ abs, rel: f.path, urls, hash, size: f.fileSize ?? 0, sha1: f.hashes?.sha1, envKnown: !!f.env?.server })
  }
  return { files: out, skipped }
}

// Busca cada archivo por su hash en Modrinth: a qué proyecto y versión
// pertenece, y si ese proyecto funciona en un servidor.
interface MrLookup {
  byHash: Map<string, { projectId: string; versionId: string; version: string }>
  projects: Map<string, { title: string; serverSide: string }>
}
async function lookupModrinth(files: PlannedFile[]): Promise<MrLookup> {
  const out: MrLookup = { byHash: new Map(), projects: new Map() }
  const withHash = files.filter((f) => f.sha1 && /^[a-f0-9]{40}$/i.test(f.sha1))
  for (let i = 0; i < withHash.length; i += 500) {
    const chunk = withHash.slice(i, i + 500)
    const r = await getJson<Record<string, { id: string; project_id: string; version_number: string }>>(`${MODRINTH}/version_files`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hashes: chunk.map((f) => f.sha1!.toLowerCase()), algorithm: 'sha1' }),
    }).catch(() => ({} as Record<string, { id: string; project_id: string; version_number: string }>))
    for (const [h, v] of Object.entries(r)) {
      if (v?.project_id) out.byHash.set(h.toLowerCase(), { projectId: v.project_id, versionId: v.id, version: v.version_number })
    }
  }
  const ids = [...new Set([...out.byHash.values()].map((v) => v.projectId))]
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200)
    const r = await getJson<Array<{ id: string; title: string; server_side: string }>>(
      `${MODRINTH}/projects?ids=${encodeURIComponent(JSON.stringify(chunk))}`).catch(() => [])
    for (const p of r) out.projects.set(p.id, { title: p.title, serverSide: p.server_side })
  }
  return out
}

// Muchos packs no marcan qué mods son solo de cliente: se descartan los
// proyectos que en Modrinth dicen server_side = unsupported (romperían el
// servidor). Los que el pack sí marca se respetan tal cual.
export function dropClientOnly(files: PlannedFile[], look: MrLookup): { keep: PlannedFile[]; dropped: string[] } {
  const keep: PlannedFile[] = []
  const dropped: string[] = []
  for (const f of files) {
    const hit = !f.envKnown && f.sha1 ? look.byHash.get(f.sha1.toLowerCase()) : undefined
    const proj = hit ? look.projects.get(hit.projectId) : undefined
    if (proj?.serverSide === 'unsupported') dropped.push(proj.title)
    else keep.push(f)
  }
  return { keep, dropped }
}

// Anota los mods/plugins del pack en quesito-addons.json (mismo formato que
// la pestaña de mods) para que se vean con su nombre y se puedan actualizar.
function writeAddonMeta(dir: string, files: PlannedFile[], look: MrLookup): void {
  const meta: Record<string, { source: 'modrinth'; id: string; title: string; version: string; versionId: string }> = {}
  for (const f of files) {
    if (!/^(mods|plugins)\/[^/]+\.jar$/i.test(f.rel) || !f.sha1) continue
    const hit = look.byHash.get(f.sha1.toLowerCase())
    if (!hit) continue
    meta[path.basename(f.rel)] = {
      source: 'modrinth', id: hit.projectId, title: look.projects.get(hit.projectId)?.title ?? path.basename(f.rel),
      version: hit.version, versionId: hit.versionId,
    }
  }
  if (Object.keys(meta).length) fs.writeFileSync(path.join(dir, 'quesito-addons.json'), JSON.stringify(meta, null, 2))
}

async function fetchPlanned(files: PlannedFile[], budget: { left: number }, progress: (p: InstallProgress) => void, step: string): Promise<void> {
  let done = 0
  progress({ step, done, total: files.length })
  await pool(files, PARALLEL, async (f) => {
    let lastErr: unknown = null
    for (const url of f.urls) {
      try { await downloadTo(url, f.abs, f.hash, budget); lastErr = null; break } catch (err) { lastErr = err }
    }
    if (lastErr) throw lastErr
    progress({ step, done: ++done, total: files.length })
  })
}

// Copia overrides/ y server-overrides/ (sin salirse de la carpeta)
function applyOverrides(extracted: string, dir: string, names: string[]): void {
  for (const name of names) {
    const src = path.join(extracted, name)
    if (fs.existsSync(src) && fs.statSync(src).isDirectory()) mergeInto(src, dir)
  }
}

async function installModrinth(dir: string, projectId: string, versionId: string, java: string, progress: (p: InstallProgress) => void): Promise<InstallResult> {
  if (!/^[A-Za-z0-9]{1,64}$/.test(projectId) || !/^[A-Za-z0-9]{1,64}$/.test(versionId)) throw new ModpackError('Modpack inválido')
  const budget = { left: PACK_MAX_BYTES }
  progress({ step: 'Buscando el modpack', done: 0, total: 0 })
  const [project, version] = await Promise.all([
    getJson<{ title: string }>(`${MODRINTH}/project/${projectId}`),
    getJson<MrVersion & { project_id: string }>(`${MODRINTH}/version/${versionId}`),
  ])
  if (version.project_id !== projectId) throw new ModpackError('Esa versión no es de este modpack')
  const pack = version.files.find((f) => f.primary && f.filename.endsWith('.mrpack')) ?? version.files.find((f) => f.filename.endsWith('.mrpack'))
  if (!pack || !allowedHost(pack.url, MODRINTH_HOSTS)) throw new ModpackError('Esta versión no trae un .mrpack para instalar')

  const work = fs.mkdtempSync(path.join(path.dirname(dir), '.modpack-'))
  try {
    progress({ step: 'Descargando el modpack', done: 0, total: 0 })
    const archive = path.join(work, 'pack.zip')
    await downloadTo(pack.url, archive, pack.hashes.sha512 ? { algo: 'sha512', value: pack.hashes.sha512 } : null, budget)
    const extracted = await extractToTemp(work, archive)
    const index = JSON.parse(fs.readFileSync(path.join(extracted, 'modrinth.index.json'), 'utf8')) as {
      game?: string; files?: MrIndexFile[]; dependencies?: Record<string, string>
    }
    if (index.game && index.game !== 'minecraft') throw new ModpackError('Ese modpack no es de Minecraft')
    const spec = loaderFromMrDeps(index.dependencies ?? {})
    const planned = planMrFiles(dir, index.files ?? [])
    progress({ step: 'Revisando qué mods sirven en un servidor', done: 0, total: planned.files.length })
    const look = await lookupModrinth(planned.files)
    const { keep, dropped } = dropClientOnly(planned.files, look)
    const skipped = planned.skipped
    await fetchPlanned(keep, budget, progress, 'Descargando mods')
    writeAddonMeta(dir, keep, look)
    progress({ step: 'Copiando configuración del pack', done: 0, total: 0 })
    applyOverrides(extracted, dir, ['overrides', 'server-overrides'])
    progress({ step: `Instalando ${spec.loader === 'vanilla' ? 'Minecraft' : spec.loader} ${spec.mc}`, done: 0, total: 0 })
    const notes = await installLoader(dir, spec, java, budget)
    if (skipped.length) notes.push(`${skipped.length} archivo(s) del pack no se pudieron bajar desde un sitio permitido`)
    if (dropped.length) notes.push(`Se omitieron ${dropped.length} mod(s) que son solo para el cliente`)
    return { notes, title: project.title, version: version.name || version.version_number, spec }
  } finally {
    fs.rmSync(work, { recursive: true, force: true })
  }
}

// ── CurseForge ────────────────────────────────────────────

function cfHash(f: CfFile): Hash | null {
  const sha1 = f.hashes?.find((h) => h.algo === 1)?.value
  return sha1 ? { algo: 'sha1', value: sha1 } : null
}

// URL de descarga: la que publica la API; si la API no la da (el autor
// desactivó descargas de terceros) se respeta y el archivo queda pendiente.
function cfUrl(f: CfFile): string | null {
  return f.downloadUrl && allowedHost(f.downloadUrl, CURSEFORGE_HOSTS) ? f.downloadUrl : null
}

// Mods "solo cliente" según las etiquetas del archivo
export function cfClientOnly(gameVersions: string[]): boolean {
  const tags = gameVersions.map((v) => v.toLowerCase())
  return tags.includes('client') && !tags.includes('server')
}

async function installCurseForge(dir: string, projectId: string, fileId: string, java: string, progress: (p: InstallProgress) => void): Promise<InstallResult> {
  const modId = cfId(projectId)
  const fid = cfId(fileId)
  const headers = cfHeaders()
  const budget = { left: PACK_MAX_BYTES }
  progress({ step: 'Buscando el modpack', done: 0, total: 0 })
  const [mod, file] = await Promise.all([
    getJson<{ data: CfMod }>(`${CURSEFORGE}/mods/${modId}`, { headers }),
    getJson<{ data: CfFile }>(`${CURSEFORGE}/mods/${modId}/files/${fid}`, { headers }),
  ])
  if (mod.data.classId && mod.data.classId !== CF_CLASS_MODPACK) throw new ModpackError('Eso no es un modpack')
  const notes: string[] = []
  const work = fs.mkdtempSync(path.join(path.dirname(dir), '.modpack-'))
  try {
    // 1) Server pack oficial: viene listo para servidor
    if (file.data.serverPackFileId) {
      const sp = (await getJson<{ data: CfFile }>(`${CURSEFORGE}/mods/${modId}/files/${file.data.serverPackFileId}`, { headers })).data
      const url = cfUrl(sp)
      if (url) {
        progress({ step: 'Descargando el server pack oficial', done: 0, total: 0 })
        const archive = path.join(work, 'server.zip')
        await downloadTo(url, archive, cfHash(sp), budget)
        progress({ step: 'Descomprimiendo', done: 0, total: 0 })
        const extracted = await extractToTemp(work, archive)
        const items = fs.readdirSync(extracted)
        const root = items.length === 1 && fs.statSync(path.join(extracted, items[0])).isDirectory() ? path.join(extracted, items[0]) : extracted
        mergeInto(root, dir)
        notes.push('Se instaló el server pack oficial del autor')
        return { notes, title: mod.data.name, version: file.data.displayName, spec: null }
      }
      notes.push('El server pack no se puede bajar automáticamente; se armó desde la lista de mods')
    }

    // 2) Armarlo desde manifest.json
    const url = cfUrl(file.data)
    if (!url) throw new ModpackError('El autor no permite descargar este modpack desde otras aplicaciones. Bájalo de CurseForge e impórtalo como .zip.', 403)
    progress({ step: 'Descargando el modpack', done: 0, total: 0 })
    const archive = path.join(work, 'pack.zip')
    await downloadTo(url, archive, cfHash(file.data), budget)
    const extracted = await extractToTemp(work, archive)
    const manifestPath = path.join(extracted, 'manifest.json')
    if (!fs.existsSync(manifestPath)) throw new ModpackError('El modpack no trae manifest.json')
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      minecraft?: { version?: string; modLoaders?: Array<{ id: string; primary?: boolean }> }
      files?: Array<{ projectID: number; fileID: number; required?: boolean }>
      overrides?: string
    }
    const spec = loaderFromCfManifest(manifest)
    const entries = (manifest.files ?? []).filter((f) => f.required !== false && Number.isInteger(f.fileID) && Number.isInteger(f.projectID))

    progress({ step: 'Revisando la lista de mods', done: 0, total: entries.length })
    const cfFiles: CfFile[] = []
    const cfMods = new Map<number, CfMod>()
    for (let i = 0; i < entries.length; i += 500) {
      const chunk = entries.slice(i, i + 500)
      const [fr, mr] = await Promise.all([
        getJson<{ data: CfFile[] }>(`${CURSEFORGE}/mods/files`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ fileIds: chunk.map((e) => e.fileID) }) }),
        getJson<{ data: CfMod[] }>(`${CURSEFORGE}/mods`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ modIds: chunk.map((e) => e.projectID) }) }),
      ])
      cfFiles.push(...fr.data)
      for (const m of mr.data) cfMods.set(m.id, m)
    }

    const planned: PlannedFile[] = []
    const manual: string[] = []
    let clientOnly = 0
    for (const f of cfFiles) {
      const m = cfMods.get(f.modId)
      if (m?.classId && m.classId !== CF_CLASS_MOD) continue // texturas, shaders, mundos: no van al servidor
      if (cfClientOnly(f.gameVersions)) { clientOnly++; continue }
      const name = path.basename(f.fileName)
      const abs = safeRel(dir, `mods/${name}`)
      const u = cfUrl(f)
      if (!abs || !name.toLowerCase().endsWith('.jar')) continue
      if (!u) { manual.push(m?.name ?? name); continue }
      planned.push({ abs, rel: `mods/${name}`, urls: [u], hash: cfHash(f), size: f.fileLength })
    }
    await fetchPlanned(planned, budget, progress, 'Descargando mods')

    progress({ step: 'Copiando configuración del pack', done: 0, total: 0 })
    const ov = typeof manifest.overrides === 'string' && /^[A-Za-z0-9._-]+$/.test(manifest.overrides) ? manifest.overrides : 'overrides'
    applyOverrides(extracted, dir, [ov])

    progress({ step: `Instalando ${spec.loader} ${spec.mc}`, done: 0, total: 0 })
    notes.push(...await installLoader(dir, spec, java, budget))
    if (clientOnly) notes.push(`Se omitieron ${clientOnly} mod(s) que son solo para el cliente`)
    if (manual.length) {
      notes.push(`Estos mods no permiten descarga automática; bájalos de CurseForge y súbelos a mods/: ${manual.slice(0, 15).join(', ')}${manual.length > 15 ? '…' : ''}`)
    }
    return { notes, title: mod.data.name, version: file.data.displayName, spec }
  } finally {
    fs.rmSync(work, { recursive: true, force: true })
  }
}

// ── Punto de entrada ──────────────────────────────────────

export async function installPack(
  source: PackSource, projectId: string, versionId: string, dir: string, java: string,
  progress: (p: InstallProgress) => void,
): Promise<InstallResult> {
  fs.mkdirSync(dir, { recursive: true })
  return source === 'curseforge'
    ? installCurseForge(dir, projectId, versionId, java, progress)
    : installModrinth(dir, projectId, versionId, java, progress)
}
