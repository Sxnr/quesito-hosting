// =========================================================
// FILE MANAGER — Administrador de archivos de un servidor
// (Minecraft, Terraria…) confinado a su carpeta.
// ---------------------------------------------------------
// - Toda ruta pasa por resolveIn(): no se puede salir de la carpeta
//   ni con "../" ni siguiendo enlaces simbólicos.
// - Subidas por partes (Cloudflare corta peticiones de más de 100 MB):
//   cada parte se escribe en <base>/.qh-tmp/<id>.part en su offset.
// - Extracción con unzip / tar (más compatible que adm-zip: zip64,
//   Deflate64, .tar.gz…) dentro de una carpeta temporal que luego se
//   limpia de enlaces simbólicos y archivos especiales.
// =========================================================

import fs from 'fs'
import crypto from 'crypto'
import path from 'path'
import { spawn, spawnSync } from 'child_process'
import type { Readable } from 'stream'
import yazl from 'yazl'
import AdmZip from 'adm-zip'
import { isInside } from './safePath'

export const TMP_DIR = '.qh-tmp'
export const TRASH_DIR = '.qh-trash'
export const VERSIONS_DIR = '.qh-versions'
const INTERNAL = new Set([TMP_DIR, TRASH_DIR, VERSIONS_DIR])
const MAX_EDIT_BYTES = 5 * 1024 * 1024
export const MAX_UPLOAD_BYTES = Math.round(parseFloat(process.env.FILES_MAX_UPLOAD_GB || '20') * 1024 ** 3)
export const CHUNK_MAX_BYTES = 64 * 1024 * 1024

export class FsError extends Error {
  constructor(message: string, public statusCode = 400) { super(message) }
}

const has = (bin: string) => spawnSync('sh', ['-c', `command -v ${bin}`]).status === 0
const TOOLS = { unzip: has('unzip'), bsdtar: has('bsdtar'), tar: has('tar') }

// ── Rutas seguras ──────────────────────────────────────────

function realBase(base: string): string {
  fs.mkdirSync(base, { recursive: true })
  return fs.realpathSync(base)
}

// Resuelve `rel` dentro de `base`. Rechaza "../", la carpeta temporal
// interna y cualquier tramo que sea un enlace simbólico hacia fuera.
export function resolveIn(base: string, rel = '', opts: { allowTmp?: boolean } = {}): string {
  const clean = String(rel).replace(/\\/g, '/').replace(/^\/+/, '')
  if (clean.includes('\0')) throw new FsError('Ruta no válida')
  const parts = clean.split('/')
  if (!opts.allowTmp && parts.includes(TMP_DIR)) throw new FsError('Ruta no permitida')
  if (parts.includes(TRASH_DIR) || parts.includes(VERSIONS_DIR)) throw new FsError('Ruta no permitida')
  const root = realBase(base)
  const target = path.resolve(root, clean)
  if (!isInside(root, target)) throw new FsError('Ruta no permitida', 403)
  // El ancestro existente más cercano debe seguir dentro (por enlaces simbólicos)
  let probe = target
  while (!fs.existsSync(probe) && probe !== root) probe = path.dirname(probe)
  if (!isInside(root, fs.realpathSync(probe))) throw new FsError('Ruta no permitida', 403)
  return target
}

const relOf = (base: string, abs: string) => path.relative(realBase(base), abs).split(path.sep).join('/')

// ── Listado y edición ──────────────────────────────────────

export interface Entry { name: string; isDir: boolean; isLink: boolean; size: number | null; modified: string }

