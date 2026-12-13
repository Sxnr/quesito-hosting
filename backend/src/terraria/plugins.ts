// =========================================================
// PLUGINS DE TSHOCK — Los plugins son .dll que TShock carga de
// server/ServerPlugins. El panel guarda los suyos en <carpeta>/plugins
// (así sobreviven a "Reinstalar") y los copia a ServerPlugins al
// encender. Se instalan subiendo un .dll/.zip o desde la última
// versión publicada en un repositorio de GitHub.
// =========================================================

import fs from 'fs'
import path from 'path'
import { extractToTemp, tmpDir } from '../utils/fileManager'

const UA = 'quesito-hosting/1.0 (panel de servidores)'
const META = 'quesito-plugins.json'
const MAX_DLL_BYTES = 50 * 1024 * 1024
const MAX_PER_INSTALL = 20
// Partes del propio TShock/Terraria que a veces vienen dentro de un zip: no se copian
const CORE = /^(TShockAPI|TerrariaServer|OTAPI(\..+)?|ModFramework|Mono\..+|System\..+|Microsoft\..+|Newtonsoft\.Json|MySql\..+|Npgsql)\.dll$/i

export class PluginError extends Error {
  constructor(message: string, public status = 400) { super(message) }
}

interface MetaEntry { title: string; source: 'github' | 'upload'; repo?: string; tag?: string; added: string }
type Meta = Record<string, MetaEntry>

export interface PluginInfo { file: string; size: number; title: string; source: 'github' | 'upload'; repo?: string; tag?: string }

const storeDir = (dir: string) => path.join(dir, 'plugins')
const serverPluginsDir = (dir: string) => path.join(dir, 'server', 'ServerPlugins')

function readMeta(dir: string): Meta {
  try { return JSON.parse(fs.readFileSync(path.join(dir, META), 'utf8')) } catch { return {} }
}
function writeMeta(dir: string, meta: Meta) {
  fs.writeFileSync(path.join(dir, META), JSON.stringify(meta, null, 2))
}

// Solo nombres simples terminados en .dll (sin rutas ni trucos)
export function safeDllName(name: string): string {
  const base = path.basename(name)
  if (!/^[\w.+-]{1,120}\.dll$/i.test(base) || base.startsWith('.')) throw new PluginError(`Nombre de plugin no válido: ${base}`)
  return base
}

// Un .dll de .NET empieza con "MZ"
function looksLikeDll(file: string): boolean {
  const fd = fs.openSync(file, 'r')
  try {
    const b = Buffer.alloc(2)
    fs.readSync(fd, b, 0, 2, 0)
    return b.toString('latin1') === 'MZ'
  } finally { fs.closeSync(fd) }
}

export function list(dir: string): PluginInfo[] {
  const meta = readMeta(dir)
  let files: string[] = []
  try { files = fs.readdirSync(storeDir(dir)).filter((f) => /\.dll$/i.test(f)) } catch { /* sin plugins */ }
  return files.sort().map((file) => {
    const m = meta[file]
    return { file, size: fs.statSync(path.join(storeDir(dir), file)).size, title: m?.title ?? file.replace(/\.dll$/i, ''), source: m?.source ?? 'upload', repo: m?.repo, tag: m?.tag }
  })
}

// Copia los plugins del panel a ServerPlugins (se llama antes de encender)
export function syncToServer(dir: string): number {
  const files = list(dir)
  if (!files.length) return 0
  fs.mkdirSync(serverPluginsDir(dir), { recursive: true })
  for (const p of files) fs.copyFileSync(path.join(storeDir(dir), p.file), path.join(serverPluginsDir(dir), p.file))
  return files.length
}

// Toma los .dll de un archivo suelto o de una carpeta extraída
function collectDlls(fileOrDir: string): string[] {
  const out: string[] = []
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) walk(p)
      else if (e.isFile() && /\.dll$/i.test(e.name) && !CORE.test(e.name)) out.push(p)
    }
  }
  if (fs.statSync(fileOrDir).isDirectory()) walk(fileOrDir)
  else out.push(fileOrDir)
  return out
}

function addFiles(dir: string, srcs: string[], entry: Omit<MetaEntry, 'added'>, replaceRepo?: string): string[] {
  if (!srcs.length) throw new PluginError('No se encontró ningún plugin (.dll) para instalar')
  if (srcs.length > MAX_PER_INSTALL) throw new PluginError(`Demasiados archivos .dll (${srcs.length}); sube solo el plugin`)
  for (const s of srcs) {
    if (fs.statSync(s).size > MAX_DLL_BYTES) throw new PluginError(`${path.basename(s)} es demasiado grande`)
    if (!looksLikeDll(s)) throw new PluginError(`${path.basename(s)} no es un .dll válido`)
  }
  const meta = readMeta(dir)
  fs.mkdirSync(storeDir(dir), { recursive: true })
  // Al actualizar desde GitHub se quitan los archivos de la versión anterior
  if (replaceRepo) {
    for (const [f, m] of Object.entries(meta)) {
      if (m.repo === replaceRepo) { removeFile(dir, f); delete meta[f] }
    }
  }
  const names: string[] = []
  for (const s of srcs) {
    const name = safeDllName(path.basename(s))
    fs.copyFileSync(s, path.join(storeDir(dir), name))
    meta[name] = { ...entry, title: srcs.length === 1 ? entry.title : name.replace(/\.dll$/i, ''), added: new Date().toISOString() }
    names.push(name)
  }
  writeMeta(dir, meta)
  return names
}

function removeFile(dir: string, file: string) {
  fs.rmSync(path.join(storeDir(dir), file), { force: true })
  fs.rmSync(path.join(serverPluginsDir(dir), file), { force: true })
}

