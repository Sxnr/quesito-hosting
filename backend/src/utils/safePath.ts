// =========================================================
// SAFE PATH — Resolución de rutas confinada a una carpeta base
// ---------------------------------------------------------
// Evita que un usuario escape de la carpeta de su servidor/bot/sitio
// con "../" o con carpetas vecinas de nombre parecido.
//
// Ojo: comparar solo con startsWith(base) NO basta: con base
// "/servers/mundo" dejaría pasar "/servers/mundo-otro/...". Por eso se
// exige que la ruta sea la base exacta o empiece por "base + separador".
// =========================================================

import path from 'path'

export function isInside(baseDir: string, target: string): boolean {
  const base = path.resolve(baseDir)
  const resolved = path.resolve(target)
  return resolved === base || resolved.startsWith(base + path.sep)
}

export function safeResolve(baseDir: string, subPath = ''): string {
  const base = path.resolve(baseDir)
  const resolved = path.resolve(base, subPath)
  if (!isInside(base, resolved)) throw new Error('Path no permitido')
  return resolved
}
