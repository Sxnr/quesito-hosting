// =========================================================
// ADMINISTRAR servidores de Minecraft
// ---------------------------------------------------------
//  · Ajustes del asistente de creación (qué propiedades se aceptan)
//  · Clonar: qué se copia y qué no
//  · Cambiar de versión / software: qué cambios son seguros
//  · Temporadas: guardar el mundo actual y empezar uno nuevo,
//    o volver a una temporada anterior
// =========================================================

import fs from 'fs'
import path from 'path'
import { PlayersError, readProperties, writeProperties } from './players'
import { worldFromDisk } from './world'

// ── Asistente: propiedades permitidas ─────────────────────

export interface WizardSettings {
  gamemode?: string
  difficulty?: string
  maxPlayers?: number
  pvp?: boolean
  onlineMode?: boolean
  whitelist?: boolean
  seed?: string
  levelType?: string
  hardcore?: boolean
  motd?: string
  viewDistance?: number
  spawnProtection?: number
  allowFlight?: boolean
  commandBlocks?: boolean
}

const GAMEMODES = ['survival', 'creative', 'adventure', 'spectator']
const DIFFICULTIES = ['peaceful', 'easy', 'normal', 'hard']
export const LEVEL_TYPES: Record<string, string> = {
  normal: 'minecraft\\:normal',
  flat: 'minecraft\\:flat',
  large_biomes: 'minecraft\\:large_biomes',
  amplified: 'minecraft\\:amplified',
}

const int = (v: unknown, min: number, max: number, what: string) => {
  const n = Number(v)
  if (!Number.isInteger(n) || n < min || n > max) throw new PlayersError(`${what}: entre ${min} y ${max}`)
  return n
}
const oneline = (v: unknown, max: number, what: string) => {
  if (typeof v !== 'string') throw new PlayersError(`${what}: tiene que ser texto`)
  const s = v.replace(/[\r\n\u0000-\u001f]/g, ' ').trim()
  if (s.length > max) throw new PlayersError(`${what}: máximo ${max} letras`)
  return s
}

// Ajustes del asistente → claves de server.properties (validadas)
export function wizardProperties(s: WizardSettings | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  if (!s) return out
  if (s.gamemode !== undefined) {
    if (!GAMEMODES.includes(s.gamemode)) throw new PlayersError('Modo de juego inválido')
    out.gamemode = s.gamemode
  }
  if (s.difficulty !== undefined) {
    if (!DIFFICULTIES.includes(s.difficulty)) throw new PlayersError('Dificultad inválida')
    out.difficulty = s.difficulty
  }
  if (s.maxPlayers !== undefined) out['max-players'] = String(int(s.maxPlayers, 1, 500, 'Jugadores máximos'))
  if (s.viewDistance !== undefined) out['view-distance'] = String(int(s.viewDistance, 3, 32, 'Distancia de visión'))
  if (s.spawnProtection !== undefined) out['spawn-protection'] = String(int(s.spawnProtection, 0, 256, 'Protección del spawn'))
  for (const [key, prop] of [['pvp', 'pvp'], ['onlineMode', 'online-mode'], ['whitelist', 'white-list'], ['hardcore', 'hardcore'], ['allowFlight', 'allow-flight'], ['commandBlocks', 'enable-command-block']] as const) {
    const v = s[key]
    if (v === undefined) continue
    if (typeof v !== 'boolean') throw new PlayersError(`Valor inválido: ${key}`)
    out[prop] = String(v)
  }
  if (s.whitelist === true) out['enforce-whitelist'] = 'true'
  if (s.hardcore === true) out.difficulty = 'hard'
  if (s.seed !== undefined && s.seed !== '') out['level-seed'] = oneline(s.seed, 64, 'Semilla')
  if (s.levelType !== undefined) {
    if (!LEVEL_TYPES[s.levelType]) throw new PlayersError('Tipo de mundo inválido')
    out['level-type'] = LEVEL_TYPES[s.levelType]
  }
  return out
}

// ── Clonar ─────────────────────────────────────────────────

// Nunca se copian (se regeneran solos o son de esta copia)
const CLONE_SKIP = new Set(['logs', 'crash-reports', 'cache', 'bluemap', 'debug', '.console_history', 'session.lock', 'quesito-temporadas'])

export function worldFolders(dir: string): string[] {
  const name = path.basename(readProperties(dir)['level-name'] || 'world')
  return [name, `${name}_nether`, `${name}_the_end`]
}