export function list(base: string, dir = ''): Entry[] {
  const target = resolveIn(base, dir)
  if (!fs.existsSync(target)) throw new FsError('La carpeta no existe', 404)
  if (!fs.statSync(target).isDirectory()) throw new FsError('No es una carpeta')
  const out: Entry[] = []
  for (const name of fs.readdirSync(target)) {
    if (INTERNAL.has(name) && target === realBase(base)) continue
    try {
      const st = fs.lstatSync(path.join(target, name))
      out.push({
        name,
        isDir: st.isDirectory(),
        isLink: st.isSymbolicLink(),
        size: st.isFile() ? st.size : null,
        modified: st.mtime.toISOString(),
      })
    } catch { /* borrado mientras se listaba */ }
  }
  return out.sort((a, b) => (a.isDir !== b.isDir ? (a.isDir ? -1 : 1) : a.name.localeCompare(b.name, 'es', { numeric: true })))
}

function isBinary(file: string): boolean {
  const fd = fs.openSync(file, 'r')
  try {
    const buf = Buffer.alloc(8000)
    const n = fs.readSync(fd, buf, 0, buf.length, 0)
    return buf.subarray(0, n).includes(0)
  } finally {
    fs.closeSync(fd)
  }
}

export function readText(base: string, rel: string): { content: string; size: number } {
  const file = resolveIn(base, rel)
  if (!fs.existsSync(file)) throw new FsError('El archivo no existe', 404)
  const st = fs.statSync(file)
  if (st.isDirectory()) throw new FsError('Es una carpeta')
  if (st.size > MAX_EDIT_BYTES) throw new FsError('El archivo pesa más de 5 MB: descárgalo para verlo', 413)
  if (isBinary(file)) throw new FsError('Es un archivo binario: no se puede editar desde el panel', 415)
  return { content: fs.readFileSync(file, 'utf8'), size: st.size }
}

export function writeText(base: string, rel: string, content: string): void {
  if (!rel) throw new FsError('Falta la ruta')
  const file = resolveIn(base, rel)
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) throw new FsError('Es una carpeta')
  if (Buffer.byteLength(content ?? '', 'utf8') > MAX_EDIT_BYTES) throw new FsError('El contenido pesa más de 5 MB', 413)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  // Antes de pisar el archivo se guarda la versión anterior (historial)
  try { snapshot(base, relOf(base, file), file, content ?? '') } catch { /* el historial nunca impide guardar */ }
  // Escritura atómica: si se corta a la mitad no queda el archivo dañado
  const tmp = `${file}.qh-save-${process.pid}`
  fs.writeFileSync(tmp, content ?? '', 'utf8')
  fs.renameSync(tmp, file)
}

// ── Operaciones ────────────────────────────────────────────

export function remove(base: string, rels: string[]): number {
  let n = 0
  for (const rel of rels) {
    const clean = String(rel).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
    const name = path.posix.basename(clean)
    if (!clean || name === '.' || name === '..') throw new FsError('No se puede borrar la carpeta raíz')
    // Se valida la carpeta que lo contiene: así también se puede borrar un
    // enlace simbólico que apunte fuera (se borra el enlace, no su destino)
    const target = path.join(resolveIn(base, path.posix.dirname(clean)), name)
    if (isLink(target)) { fs.unlinkSync(target); n++; continue }
    resolveIn(base, clean)
    if (!fs.existsSync(target)) continue
    fs.rmSync(target, { recursive: true, force: true })
    n++
  }
  return n
}

function isLink(p: string) {
  try { return fs.lstatSync(p).isSymbolicLink() } catch { return false }
}

const validName = (name: string) => {
  if (!name || name === '.' || name === '..' || /[/\\\0]/.test(name) || name === TMP_DIR) throw new FsError(`Nombre no válido: "${name}"`)
  if (name.length > 200) throw new FsError('Nombre demasiado largo')
}

export function mkdir(base: string, rel: string): void {
  validName(path.basename(rel))
  const target = resolveIn(base, rel)
  if (fs.existsSync(target)) throw new FsError('Ya existe algo con ese nombre', 409)
  fs.mkdirSync(target, { recursive: true })
}

