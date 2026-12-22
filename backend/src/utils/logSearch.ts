// =========================================================
// BUSCAR EN LOS REGISTROS — Filtra la consola guardada en disco
// por texto, tipo de línea (error, aviso, panel) y fechas. Lee el
// archivo actual y los rotados, línea por línea (sin cargar todo
// a memoria) y devuelve las últimas coincidencias.
// =========================================================

import fs from 'fs'
import readline from 'readline'

export type LogLevel = 'error' | 'warn' | 'info' | 'panel'

export interface LogFilter {
  q?: string
  regex?: boolean
  levels?: LogLevel[]
  from?: Date | null
  to?: Date | null
  limit?: number
}

export interface LogHit { time: string | null; level: LogLevel; text: string }

const ERROR_RE = /\b\w*(?:error|exception)s?\b|\b(?:traceback|fatal|unhandled|panic|uncaught|failed|falló|crash(?:ed)?)\b|\[(?:ERROR|SEVERE|FATAL|Error)\]/i
const WARN_RE = /\b(warn(?:ing)?|deprecat\w*|aviso)\b|\[(?:WARN|WARNING|Aviso)\]/i
const PANEL_RE = /\[(?:Panel|Sistema|OK)\]/

export function classify(line: string): LogLevel {
  if (ERROR_RE.test(line)) return 'error'
  if (WARN_RE.test(line)) return 'warn'
  if (PANEL_RE.test(line)) return 'panel'
  return 'info'
}

// Fecha de la línea: "2026-12-19T21:16:58.493Z …" o "[2026-12-19 21:16:58] …"
export function lineTime(line: string): Date | null {
  const iso = line.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)/)
  if (iso) return new Date(iso[1])
  const loc = line.match(/^\[(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})\]/)
  if (loc) return new Date(+loc[1], +loc[2] - 1, +loc[3], +loc[4], +loc[5], +loc[6])
  return null
}

export function makeMatcher(q: string | undefined, regex: boolean | undefined): ((s: string) => boolean) | null {
  if (!q) return null
  if (regex) {
    if (q.length > 200) throw new Error('La expresión es demasiado larga')
    const re = new RegExp(q, 'i')
    return (s) => re.test(s)
  }
  const needle = q.toLowerCase()
  return (s) => s.toLowerCase().includes(needle)
}

/** Busca en los archivos (del más viejo al más nuevo) y devuelve las últimas `limit` líneas que coinciden */
export async function searchLogs(files: string[], f: LogFilter): Promise<{ hits: LogHit[]; scanned: number; total: number }> {
  const limit = Math.min(Math.max(f.limit ?? 500, 1), 20000)
  const match = makeMatcher(f.q, f.regex)
  const levels = f.levels?.length ? new Set(f.levels) : null
  const hits: LogHit[] = []
  let scanned = 0
  let total = 0
  let lastTime: Date | null = null
  for (const file of files) {
    if (!fs.existsSync(file)) continue
    const rl = readline.createInterface({ input: fs.createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity })
    for await (const line of rl) {
      if (!line) continue
      scanned++
      // Las líneas sin fecha (trazas de error) heredan la de la anterior
      const t: Date | null = lineTime(line) ?? lastTime
      if (t) lastTime = t
      if (f.from && (!t || t < f.from)) continue
      if (f.to && (!t || t > f.to)) continue
      const level = classify(line)
      if (levels && !levels.has(level)) continue
      if (match && !match(line)) continue
      total++
      hits.push({ time: t ? t.toISOString() : null, level, text: line })
      if (hits.length > limit) hits.shift()
    }
  }
  return { hits, scanned, total }
}