export function cloneFilter(srcDir: string, withWorld: boolean): (src: string) => boolean {
  const worlds = new Set(worldFolders(srcDir))
  return (src: string) => {
    const rel = path.relative(srcDir, src)
    if (!rel) return true
    const top = rel.split(path.sep)[0]
    if (CLONE_SKIP.has(top) || path.basename(src) === 'session.lock') return false
    if (!withWorld && worlds.has(top)) return false
    return true
  }
}

export async function copyServer(srcDir: string, dstDir: string, withWorld: boolean): Promise<void> {
  if (fs.existsSync(dstDir)) throw new PlayersError('La carpeta de destino ya existe')
  await fs.promises.cp(srcDir, dstDir, { recursive: true, filter: cloneFilter(srcDir, withWorld), errorOnExist: true, force: false })
}

// ── Cambiar versión ────────────────────────────────────────

export const FAMILY: Record<string, 'plugins' | 'mods' | 'vanilla' | 'proxy'> = {
  paper: 'plugins', purpur: 'plugins', spigot: 'plugins', folia: 'plugins',
  fabric: 'mods', forge: 'mods', neoforge: 'mods',
  vanilla: 'vanilla',
  velocity: 'proxy',
}

// -1 si a < b, 0 si iguales, 1 si a > b ("1.21.4" vs "1.20.1"; "26.1" > "1.21.11")
export function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.-]/).map((x) => parseInt(x, 10))
  const pb = b.split(/[.-]/).map((x) => parseInt(x, 10))
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = Number.isFinite(pa[i]) ? pa[i] : 0
    const y = Number.isFinite(pb[i]) ? pb[i] : 0
    if (x !== y) return x < y ? -1 : 1
  }
  return 0
}

export interface VersionCheck {
  ok: boolean
  downgrade: boolean
  warnings: string[]
  error?: string
}

export function checkVersionChange(from: { software: string; version: string }, to: { software: string; version: string }): VersionCheck {
  const warnings: string[] = []
  const fFam = FAMILY[from.software]
  const tFam = FAMILY[to.software]
  if (!tFam) return { ok: false, downgrade: false, warnings, error: 'Software no soportado' }
  if (!/^\d+\.\d+(\.\d+)?$/.test(to.version)) return { ok: false, downgrade: false, warnings, error: 'Versión inválida' }
  if (from.software === to.software && from.version === to.version) return { ok: false, downgrade: false, warnings, error: 'Ya está en esa versión' }

  if ((fFam === 'proxy') !== (tFam === 'proxy')) {
    return { ok: false, downgrade: false, warnings, error: 'Un proxy solo puede cambiar de versión de Velocity (y un servidor no puede volverse proxy).' }
  }
  if (fFam && fFam !== tFam && !(fFam === 'vanilla')) {
    return {
      ok: false, downgrade: false, warnings,
      error: fFam === 'plugins'
        ? 'Un servidor con plugins solo puede pasar a Paper, Purpur, Folia o Spigot (los mods son otra cosa).'
        : 'Un servidor con mods solo puede cambiar entre Fabric, Forge y NeoForge con mucho cuidado: mejor crea uno nuevo.',
    }
  }
  if (to.software === 'folia' && from.software !== 'folia') warnings.push('Folia solo funciona con plugins hechos para Folia: revisa la lista en Administrar → Folia antes de cambiar. Los que no sean compatibles no cargarán.')
  if (fFam === 'mods' && from.software !== to.software) warnings.push('Los mods de un loader no sirven en otro: tendrás que cambiarlos todos.')
  if (fFam === 'vanilla' && tFam === 'plugins') warnings.push('El Nether y el End se mueven a carpetas propias la primera vez (es automático).')
  if (fFam === 'vanilla' && tFam === 'mods') warnings.push('Después tendrás que agregar los mods que quieras.')

  const cmp = compareVersions(to.version, from.version)
  const downgrade = cmp < 0
  if (tFam === 'proxy') {
    if (downgrade) warnings.push('Bajar de versión puede hacer que algunos plugins del proxy dejen de funcionar.')
    return { ok: true, downgrade: false, warnings }
  }
  if (downgrade) warnings.push('Bajar de versión puede ROMPER el mundo (bloques y objetos nuevos desaparecen o el mundo no abre). Solo hazlo con un backup.')
  else if (cmp > 0 && from.version.split('.').slice(0, 2).join('.') !== to.version.split('.').slice(0, 2).join('.')) {
    warnings.push('Es un salto grande: revisa que tus plugins o mods tengan versión para la nueva.')
  }
  return { ok: true, downgrade, warnings }
}