// Renombra o mueve (to puede estar en otra carpeta)
export function rename(base: string, from: string, to: string): void {
  validName(path.basename(to))
  const src = resolveIn(base, from)
  const dst = resolveIn(base, to)
  if (src === realBase(base)) throw new FsError('No se puede mover la carpeta raíz')
  if (!fs.existsSync(src)) throw new FsError('No existe el origen', 404)
  if (fs.existsSync(dst)) throw new FsError('Ya existe algo con ese nombre en el destino', 409)
  if (isInside(src, dst)) throw new FsError('No se puede mover una carpeta dentro de sí misma')
  fs.mkdirSync(path.dirname(dst), { recursive: true })
  fs.renameSync(src, dst)
}

export function copy(base: string, from: string, to: string): void {
  validName(path.basename(to))
  const src = resolveIn(base, from)
  const dst = resolveIn(base, to)
  if (!fs.existsSync(src)) throw new FsError('No existe el origen', 404)
  if (fs.existsSync(dst)) throw new FsError('Ya existe algo con ese nombre en el destino', 409)
  if (isInside(src, dst)) throw new FsError('No se puede copiar una carpeta dentro de sí misma')
  fs.cpSync(src, dst, { recursive: true, verbatimSymlinks: true })
}

// Nombre libre: "mundo.zip" → "mundo (2).zip"
export function freeName(dirAbs: string, name: string): string {
  if (!fs.existsSync(path.join(dirAbs, name))) return name
  const ext = /\.(tar\.gz|tar\.xz|tar\.bz2|[^.]+)$/i.exec(name)?.[0] ?? ''
  const stem = ext ? name.slice(0, -ext.length) : name
  for (let i = 2; ; i++) {
    const n = `${stem} (${i})${ext}`
    if (!fs.existsSync(path.join(dirAbs, n))) return n
  }
}

// Comprime varios elementos de una misma carpeta en un .zip
export async function compress(base: string, rels: string[], destRel: string): Promise<string> {
  if (!rels.length) throw new FsError('No hay nada seleccionado')
  const abs = rels.map((r) => resolveIn(base, r))
  for (const a of abs) if (!fs.existsSync(a)) throw new FsError(`No existe: ${relOf(base, a)}`, 404)
  if (!destRel.toLowerCase().endsWith('.zip')) destRel += '.zip'
  const destDir = resolveIn(base, path.posix.dirname(destRel))
  const name = freeName(destDir, path.posix.basename(destRel))
  validName(name)
  const out = path.join(destDir, name)
  await new Promise<void>((resolve, reject) => {
    const ws = fs.createWriteStream(out)
    const zip = zipOf(abs.map((a) => ({ abs: a, name: path.basename(a) })), 6)
    ws.on('close', () => resolve())
    ws.on('error', reject)
    zip.on('error', reject)
    zip.pipe(ws)
  }).catch((err) => { fs.rmSync(out, { force: true }); throw err })
  return relOf(base, out)
}

// Stream de descarga: el archivo tal cual, o una carpeta comprimida al vuelo
export function downloadStream(base: string, rel: string): { stream: Readable; name: string; size?: number; zip: boolean } {
  const target = resolveIn(base, rel)
  if (!fs.existsSync(target)) throw new FsError('No existe', 404)
  const st = fs.statSync(target)
  const name = target === realBase(base) ? 'servidor' : path.basename(target)
  if (st.isFile()) return { stream: fs.createReadStream(target), name, size: st.size, zip: false }
  // El contenido de la carpeta va a la raíz del zip (sin los temporales del panel)
  const entries = fs.readdirSync(target).filter((n) => n !== TMP_DIR).map((n) => ({ abs: path.join(target, n), name: n }))
  return { stream: zipOf(entries, 5), name: `${name}.zip`, zip: true }
}

