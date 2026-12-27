// =========================================================
// MODO EVENTO (muchos jugadores)
// ---------------------------------------------------------
// Un clic deja el servidor listo para un evento grande: menos
// distancia de simulación, menos mobs por jugador, mobs lejanos
// que "duermen", menos choques entre entidades, explosiones
// optimizadas… Solo toca lo que casi no se nota al jugar.
//
// Antes de cambiar nada guarda una copia de cada archivo en
// <servidor>/.quesito-evento/, y "Volver a como estaba" la repone
// tal cual (si un archivo no existía, lo borra).
// Paper/Purpur usan todo; Spigot lo de bukkit/spigot; Fabric,
// Forge y vanilla solo server.properties.
// =========================================================

import fs from 'fs'
import os from 'os'
import path from 'path'
import { parseDocument, isMap } from 'yaml'
import { readProperties, writeProperties } from './players'

export const BACKUP_DIR = '.quesito-evento'
const META = 'evento.json'

type FileKind = 'props' | 'bukkit' | 'spigot' | 'paper' | 'paperGlobal'
export interface Tweak { file: FileKind; key: string; value: string | number | boolean; label: string }

// Qué cambia el modo evento. key: "a.b.c" en YAML, o la propiedad tal cual
// Folia por defecto usa pocos hilos; la mitad de los del equipo deja aire para la red y los chunks
export const FOLIA_THREADS = Math.max(2, Math.floor(os.cpus().length / 2))

export const TWEAKS: Tweak[] = [
  // server.properties
  { file: 'props', key: 'simulation-distance', value: 5, label: 'Distancia de simulación: 5 chunks (mobs y cultivos solo cerca de cada jugador)' },
  { file: 'props', key: 'view-distance', value: 8, label: 'Distancia de vista: 8 chunks (el mundo se sigue viendo lejos)' },
  { file: 'props', key: 'entity-broadcast-range-percentage', value: 75, label: 'Las entidades lejanas se envían un poco menos lejos' },
  { file: 'props', key: 'network-compression-threshold', value: 256, label: 'Compresión de red: menos CPU por jugador' },
  { file: 'props', key: 'sync-chunk-writes', value: false, label: 'Guardado de chunks sin bloquear el juego' },
  // bukkit.yml
  { file: 'bukkit', key: 'spawn-limits.monsters', value: 50, label: 'Máximo de monstruos por jugador: 50 (normal 70)' },
  { file: 'bukkit', key: 'spawn-limits.animals', value: 8, label: 'Máximo de animales por jugador: 8 (normal 10)' },
  { file: 'bukkit', key: 'spawn-limits.water-animals', value: 3, label: 'Peces y calamares: 3 (normal 5)' },
  { file: 'bukkit', key: 'spawn-limits.water-ambient', value: 10, label: 'Peces tropicales: 10 (normal 20)' },
  { file: 'bukkit', key: 'spawn-limits.ambient', value: 1, label: 'Murciélagos: 1 (normal 15)' },
  { file: 'bukkit', key: 'ticks-per.monster-spawns', value: 2, label: 'Intenta generar monstruos cada 2 ticks en vez de cada 1' },
  // spigot.yml (para todos los mundos)
  { file: 'spigot', key: 'world-settings.default.entity-activation-range.animals', value: 16, label: 'Animales a más de 16 bloques "duermen"' },
  { file: 'spigot', key: 'world-settings.default.entity-activation-range.monsters', value: 24, label: 'Monstruos a más de 24 bloques "duermen"' },
  { file: 'spigot', key: 'world-settings.default.entity-activation-range.misc', value: 8, label: 'Objetos y otros a más de 8 bloques "duermen"' },
  { file: 'spigot', key: 'world-settings.default.entity-activation-range.villagers', value: 16, label: 'Aldeanos a más de 16 bloques "duermen"' },
  { file: 'spigot', key: 'world-settings.default.merge-radius.item', value: 3.5, label: 'Objetos tirados se juntan en un radio de 3.5' },
  { file: 'spigot', key: 'world-settings.default.merge-radius.exp', value: 4, label: 'Orbes de experiencia se juntan en un radio de 4' },
  { file: 'spigot', key: 'world-settings.default.mob-spawn-range', value: 6, label: 'Los mobs aparecen hasta 6 chunks de cada jugador' },
  // config/paper-world-defaults.yml
  { file: 'paper', key: 'collisions.max-entity-collisions', value: 2, label: 'Cada entidad choca con máximo 2 a la vez (normal 8)' },
  { file: 'paper', key: 'environment.optimize-explosions', value: true, label: 'Explosiones optimizadas (TNT y creepers cuestan menos)' },
  { file: 'paper', key: 'chunks.prevent-moving-into-unloaded-chunks', value: true, label: 'Nadie entra a chunks que aún no cargan (evita tirones)' },
  { file: 'paper', key: 'misc.update-pathfinding-on-block-update', value: false, label: 'Los mobs no recalculan su camino por cada bloque que cambia' },
  { file: 'paper', key: 'tick-rates.mob-spawner', value: 2, label: 'Los spawners se revisan cada 2 ticks' },
  { file: 'paper', key: 'tick-rates.grass-spread', value: 4, label: 'El pasto se expande cada 4 ticks' },
  { file: 'paper', key: 'chunks.entity-per-chunk-save-limit.arrow', value: 16, label: 'Máximo 16 flechas guardadas por chunk' },
  { file: 'paper', key: 'chunks.entity-per-chunk-save-limit.experience_orb', value: 16, label: 'Máximo 16 orbes de experiencia guardados por chunk' },
  { file: 'paper', key: 'chunks.entity-per-chunk-save-limit.snowball', value: 8, label: 'Máximo 8 bolas de nieve guardadas por chunk' },
  // config/paper-global.yml (solo Folia): cuántos núcleos reparten las regiones
  { file: 'paperGlobal', key: 'threaded-regions.threads', value: FOLIA_THREADS, label: `Folia usa ${FOLIA_THREADS} hilos para las regiones (la mitad del equipo)` },
]

