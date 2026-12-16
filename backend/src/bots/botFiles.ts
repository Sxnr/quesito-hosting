// =========================================================
// Bots — explorador de archivos dentro de la carpeta del bot
// Todas las rutas pasan por safeResolve (no se sale de la carpeta).
// =========================================================

import fs from 'fs'
import path from 'path'
import { safeResolve } from '../utils/safePath'

function isTextFile(filePath: string): boolean {
  return /\.(txt|properties|json|yml|yaml|toml|cfg|conf|ini|log|xml|csv|env|mcmeta|js|ts|py|md|lock|gitignore|gitattributes)$/i.test(
    filePath,
  )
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

export function readFile(baseDir: string, relPath: string): { path: string; content: string } {
  const filePath = safeResolve(baseDir, relPath)
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory())
    throw new Error('Archivo no encontrado')
  if (!isTextFile(filePath)) throw new Error('Solo se pueden editar archivos de texto')
  return { path: relPath, content: fs.readFileSync(filePath, 'utf8') }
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