// Arma un .zip en streaming. Los enlaces simbólicos y archivos especiales
// se omiten (nunca se sigue un enlace fuera de la carpeta del servidor).
function zipOf(entries: { abs: string; name: string }[], level: number): Readable {
  const zip = new yazl.ZipFile()
  const compress = level > 0
  const add = (abs: string, name: string) => {
    let st: fs.Stats
    try { st = fs.lstatSync(abs) } catch { return }
    if (st.isDirectory()) {
      const kids = fs.readdirSync(abs)
      if (!kids.length) zip.addEmptyDirectory(name, { mtime: st.mtime })
      for (const k of kids) add(path.join(abs, k), `${name}/${k}`)
    } else if (st.isFile()) {
      zip.addFile(abs, name, { mtime: st.mtime, mode: st.mode, compress })
    }
  }
  // Se arma en el siguiente tick para que quien lo usa alcance a escuchar 'error'
  setImmediate(() => {
    try {
      for (const e of entries) add(e.abs, e.name)
      zip.end()
    } catch (err) {
      zip.outputStream.emit('error', err)
    }
  })
  return zip.outputStream as unknown as Readable
}

// ── Subida por partes ──────────────────────────────────────

const ID_RE = /^[A-Za-z0-9_-]{8,64}$/

export function tmpDir(base: string): string {
  const d = path.join(realBase(base), TMP_DIR)
  fs.mkdirSync(d, { recursive: true })
  return d
}

// Borra temporales de más de un día (subidas abandonadas)
export function cleanTmp(base: string): void {
  const d = path.join(realBase(base), TMP_DIR)
  if (!fs.existsSync(d)) return
  const limit = Date.now() - 24 * 3600_000
  for (const f of fs.readdirSync(d)) {
    try {
      const p = path.join(d, f)
      if (fs.lstatSync(p).mtimeMs < limit) fs.rmSync(p, { recursive: true, force: true })
    } catch { /* ya no está */ }
  }
}

export function stagedPath(base: string, uploadId: string): string {
  if (!ID_RE.test(uploadId)) throw new FsError('Subida no válida')
  const p = path.join(tmpDir(base), `${uploadId}.upload`)
  if (!fs.existsSync(p)) throw new FsError('La subida no existe o expiró: vuelve a subir el archivo', 404)
  return p
}

function freeBytes(dir: string): number {
  try { const s = fs.statfsSync(dir); return s.bavail * s.bsize } catch { return Infinity }
}

// Escribe una parte. Devuelve cuánto lleva; al completar mueve el archivo a
// `dest` (o lo deja "en espera" en .qh-tmp si stage=true, para importarlo).
export async function uploadChunk(base: string, o: {
  uploadId: string; offset: number; total: number; dest: string; stage?: boolean; body: Readable
}): Promise<{ received: number; done: boolean; path?: string; staged?: string }> {
  if (!ID_RE.test(o.uploadId)) throw new FsError('Identificador de subida no válido')
  if (!Number.isFinite(o.total) || o.total < 0) throw new FsError('Tamaño no válido')
  if (o.total > MAX_UPLOAD_BYTES) throw new FsError(`El archivo supera el máximo de ${(MAX_UPLOAD_BYTES / 1024 ** 3).toFixed(0)} GB`, 413)
  // El destino se valida desde la primera parte
  const destAbs = o.stage ? null : resolveIn(base, o.dest)
  if (destAbs) validName(path.basename(destAbs))
  const dir = tmpDir(base)
  const part = path.join(dir, `${o.uploadId}.part`)
  const current = fs.existsSync(part) ? fs.statSync(part).size : 0
  if (o.offset === 0 && current > 0) fs.rmSync(part, { force: true })
  else if (o.offset !== current) {
    o.body.resume()
    throw Object.assign(new FsError(`Parte fuera de orden (el servidor tiene ${current} bytes)`, 409), { received: current })
  }
  if (o.offset === 0) {
    cleanTmp(base)
    if (o.total > freeBytes(dir) - 512 * 1024 ** 2) throw new FsError('No hay espacio suficiente en el disco', 507)
  }

  let written = 0
  await new Promise<void>((resolve, reject) => {
    const ws = fs.createWriteStream(part, { flags: o.offset === 0 ? 'w' : 'a' })
    let failed: Error | null = null
    o.body.on('data', (c: Buffer) => {
      if (failed) return // se descarta el resto
      if (written + c.length > CHUNK_MAX_BYTES || o.offset + written + c.length > o.total) {
        failed = new FsError('La parte es más grande de lo indicado', 413)
        return
      }
      written += c.length
      if (!ws.write(c)) { o.body.pause(); ws.once('drain', () => o.body.resume()) }
    })
    o.body.on('end', () => ws.end())
    o.body.on('error', (e) => { failed = failed ?? e; ws.end() })
    ws.on('error', (e) => { failed = failed ?? e; o.body.resume() })
    ws.on('close', () => (failed ? reject(failed) : resolve()))
  })

  const received = o.offset + written
  if (received < o.total) return { received, done: false }

  if (o.stage) {
    const staged = path.join(dir, `${o.uploadId}.upload`)
    fs.renameSync(part, staged)
    return { received, done: true, staged: o.uploadId }
  }
  const finalAbs = destAbs as string
  if (fs.existsSync(finalAbs) && fs.statSync(finalAbs).isDirectory()) {
    fs.rmSync(part, { force: true })
    throw new FsError('Ya existe una carpeta con ese nombre', 409)
  }
  fs.mkdirSync(path.dirname(finalAbs), { recursive: true })
  fs.renameSync(part, finalAbs)
  return { received, done: true, path: relOf(base, finalAbs) }
}

