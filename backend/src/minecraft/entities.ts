// =========================================================
// ¿DÓNDE HAY DEMASIADAS ENTIDADES?
// ---------------------------------------------------------
// Usa "paper entity list" (Paper, Purpur, Folia…):
//   paper entity list * <mundo>          → cuántas hay de cada tipo
//   paper entity list <tipo> <mundo>     → en qué chunks están
// Junta todo y devuelve los tipos más numerosos y los chunks más
// cargados (granjas, mobs atascados, objetos tirados…).
// Las respuestas no salen en la consola (capture las oculta).
// =========================================================

import fs from 'fs'
import path from 'path'
import { readProperties } from './players'

export interface TypeCount { type: string; ticking: number; idle: number; total: number }
export interface ChunkCount { world: string; cx: number; cz: number; x: number; z: number; total: number; ticking: boolean; types: Record<string, number> }
export interface EntityReport {
  at: number
  total: number
  ticking: number
  worlds: { name: string; total: number; ticking: number }[]
  types: TypeCount[]
  chunks: ChunkCount[]
  verdict: string
}

const PAPER_FAMILY = ['paper', 'purpur', 'pufferfish', 'leaves'] // Folia responde "No entities found"
export const entityScanSupported = (software: string) => PAPER_FAMILY.includes(software.toLowerCase())

const RE_TOTAL = /Total Ticking:\s*(\d+),\s*Total Non-Ticking:\s*(\d+)/i
const RE_TYPE = /^\s*(\d+)\s*\((\d+)\)\s*:\s*(\S+)/
const RE_HEAD = /^\s*Entity:\s*(\S+)\s+Total Ticking/i
const RE_CHUNK = /^\s*(\d+):\s*(-?\d+),\s*(-?\d+)\s*\((Ticking|Non-Ticking)\)/i

/** Líneas que pertenecen a la respuesta de "paper entity list" */
export const isEntityLine = (t: string) =>
  RE_TOTAL.test(t) || RE_TYPE.test(t) || RE_CHUNK.test(t) || /First number is ticking|Could not find|no entities|Please specify|Usage: \/paper entity/i.test(t)

/** "paper entity list * <mundo>" → totales y conteo por tipo */
export function parseTypeList(lines: string[]): { ticking: number; idle: number; types: TypeCount[] } {
  let ticking = 0; let idle = 0
  const types: TypeCount[] = []
  for (const l of lines) {
    if (RE_HEAD.test(l)) continue
    const t = RE_TOTAL.exec(l)
    if (t) { ticking = Number(t[1]); idle = Number(t[2]); continue }
    const m = RE_TYPE.exec(l)
    if (m) types.push({ type: m[3], ticking: Number(m[1]), idle: Number(m[2]), total: Number(m[1]) + Number(m[2]) })
  }
  return { ticking, idle, types }
}

/** Varias respuestas de "paper entity list <tipo> <mundo>" seguidas → chunks */
export function parseChunkLists(lines: string[], world: string): ChunkCount[] {
  const byChunk = new Map<string, ChunkCount>()
  let current: string | null = null
  for (const l of lines) {
    const h = RE_HEAD.exec(l)
    if (h) { current = h[1]; continue }
    const m = RE_CHUNK.exec(l)
    if (!m || !current) continue
    const cx = Number(m[2]); const cz = Number(m[3]); const n = Number(m[1])
    const key = `${cx},${cz}`
    const c = byChunk.get(key) ?? { world, cx, cz, x: cx * 16 + 8, z: cz * 16 + 8, total: 0, ticking: false, types: {} }
    c.total += n
    c.types[current] = (c.types[current] ?? 0) + n
    if (/^Ticking$/i.test(m[4])) c.ticking = true
    byChunk.set(key, c)
  }
  return [...byChunk.values()]
}

/** Mundos del servidor (carpetas con level.dat) empezando por el principal */
export function worldsOf(dir: string): string[] {
  const level = readProperties(dir)['level-name'] || 'world'
  const out = [level, `${level}_nether`, `${level}_the_end`].filter((w) => fs.existsSync(path.join(dir, w, 'level.dat')))
  try {
    for (const d of fs.readdirSync(dir)) {
      if (!out.includes(d) && /^[\w.-]+$/.test(d) && fs.existsSync(path.join(dir, d, 'level.dat'))) out.push(d)
    }
  } catch { /* sin acceso */ }
  return out.length ? out.slice(0, 8) : [level]
}

export function entityVerdict(r: Pick<EntityReport, 'chunks' | 'types' | 'total'>): string {
  const worst = r.chunks[0]
  const item = r.types.find((t) => t.type === 'minecraft:item')
  if (worst && worst.total >= 150) return `Hay un chunk con ${worst.total} entidades (${worst.world} ${worst.x}, ${worst.z}): seguramente una granja o mobs atascados. Eso solo puede bajar el TPS.`
  if (item && item.total >= 500) return `Hay ${item.total} objetos tirados en el suelo: conviene limpiarlos o activar el modo evento (los junta).`
  if (worst && worst.total >= 60) return `El chunk más cargado tiene ${worst.total} entidades (${worst.world} ${worst.x}, ${worst.z}). Vale la pena revisarlo.`
  if (r.total >= 3000) return `Hay ${r.total} entidades en total: el modo evento ayuda a que los mobs lejanos no consuman.`
  return 'Nada fuera de lo normal: ninguna zona tiene demasiadas entidades.'
}

type Capture = (cmd: string | string[], test: (t: string) => boolean, opts: { timeoutMs?: number; settleMs?: number }) => Promise<string[]>

/** Cuenta las entidades de todos los mundos (los 6 tipos más numerosos de cada mundo, por chunk) */
export async function scanEntities(capture: Capture, worlds: string[], topTypes = 6): Promise<EntityReport> {
  const report: EntityReport = { at: Date.now(), total: 0, ticking: 0, worlds: [], types: [], chunks: [], verdict: '' }
  const typeTotals = new Map<string, TypeCount>()
  for (const w of worlds) {
    const lines = await capture(`paper entity list * ${w}`, isEntityLine, { timeoutMs: 5000, settleMs: 500 })
    const list = parseTypeList(lines)
    const total = list.ticking + list.idle
    if (!lines.length || (!total && !list.types.length)) continue
    report.worlds.push({ name: w, total, ticking: list.ticking })
    report.total += total; report.ticking += list.ticking
    for (const t of list.types) {
      const prev = typeTotals.get(t.type) ?? { type: t.type, ticking: 0, idle: 0, total: 0 }
      prev.ticking += t.ticking; prev.idle += t.idle; prev.total += t.total
      typeTotals.set(t.type, prev)
    }
    const top = [...list.types].sort((a, b) => b.total - a.total).slice(0, topTypes).filter((t) => t.total > 0)
    if (!top.length) continue
    const chunkLines = await capture(top.map((t) => `paper entity list ${t.type} ${w}`),
      (t) => RE_HEAD.test(t) || RE_CHUNK.test(t), { timeoutMs: 8000, settleMs: 600 })
    report.chunks.push(...parseChunkLists(chunkLines, w))
  }
  report.types = [...typeTotals.values()].sort((a, b) => b.total - a.total)
  report.chunks.sort((a, b) => b.total - a.total)
  report.chunks = report.chunks.slice(0, 20)
  report.verdict = entityVerdict(report)
  return report
}