export async function installUpload(dir: string, staged: string, fileName: string): Promise<string[]> {
  if (/\.dll$/i.test(fileName)) {
    const name = safeDllName(fileName)
    const work = fs.mkdtempSync(path.join(tmpDir(dir), 'plugin-'))
    const tmp = path.join(work, name)
    fs.renameSync(staged, tmp)
    try { return addFiles(dir, [tmp], { title: name.replace(/\.dll$/i, ''), source: 'upload' }) } finally { fs.rmSync(work, { recursive: true, force: true }) }
  }
  if (!/\.zip$/i.test(fileName)) throw new PluginError('Sube un plugin .dll o un .zip que lo contenga')
  const ex = await extractToTemp(dir, staged)
  try {
    return addFiles(dir, collectDlls(ex), { title: path.basename(fileName, path.extname(fileName)), source: 'upload' })
  } finally { fs.rmSync(ex, { recursive: true, force: true }) }
}

// "dueño/repo" o una URL de github.com
export function parseRepo(input: string): string {
  const s = input.trim().replace(/\.git$/, '').replace(/\/+$/, '')
  const m = s.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+)/i) ?? s.match(/^([\w.-]+)\/([\w.-]+)$/)
  if (!m) throw new PluginError('Escribe el repositorio como dueño/repo o pega su enlace de GitHub')
  return `${m[1]}/${m[2]}`
}

interface Asset { name: string; size: number; browser_download_url: string }
interface Release { tag_name: string; name: string | null; draft: boolean; prerelease: boolean; assets: Asset[] }

// Elige qué descargar: los .dll sueltos o, si no hay, el .zip
export function pickAssets(assets: Asset[]): Asset[] {
  const dlls = assets.filter((a) => /\.dll$/i.test(a.name) && !CORE.test(a.name))
  if (dlls.length) return dlls
  const zip = assets.find((a) => /\.zip$/i.test(a.name) && !/source|src/i.test(a.name)) ?? assets.find((a) => /\.zip$/i.test(a.name))
  return zip ? [zip] : []
}

async function gh<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(15_000) })
  if (res.status === 404) throw new PluginError('No se encontró el repositorio o no tiene versiones publicadas', 404)
  if (res.status === 403 || res.status === 429) throw new PluginError('GitHub limitó las consultas por ahora; prueba en un rato', 429)
  if (!res.ok) throw new PluginError(`GitHub respondió ${res.status}`, 502)
  return res.json() as Promise<T>
}

async function latestRelease(repo: string): Promise<Release> {
  const all = await gh<Release[]>(`https://api.github.com/repos/${repo}/releases?per_page=10`)
  const rel = all.find((r) => !r.draft && !r.prerelease && pickAssets(r.assets).length) ?? all.find((r) => !r.draft && pickAssets(r.assets).length)
  if (!rel) throw new PluginError('Ese repositorio no publica el plugin ya compilado (.dll o .zip) en sus versiones', 404)
  return rel
}

export async function installGithub(dir: string, repoInput: string): Promise<{ files: string[]; tag: string }> {
  const repo = parseRepo(repoInput)
  const rel = await latestRelease(repo)
  const work = fs.mkdtempSync(path.join(tmpDir(dir), 'plugin-'))
  try {
    const got: string[] = []
    for (const a of pickAssets(rel.assets)) {
      if (a.size > MAX_DLL_BYTES) throw new PluginError(`${a.name} es demasiado grande`)
      const res = await fetch(a.browser_download_url, { headers: { 'User-Agent': UA }, redirect: 'follow', signal: AbortSignal.timeout(120_000) })
      if (!res.ok) throw new PluginError(`No se pudo descargar ${a.name} (${res.status})`, 502)
      const buf = Buffer.from(await res.arrayBuffer())
      if (buf.length > MAX_DLL_BYTES) throw new PluginError(`${a.name} es demasiado grande`)
      const dest = path.join(work, path.basename(a.name))
      fs.writeFileSync(dest, buf)
      if (/\.zip$/i.test(a.name)) {
        const ex = await extractToTemp(dir, dest)
        got.push(...collectDlls(ex).map((f) => { const to = path.join(work, path.basename(f)); fs.renameSync(f, to); return to }))
        fs.rmSync(ex, { recursive: true, force: true })
      } else got.push(dest)
    }
    const title = repo.split('/')[1]
    const files = addFiles(dir, got, { title, source: 'github', repo, tag: rel.tag_name }, repo)
    return { files, tag: rel.tag_name }
  } finally { fs.rmSync(work, { recursive: true, force: true }) }
}

export async function checkUpdates(dir: string): Promise<Array<{ repo: string; current: string; latest: string }>> {
  const repos = new Map<string, string>()
  for (const m of Object.values(readMeta(dir))) if (m.source === 'github' && m.repo && m.tag) repos.set(m.repo, m.tag)
  const out: Array<{ repo: string; current: string; latest: string }> = []
  for (const [repo, tag] of repos) {
    try {
      const rel = await latestRelease(repo)
      if (rel.tag_name !== tag) out.push({ repo, current: tag, latest: rel.tag_name })
    } catch { /* si GitHub falla, simplemente no avisa */ }
  }
  return out
}

export function remove(dir: string, file: string) {
  const name = safeDllName(file)
  if (!fs.existsSync(path.join(storeDir(dir), name))) throw new PluginError('Ese plugin no está instalado', 404)
  removeFile(dir, name)
  const meta = readMeta(dir)
  delete meta[name]
  writeMeta(dir, meta)
}