// ── Archivos comprimidos ───────────────────────────────────

type Kind = 'zip' | 'tar' | 'rar' | '7z'

function detect(file: string): Kind | null {
  const fd = fs.openSync(file, 'r')
  const b = Buffer.alloc(264)
  const n = fs.readSync(fd, b, 0, b.length, 0)
  fs.closeSync(fd)
  const h = b.subarray(0, n)
  if (h[0] === 0x50 && h[1] === 0x4b && (h[2] === 0x03 || h[2] === 0x05 || h[2] === 0x07)) return 'zip'
  if (h[0] === 0x1f && h[1] === 0x8b) return 'tar' // .tar.gz
  if (h.subarray(0, 6).toString('hex') === 'fd377a585a00') return 'tar' // .tar.xz
  if (h.subarray(0, 3).toString() === 'BZh') return 'tar' // .tar.bz2
  if (h.subarray(257, 262).toString() === 'ustar') return 'tar'
  if (h.subarray(0, 4).toString() === 'Rar!') return 'rar'
  if (h.subarray(0, 6).toString('hex') === '377abcaf271c') return '7z'
  return null
}

export const isArchiveName = (name: string) => /\.(zip|jar|mcpack|tar|tgz|tar\.gz|tar\.xz|txz|tar\.bz2|rar|7z)$/i.test(name)

function run(bin: string, args: string[], okCodes = [0]): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] })
    let err = ''
    p.stderr.on('data', (d) => { err += d.toString() })
    p.on('error', reject)
    p.on('close', (code) => {
      if (okCodes.includes(code ?? -1)) return resolve()
      // Sin rutas internas en el mensaje
      const why = /end-of-central-directory|cannot find|not a zipfile|unexpected end|truncated|short read/i.test(err)
        ? 'el archivo está dañado o se subió incompleto; vuelve a comprimirlo y súbelo de nuevo'
        : /password|encrypt/i.test(err) ? 'tiene contraseña; comprímelo sin contraseña'
          : /unsupported compression|need PK compat/i.test(err) ? 'usa un método de compresión no soportado; comprímelo como .zip normal'
            : `${bin} terminó con código ${code}`
      reject(new FsError(`No se pudo descomprimir: ${why}`))
    })
  })
}