const FILE_PATH: Record<FileKind, string> = {
  props: 'server.properties',
  bukkit: 'bukkit.yml',
  spigot: 'spigot.yml',
  paper: path.join('config', 'paper-world-defaults.yml'),
  paperGlobal: path.join('config', 'paper-global.yml'),
}

const BUKKIT = ['paper', 'purpur', 'spigot', 'folia', 'pufferfish', 'leaves']
const PAPER = ['paper', 'purpur', 'folia', 'pufferfish', 'leaves']

/** Archivos que se tocan según el tipo de servidor */
export function filesFor(software: string): FileKind[] {
  const s = software.toLowerCase()
  if (s === 'folia') return ['props', 'bukkit', 'spigot', 'paper', 'paperGlobal']
  if (PAPER.includes(s)) return ['props', 'bukkit', 'spigot', 'paper']
  if (BUKKIT.includes(s)) return ['props', 'bukkit', 'spigot']
  return ['props']
}

interface Meta { appliedAt: string; files: { file: FileKind; existed: boolean }[]; maxPlayers: number | null }

export interface EventStatus {
  active: boolean
  appliedAt: string | null
  /** Archivos de Paper/Spigot que aún no existen: se crean al primer arranque */
  pending: string[]
  changes: { label: string; current: string | null; event: string; file: string }[]
}

// ── YAML ──
function readYaml(file: string) {
  try { return parseDocument(fs.readFileSync(file, 'utf8')) } catch { return null }
}

function yamlGet(file: string, key: string): string | null {
  const doc = readYaml(file)
  if (!doc || !isMap(doc.contents)) return null
  const v = doc.getIn(key.split('.'))
  return v === undefined || v === null ? null : String(v)
}

function yamlSet(file: string, pairs: [string, Tweak['value']][]): void {
  const doc = readYaml(file)
  if (!doc || !isMap(doc.contents)) return
  for (const [k, v] of pairs) doc.setIn(k.split('.'), v)
  const tmp = `${file}.tmp`
  fs.writeFileSync(tmp, doc.toString())
  fs.renameSync(tmp, file)
}

