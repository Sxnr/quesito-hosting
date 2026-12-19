// =========================================================
// PRE-GENERAR el mundo con Chunky
// ---------------------------------------------------------
// Generar el terreno de antemano evita el lag cuando los jugadores
// exploran lejos. Chunky (plugin o mod, Modrinth fALzjamp) hace el
// trabajo; el panel arma los comandos y lee el avance de la consola:
//   "Task running for world. Processed: 1234 chunks (12.34%), ETA: 0:01:23, Rate: 45.6 cps, Current: 10, -3"
//   "Task finished for world. Processed: …"
//   "Task stopped for world." / "Task paused for world."
// =========================================================

import fs from 'fs'
import path from 'path'
import type { MinecraftInstance, ConsoleMessage } from './MinecraftInstance'
import { cleanLine } from './MinecraftInstance'
import { PlayersError, hasPlugin, readProperties } from './players'

export const CHUNKY_PROJECT = 'fALzjamp'

export type Dimension = 'overworld' | 'nether' | 'end'
export type Shape = 'square' | 'circle'

export interface PregenState {
  world: string
  state: 'running' | 'paused' | 'finished' | 'stopped'
  percent: number
  processed: number
  eta: string | null
  rate: number | null
  updatedAt: number
}

const states = new Map<number, Map<string, PregenState>>()
const attached = new WeakSet<MinecraftInstance>()

const RUNNING = /Task running for (\S+?)\. Processed: (\d+) chunks \(([\d.,]+)%\)(?:, ETA: ([\d:]+))?(?:, Rate: ([\d.,]+) cps)?/i
const FINISHED = /Task finished for (\S+?)\. Processed: (\d+) chunks \(([\d.,]+)%\)/i
const STOPPED = /Task (stopped|paused|cancelled) for (\S+?)\./i

export function parseChunkyLine(text: string): Partial<PregenState> & { world: string } | null {
  let m = text.match(RUNNING)
  if (m) {
    return {
      world: m[1], state: 'running', processed: Number(m[2]), percent: Number(m[3].replace(',', '.')),
      eta: m[4] ?? null, rate: m[5] ? Number(m[5].replace(',', '.')) : null,
    }
  }
  m = text.match(FINISHED)
  if (m) return { world: m[1], state: 'finished', processed: Number(m[2]), percent: 100, eta: null }
  m = text.match(STOPPED)
  if (m) return { world: m[2], state: m[1].toLowerCase() === 'paused' ? 'paused' : 'stopped', eta: null }
  return null
}

function record(id: number, text: string): void {
  const p = parseChunkyLine(text)
  if (!p) return
  const map = states.get(id) ?? new Map<string, PregenState>()
  const prev = map.get(p.world)
  map.set(p.world, {
    world: p.world,
    state: p.state ?? prev?.state ?? 'running',
    percent: p.percent ?? prev?.percent ?? 0,
    processed: p.processed ?? prev?.processed ?? 0,
    eta: p.eta !== undefined ? p.eta : prev?.eta ?? null,
    rate: p.rate !== undefined ? p.rate : prev?.rate ?? null,
    updatedAt: Date.now(),
  })
  states.set(id, map)
}

export function attachPregen(inst: MinecraftInstance): void {
  if (attached.has(inst)) return
  attached.add(inst)
  inst.on('console', (msg: ConsoleMessage) => {
    if (msg.text.includes('Task ')) record(inst.id, cleanLine(msg.text))
  })
  inst.on('status', (s: string) => {
    // al apagarse, lo que iba corriendo queda en pausa (Chunky lo retoma con "continue")
    if (s !== 'offline') return
    for (const st of states.get(inst.id)?.values() ?? []) if (st.state === 'running') st.state = 'paused'
  })
}

export function pregenStates(id: number): PregenState[] {
  return [...(states.get(id)?.values() ?? [])]
}

export function chunkyInstalled(dir: string): boolean {
  return hasPlugin(dir, /^chunky/i)
}

// Nombre del mundo para Chunky: carpeta en plugins, id de dimensión en mods
export function worldName(dir: string, kind: 'plugin' | 'mod', dim: Dimension): string {
  if (kind === 'mod') return dim === 'overworld' ? 'minecraft:overworld' : dim === 'nether' ? 'minecraft:the_nether' : 'minecraft:the_end'
  const base = (readProperties(dir)['level-name'] || 'world').replace(/[^\w.-]/g, '')
  return dim === 'overworld' ? base : dim === 'nether' ? `${base}_nether` : `${base}_the_end`
}