// Tamaño descomprimido de un zip (para no llenar el disco con un "zip bomba")
function zipUncompressed(file: string): number | null {
  if (!TOOLS.unzip) return null
  const r = spawnSync('unzip', ['-Zt', file], { encoding: 'utf8' })
  const m = /([\d,]+) bytes uncompressed/.exec(r.stdout || '')
  return m ? parseInt(m[1].replace(/,/g, '')) : null
}

// Quita enlaces simbólicos y archivos especiales; arregla permisos raros
function sanitize(dir: string): void {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name)
    const st = fs.lstatSync(p)
    if (st.isSymbolicLink() || !(st.isFile() || st.isDirectory())) { fs.rmSync(p, { force: true }); continue }
    if (st.isDirectory()) { fs.chmodSync(p, 0o755); sanitize(p) } else if ((st.mode & 0o600) !== 0o600) fs.chmodSync(p, 0o644)
  }
}

// Extrae `file` en una carpeta temporal nueva y la devuelve (el llamador la mueve/borra)
export async function extractToTemp(base: string, file: string): Promise<string> {
  const kind = detect(file)
  if (!kind) throw new FsError('No es un archivo comprimido reconocible (.zip, .tar.gz, .rar o .7z)', 415)
  const out = fs.mkdtempSync(path.join(tmpDir(base), 'x-'))
  try {
    if (kind === 'zip') {
      const size = zipUncompressed(file)
      if (size !== null && size > freeBytes(out) - 512 * 1024 ** 2) throw new FsError('No hay espacio en el disco para descomprimirlo', 507)
      if (TOOLS.unzip) await run('unzip', ['-qq', '-o', file, '-d', out], [0, 1])
      else if (TOOLS.bsdtar) await run('bsdtar', ['-xf', file, '-C', out])
      else new AdmZip(file).extractAllTo(out, true)
    } else if (kind === 'tar') {
      await run('tar', ['-xf', file, '-C', out, '--no-same-owner', '--no-same-permissions'])
    } else if (TOOLS.bsdtar) {
      await run('bsdtar', ['-xf', file, '-C', out])
    } else {
      throw new FsError(`Los .${kind} no se pueden abrir en este servidor: comprímelo como .zip`, 415)
    }
    sanitize(out)
    // Basura de macOS/Windows
    for (const junk of ['__MACOSX', '.DS_Store', 'Thumbs.db']) fs.rmSync(path.join(out, junk), { recursive: true, force: true })
    return out
  } catch (err) {
    fs.rmSync(out, { recursive: true, force: true })
    if (err instanceof FsError) throw err
    const msg = (err as Error).message
    throw new FsError(/END header|Invalid or unsupported/i.test(msg) ? 'El .zip está dañado o incompleto' : msg)
  }
}

// Mueve el contenido de `fromDir` a `toDir` (reemplaza lo que choque)
export function mergeInto(fromDir: string, toDir: string): void {
  fs.mkdirSync(toDir, { recursive: true })
  for (const name of fs.readdirSync(fromDir)) {
    const src = path.join(fromDir, name)
    const dst = path.join(toDir, name)
    if (fs.statSync(src).isDirectory() && fs.existsSync(dst) && fs.statSync(dst).isDirectory()) {
      mergeInto(src, dst)
    } else {
      fs.rmSync(dst, { recursive: true, force: true })
      fs.renameSync(src, dst)
    }
  }
}