// ── Temporadas ─────────────────────────────────────────────

export const SEASONS_DIR = 'quesito-temporadas'

export interface Season {
  id: string
  name: string
  archivedAt: string
  seed: string | null
  version: string | null
  sizeMb: number
}

const SEASON_ID = /^[a-z0-9][a-z0-9-]{0,80}$/

function dirSizeMb(p: string): number {
  let total = 0
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name)
      if (e.isDirectory()) walk(f)
      else if (e.isFile()) total += fs.statSync(f).size
    }
  }
  try { walk(p) } catch { /* sin acceso */ }
  return Math.round(total / 1048576)
}

const slug = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'temporada'

export function listSeasons(dir: string): Season[] {
  const base = path.join(dir, SEASONS_DIR)
  let names: string[] = []
  try { names = fs.readdirSync(base) } catch { return [] }
  const out: Season[] = []
  for (const id of names) {
    if (!SEASON_ID.test(id)) continue
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(base, id, 'temporada.json'), 'utf8')) as Partial<Season>
      out.push({ id, name: String(meta.name ?? id), archivedAt: String(meta.archivedAt ?? ''), seed: meta.seed ?? null, version: meta.version ?? null, sizeMb: Number(meta.sizeMb ?? 0) })
    } catch { /* carpeta sin datos: se ignora */ }
  }
  return out.sort((a, b) => b.archivedAt.localeCompare(a.archivedAt))
}

// Guarda el mundo actual como temporada y deja todo listo para uno nuevo
export function archiveSeason(dir: string, opts: { name: string; version: string; newSeed?: string }): Season {
  const name = oneline(opts.name, 60, 'Nombre de la temporada') || 'Temporada'
  const worlds = worldFolders(dir).filter((w) => fs.existsSync(path.join(dir, w)))
  if (!worlds.length) throw new PlayersError('Este servidor todavía no tiene mundo para guardar')
  const id = `${new Date().toISOString().slice(0, 10)}-${slug(name)}-${Date.now().toString(36)}`
  const target = path.join(dir, SEASONS_DIR, id)
  fs.mkdirSync(target, { recursive: true })
  const props = readProperties(dir)
  // La semilla de verdad está en level.dat (en server.properties suele ir vacía)
  let seed: string | null = props['level-seed'] || null
  try { seed = worldFromDisk(dir, { version: opts.version, properties: props }).seed ?? seed } catch { /* sin level.dat */ }
  for (const w of worlds) fs.renameSync(path.join(dir, w), path.join(target, w))
  const season: Season = { id, name, archivedAt: new Date().toISOString(), seed, version: opts.version, sizeMb: dirSizeMb(target) }
  fs.writeFileSync(path.join(target, 'temporada.json'), JSON.stringify(season, null, 2))
  writeProperties(dir, { 'level-seed': opts.newSeed ? oneline(opts.newSeed, 64, 'Semilla') : '' })
  return season
}

function seasonPath(dir: string, id: string): string {
  if (!SEASON_ID.test(id)) throw new PlayersError('Temporada inválida')
  const p = path.join(dir, SEASONS_DIR, id)
  if (!fs.existsSync(path.join(p, 'temporada.json'))) throw new PlayersError('Esa temporada no existe', 404)
  return p
}

// Vuelve a una temporada; el mundo actual se guarda antes como temporada
export function restoreSeason(dir: string, id: string, version: string): { saved: Season | null } {
  const src = seasonPath(dir, id)
  const meta = listSeasons(dir).find((s) => s.id === id)
  let saved: Season | null = null
  if (worldFolders(dir).some((w) => fs.existsSync(path.join(dir, w)))) {
    saved = archiveSeason(dir, { name: `Antes de volver a "${meta?.name ?? id}"`, version })
  }
  for (const w of fs.readdirSync(src)) {
    if (w === 'temporada.json') continue
    if (!worldFolders(dir).includes(w)) continue
    fs.renameSync(path.join(src, w), path.join(dir, w))
  }
  writeProperties(dir, { 'level-seed': meta?.seed ?? '' })
  fs.rmSync(src, { recursive: true, force: true })
  return { saved }
}

export function deleteSeason(dir: string, id: string): void {
  fs.rmSync(seasonPath(dir, id), { recursive: true, force: true })
}