function currentValue(dir: string, t: Tweak): string | null {
  const file = path.join(dir, FILE_PATH[t.file])
  if (t.file === 'props') return readProperties(dir)[t.key] ?? null
  return yamlGet(file, t.key)
}

function readMeta(dir: string): Meta | null {
  try { return JSON.parse(fs.readFileSync(path.join(dir, BACKUP_DIR, META), 'utf8')) as Meta } catch { return null }
}

export function eventStatus(dir: string, software: string): EventStatus {
  const meta = readMeta(dir)
  const kinds = filesFor(software)
  const pending = kinds.filter((k) => k !== 'props' && !fs.existsSync(path.join(dir, FILE_PATH[k]))).map((k) => FILE_PATH[k])
  return {
    active: !!meta,
    appliedAt: meta?.appliedAt ?? null,
    pending,
    changes: TWEAKS.filter((t) => kinds.includes(t.file)).map((t) => ({
      label: t.label, current: currentValue(dir, t), event: String(t.value), file: FILE_PATH[t.file],
    })),
  }
}

/** Activa el modo evento (guarda copia de los archivos la primera vez) */
export function applyEventMode(dir: string, software: string, opts: { maxPlayers?: number | null } = {}): EventStatus {
  const kinds = filesFor(software)
  const bdir = path.join(dir, BACKUP_DIR)
  if (!readMeta(dir)) {
    fs.mkdirSync(bdir, { recursive: true })
    const files: Meta['files'] = []
    for (const k of kinds) {
      const src = path.join(dir, FILE_PATH[k])
      const existed = fs.existsSync(src)
      if (existed) fs.copyFileSync(src, path.join(bdir, k))
      files.push({ file: k, existed })
    }
    const meta: Meta = { appliedAt: new Date().toISOString(), files, maxPlayers: opts.maxPlayers ?? null }
    fs.writeFileSync(path.join(bdir, META), JSON.stringify(meta, null, 2))
  }

  const props: Record<string, string> = {}
  for (const t of TWEAKS.filter((x) => x.file === 'props')) props[t.key] = String(t.value)
  if (opts.maxPlayers && opts.maxPlayers > 0) props['max-players'] = String(Math.min(1000, Math.round(opts.maxPlayers)))
  writeProperties(dir, props)

  for (const k of kinds.filter((x) => x !== 'props')) {
    const file = path.join(dir, FILE_PATH[k])
    if (!fs.existsSync(file)) continue // se crea al primer arranque; se aplica al volver a activar
    yamlSet(file, TWEAKS.filter((t) => t.file === k).map((t) => [t.key, t.value]))
  }
  return eventStatus(dir, software)
}

/** Vuelve todo a como estaba antes del modo evento */
export function restoreEventMode(dir: string, software: string): EventStatus {
  const meta = readMeta(dir)
  if (!meta) return eventStatus(dir, software)
  const bdir = path.join(dir, BACKUP_DIR)
  for (const f of meta.files) {
    const dest = path.join(dir, FILE_PATH[f.file])
    const copy = path.join(bdir, f.file)
    if (f.existed && fs.existsSync(copy)) fs.copyFileSync(copy, dest)
    // Un YAML que no existía y Paper creó después se deja con los valores de evento quitados
    else if (!f.existed && f.file !== 'props' && fs.existsSync(dest)) {
      const doc = readYaml(dest)
      if (doc && isMap(doc.contents)) {
        for (const t of TWEAKS.filter((x) => x.file === f.file)) doc.deleteIn(t.key.split('.'))
        fs.writeFileSync(dest, doc.toString())
      }
    }
  }
  fs.rmSync(bdir, { recursive: true, force: true })
  return eventStatus(dir, software)
}

/** ¿Hay algún servidor con el modo evento activo? (para no poner la CPU en ahorro) */
export function anyEventActive(serversDir: string): boolean {
  try {
    return fs.readdirSync(serversDir).some((d) => fs.existsSync(path.join(serversDir, d, BACKUP_DIR, META)))
  } catch { return false }
}