// Extrae un archivo del servidor en una carpeta (por defecto, la suya)
export async function extract(base: string, rel: string, destRel?: string): Promise<string> {
  const file = resolveIn(base, rel)
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new FsError('No existe el archivo', 404)
  const dest = resolveIn(base, destRel ?? path.posix.dirname(rel.replace(/\\/g, '/')))
  const tmp = await extractToTemp(base, file)
  try {
    mergeInto(tmp, dest)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
  return relOf(base, dest)
}


// ── Papelera (7 días) ──────────────────────────────────────
// Lo borrado desde el panel se mueve a <servidor>/.qh-trash/<id>/item con
// un meta.json; se puede restaurar a su lugar durante TRASH_DAYS días.

export const TRASH_DAYS = 7
// Lo que pesa más que esto se borra directo (para no llenar el disco)
export const TRASH_MAX_BYTES = Math.round(parseFloat(process.env.TRASH_MAX_GB || '5') * 1024 ** 3)

export interface TrashItem { id: string; path: string; name: string; isDir: boolean; size: number; deletedAt: string; by: string | null; expiresAt: string }

/** Tamaño de un archivo o carpeta (sin seguir enlaces); corta si pasa `limit` */
export function sizeOf(p: string, limit = Infinity): number {
  let total = 0
  const stack = [p]
  while (stack.length) {
    const cur = stack.pop()!
    let st: fs.Stats
    try { st = fs.lstatSync(cur) } catch { continue }
    if (st.isDirectory()) {
      try { for (const n of fs.readdirSync(cur)) stack.push(path.join(cur, n)) } catch { /* sin permiso */ }
    } else total += st.size
    if (total > limit) return total
  }
  return total
}

function trashRoot(base: string): string { return path.join(realBase(base), TRASH_DIR) }

export function trash(base: string, rels: string[], by: string | null = null): { trashed: number; deleted: number } {
  let trashed = 0; let deleted = 0
  for (const rel of rels) {
    const clean = String(rel).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
    const name = path.posix.basename(clean)
    if (!clean || name === '.' || name === '..') throw new FsError('No se puede borrar la carpeta raíz')
    const target = path.join(resolveIn(base, path.posix.dirname(clean)), name)
    if (isLink(target)) { fs.unlinkSync(target); deleted++; continue }
    resolveIn(base, clean)
    if (!fs.existsSync(target)) continue
    const size = sizeOf(target, TRASH_MAX_BYTES + 1)
    if (size > TRASH_MAX_BYTES) { fs.rmSync(target, { recursive: true, force: true }); deleted++; continue }
    const id = `${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`
    const dir = path.join(trashRoot(base), id)
    fs.mkdirSync(dir, { recursive: true })
    const isDir = fs.statSync(target).isDirectory()
    fs.renameSync(target, path.join(dir, 'item'))
    const meta = { path: relOf(base, target), name, isDir, size, deletedAt: new Date().toISOString(), by }
    fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta))
    trashed++
  }
  return { trashed, deleted }
}

export function listTrash(base: string): TrashItem[] {
  expireTrash(base)
  const root = trashRoot(base)
  if (!fs.existsSync(root)) return []
  const out: TrashItem[] = []
  for (const id of fs.readdirSync(root)) {
    try {
      const m = JSON.parse(fs.readFileSync(path.join(root, id, 'meta.json'), 'utf8'))
      out.push({ id, ...m, expiresAt: new Date(new Date(m.deletedAt).getTime() + TRASH_DAYS * 86400_000).toISOString() })
    } catch { /* entrada rota: se limpia al expirar */ }
  }
  return out.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt))
}

const TRASH_ID = /^[a-z0-9]{6,12}-[a-f0-9]{8}$/