// Chunky viene avisando el avance cada 1 s: llena la consola y el log.
// Se deja cada 30 s (el panel pregunta con "chunky progress") y que siga
// solo tras un reinicio. Devuelve true si cambió algo.
export function tuneChunky(dir: string, kind: 'plugin' | 'mod'): boolean {
  if (kind === 'plugin') {
    const file = path.join(dir, 'plugins', 'Chunky', 'config.yml')
    let text: string
    try { text = fs.readFileSync(file, 'utf8') } catch {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, 'version: 2\nlanguage: en\ncontinue-on-restart: true\nforce-load-existing-chunks: false\nsilent: false\nupdate-interval: 30\n')
      return true
    }
    const next = text
      .replace(/^update-interval:\s*1\s*$/m, 'update-interval: 30')
      .replace(/^continue-on-restart:\s*false\s*$/m, 'continue-on-restart: true')
    if (next === text) return false
    fs.writeFileSync(file, next)
    return true
  }
  const file = path.join(dir, 'config', 'chunky', 'config.json')
  try {
    const cfg = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>
    let changed = false
    for (const k of ['updateInterval', 'update-interval']) if (cfg[k] === 1) { cfg[k] = 30; changed = true }
    for (const k of ['continueOnRestart', 'continue-on-restart']) if (cfg[k] === false) { cfg[k] = true; changed = true }
    if (changed) fs.writeFileSync(file, JSON.stringify(cfg, null, 2))
    return changed
  } catch { return false }
}

export interface PregenRequest {
  dimension: Dimension
  shape: Shape
  radius: number
  center: 'spawn' | { x: number; z: number }
}

const int = (v: unknown, min: number, max: number, what: string) => {
  const n = Number(v)
  if (!Number.isInteger(n) || n < min || n > max) throw new PlayersError(`${what}: entre ${min} y ${max}`)
  return n
}

export function startCommands(world: string, req: PregenRequest): string[] {
  if (!['overworld', 'nether', 'end'].includes(req.dimension)) throw new PlayersError('Dimensión inválida')
  if (!['square', 'circle'].includes(req.shape)) throw new PlayersError('Forma inválida')
  const radius = int(req.radius, 16, 50_000, 'Radio')
  const center = req.center === 'spawn'
    ? 'chunky spawn'
    : `chunky center ${int(req.center?.x, -29_000_000, 29_000_000, 'Centro X')} ${int(req.center?.z, -29_000_000, 29_000_000, 'Centro Z')}`
  return [`chunky world ${world}`, `chunky shape ${req.shape}`, center, `chunky radius ${radius}`, 'chunky start']
}

// Chunks que se van a generar (aprox.)
export function estimateChunks(shape: Shape, radius: number): number {
  const side = Math.ceil((radius * 2) / 16)
  return Math.round(shape === 'circle' ? (Math.PI * side * side) / 4 : side * side)
}

const CHUNKY_LINE = /Task|reload|chunky confirm|start anyway|already|No tasks|Unknown or incomplete command|Unknown command|<--\[HERE\]|Selected|Center|Radius|Shape|World/i

export type StartResult = { ok: true; message: string } | { ok: false; reason: 'confirm' | 'disk' | 'inactive' | 'error'; message: string }

export async function startPregen(inst: MinecraftInstance, world: string, req: PregenRequest, opts: { reload?: boolean } = {}): Promise<StartResult> {
  const cmds = startCommands(world, req)
  if (opts.reload) cmds.unshift('chunky reload')
  const lines = await inst.capture(cmds, (t) => CHUNKY_LINE.test(t), { timeoutMs: 4000, settleMs: 500 })
  const all = lines.join('\n')
  if (/Unknown or incomplete command|Unknown command/i.test(all)) {
    return { ok: false, reason: 'inactive', message: 'Chunky está instalado pero el servidor todavía no lo cargó: reinicia el servidor.' }
  }
  if (/start anyway/i.test(all)) return { ok: false, reason: 'disk', message: 'Chunky avisa que podría faltar espacio en disco.' }
  if (/chunky confirm|already/i.test(all)) return { ok: false, reason: 'confirm', message: 'Ya había un pre-generado empezado en este mundo.' }
  if (/Task started/i.test(all)) {
    record(inst.id, `Task running for ${world}. Processed: 0 chunks (0.00%)`)
    return { ok: true, message: 'Pre-generado iniciado' }
  }
  return { ok: true, message: 'Comandos enviados a Chunky' }
}

export async function controlPregen(inst: MinecraftInstance, action: 'pause' | 'continue' | 'cancel' | 'confirm'): Promise<string[]> {
  if (!['pause', 'continue', 'cancel', 'confirm'].includes(action)) throw new PlayersError('Acción inválida')
  const lines = await inst.capture(`chunky ${action}`, (t) => CHUNKY_LINE.test(t), { timeoutMs: 3000, settleMs: 400 })
  if (action === 'cancel') states.delete(inst.id)
  if (action === 'pause') for (const st of states.get(inst.id)?.values() ?? []) if (st.state === 'running') st.state = 'paused'
  return lines
}

// Consulta el avance (oculto de la consola)
export async function refreshProgress(inst: MinecraftInstance): Promise<void> {
  if (inst.status !== 'online') return
  const lines = await inst.capture('chunky progress', (t) => /Task running|No tasks|Unknown or incomplete command/i.test(t), { timeoutMs: 2000, settleMs: 300 })
  for (const l of lines) record(inst.id, l)
}
