// =========================================================
// Bots — explorador de archivos dentro de la carpeta del bot
// Todas las rutas pasan por safeResolve (no se sale de la carpeta).
// =========================================================

import fs from 'fs'
import path from 'path'
import { safeResolve } from '../utils/safePath'

const MAX_EDIT_BYTES = 2 * 1024 * 1024

/** Texto = sin bytes nulos en los primeros 8 KB (sirve para cualquier extensión o sin ella) */
export function looksText(buf: Buffer): boolean {
  return !buf.subarray(0, 8192).includes(0)
}

export function listFiles(baseDir: string, dir = ''): { entries: Array<{ name: string; path: string; isDir: boolean; size?: number; mtime?: string }>; current: string } {
  const target = safeResolve(baseDir, dir)
  if (!fs.existsSync(target)) throw new Error('Directorio no encontrado')
  const entries = fs.readdirSync(target, { withFileTypes: true })
  const files = entries
    .map((e) => ({
      name: e.name,
      path: e.name,
      isDir: e.isDirectory(),
      size: e.isFile() ? fs.statSync(path.join(target, e.name)).size : undefined,
      mtime: fs.statSync(path.join(target, e.name)).mtime.toISOString(),
    }))
    .sort((a, b) => (a.isDir !== b.isDir ? (a.isDir ? -1 : 1) : a.name.localeCompare(b.name)))
  return { entries: files, current: dir }
}

export function readFile(baseDir: string, relPath: string): { path: string; content: string; isText: boolean } {
  const filePath = safeResolve(baseDir, relPath)
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory())
    throw new Error('Archivo no encontrado')
  if (fs.statSync(filePath).size > MAX_EDIT_BYTES) throw new Error('El archivo pesa más de 2 MB: descárgalo para editarlo')
  const buf = fs.readFileSync(filePath)
  if (!looksText(buf)) return { path: relPath, content: '', isText: false }
  return { path: relPath, content: buf.toString('utf8'), isText: true }
}

export function writeFile(baseDir: string, relPath: string, content: string): void {
  const filePath = safeResolve(baseDir, relPath)
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, content ?? '', 'utf8')
}

export function deletePath(baseDir: string, relPath: string): void {
  const target = safeResolve(baseDir, relPath)
  fs.rmSync(target, { recursive: true, force: true })
}

export function uploadFile(baseDir: string, relPath: string, buffer: Buffer): string {
  const filePath = safeResolve(baseDir, relPath)
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, buffer)
  return relPath
}