export function restoreTrash(base: string, id: string): string {
  if (!TRASH_ID.test(id)) throw new FsError('Elemento no válido')
  const dir = path.join(trashRoot(base), id)
  let meta: { path: string; name: string }
  try { meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8')) } catch { throw new FsError('Ya no está en la papelera', 404) }
  const parentRel = path.posix.dirname(meta.path) === '.' ? '' : path.posix.dirname(meta.path)
  const parent = resolveIn(base, parentRel)
  fs.mkdirSync(parent, { recursive: true })
  const dest = path.join(parent, freeName(parent, meta.name))
  resolveIn(base, relOf(base, dest))
  fs.renameSync(path.join(dir, 'item'), dest)
  fs.rmSync(dir, { recursive: true, force: true })
  return relOf(base, dest)
}

export function purgeTrash(base: string, ids?: string[]): number {
  const root = trashRoot(base)
  if (!fs.existsSync(root)) return 0
  const list = ids ?? fs.readdirSync(root)
  let n = 0
  for (const id of list) {
    if (ids && !TRASH_ID.test(id)) continue
    const p = path.join(root, id)
    if (fs.existsSync(p)) { fs.rmSync(p, { recursive: true, force: true }); n++ }
  }
  return n
}

/** Borra lo que lleva más de TRASH_DAYS días en la papelera; devuelve bytes liberados */
export function expireTrash(base: string, days = TRASH_DAYS): number {
  const root = path.join(base, TRASH_DIR)
  if (!fs.existsSync(root)) return 0
  const limit = Date.now() - days * 86400_000
  let freed = 0
  for (const id of fs.readdirSync(root)) {
    const p = path.join(root, id)
    let at = 0
    try { at = new Date(JSON.parse(fs.readFileSync(path.join(p, 'meta.json'), 'utf8')).deletedAt).getTime() }
    catch { try { at = fs.statSync(p).mtimeMs } catch { continue } }
    if (at < limit) { freed += sizeOf(p); fs.rmSync(p, { recursive: true, force: true }) }
  }
  return freed
}

// ── Historial de versiones de archivos de texto ────────────
// Al guardar desde el editor, la versión anterior queda en
// <servidor>/.qh-versions/<hash de la ruta>/<fecha>.txt (las últimas 25).

export const MAX_VERSIONS = 25
const VERSION_MAX_BYTES = 1024 * 1024
const VERSION_ID = /^\d{13}$/

function versionsDir(base: string, rel: string): string {
  const h = crypto.createHash('sha1').update(rel).digest('hex').slice(0, 20)
  return path.join(realBase(base), VERSIONS_DIR, h)
}

function snapshot(base: string, rel: string, file: string, next: string): void {
  if (!fs.existsSync(file)) return
  const st = fs.statSync(file)
  if (!st.isFile() || st.size > VERSION_MAX_BYTES || isBinary(file)) return
  const prev = fs.readFileSync(file, 'utf8')
  if (prev === next) return
  const dir = versionsDir(base, rel)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'path.txt'), rel)
  // Si se guarda varias veces en el mismo milisegundo, el id avanza
  let ts = Date.now()
  while (fs.existsSync(path.join(dir, `${ts}.txt`))) ts++
  fs.writeFileSync(path.join(dir, `${ts}.txt`), prev)
  const all = fs.readdirSync(dir).filter(f => /^\d{13}\.txt$/.test(f)).sort()
  for (const old of all.slice(0, Math.max(0, all.length - MAX_VERSIONS))) fs.rmSync(path.join(dir, old), { force: true })
}

export function listVersions(base: string, rel: string): { id: string; at: string; size: number }[] {
  const clean = relOf(base, resolveIn(base, rel))
  const dir = versionsDir(base, clean)
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir).filter(f => /^\d{13}\.txt$/.test(f)).sort().reverse().map(f => {
    const id = f.slice(0, 13)
    return { id, at: new Date(Number(id)).toISOString(), size: fs.statSync(path.join(dir, f)).size }
  })
}

export function readVersion(base: string, rel: string, id: string): string {
  if (!VERSION_ID.test(id)) throw new FsError('Versión no válida')
  const clean = relOf(base, resolveIn(base, rel))
  const p = path.join(versionsDir(base, clean), `${id}.txt`)
  if (!fs.existsSync(p)) throw new FsError('Esa versión ya no existe', 404)
  return fs.readFileSync(p, 'utf8')
}

/** Vuelve a una versión (la actual queda guardada en el historial) */
export function restoreVersion(base: string, rel: string, id: string): void {
  writeText(base, rel, readVersion(base, rel, id))
}
