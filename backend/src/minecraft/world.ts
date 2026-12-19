// =========================================================
// MUNDO de Minecraft: hora, clima, dificultad, reglas y borde
// ---------------------------------------------------------
// Con el servidor encendido todo va por comandos (y se lee la
// respuesta). Apagado se muestra lo guardado en level.dat y solo
// la dificultad se puede cambiar (va en server.properties).
//
// Desde la 1.21.11 las reglas cambiaron de nombre (keepInventory
// → keep_inventory, doDaylightCycle → advance_time…) y algunas
// quedaron al revés (disableRaids → raids). La lista de abajo
// guarda los dos nombres y si el valor se invierte.
// =========================================================

import fs from 'fs'
import path from 'path'
import { parseNbt, get, type Nbt } from '../utils/nbt'
import type { MinecraftInstance } from './MinecraftInstance'
import { PlayersError, worldDir } from './players'

export type RuleGroup = 'jugadores' | 'mundo' | 'criaturas' | 'avanzado'

export interface RuleDef {
  key: string                 // nombre nuestro (estable)
  old: string | null          // nombre hasta 1.21.10
  neu: string | null          // nombre desde 1.21.11
  invertOld?: boolean         // el nombre viejo significa lo contrario (disableRaids)
  type: 'bool' | 'int'
  min?: number
  max?: number
  group: RuleGroup
  label: string
  help: string
}

// `true` siempre significa lo que dice `label`
export const RULES: RuleDef[] = [
  { key: 'keepInventory', old: 'keepInventory', neu: 'keep_inventory', type: 'bool', group: 'jugadores', label: 'Conservar el inventario al morir', help: 'Al morir no se cae nada: te quedas con tus cosas y tu experiencia.' },
  { key: 'naturalRegeneration', old: 'naturalRegeneration', neu: 'natural_health_regeneration', type: 'bool', group: 'jugadores', label: 'Recuperar vida con la comida', help: 'Con la barra de comida llena, la vida sube sola. Si lo apagas solo curan pociones y manzanas doradas.' },
  { key: 'immediateRespawn', old: 'doImmediateRespawn', neu: 'immediate_respawn', type: 'bool', group: 'jugadores', label: 'Reaparecer al instante', help: 'Se salta la pantalla de "Has muerto".' },
  { key: 'pvp', old: null, neu: 'pvp', type: 'bool', group: 'jugadores', label: 'Pelear entre jugadores (PvP)', help: 'Si está apagado, los jugadores no se pueden hacer daño entre ellos.' },
  { key: 'fallDamage', old: 'fallDamage', neu: 'fall_damage', type: 'bool', group: 'jugadores', label: 'Daño por caída', help: 'Caer de alto hace daño.' },
  { key: 'fireDamage', old: 'fireDamage', neu: 'fire_damage', type: 'bool', group: 'jugadores', label: 'Daño por fuego y lava', help: 'El fuego y la lava queman.' },
  { key: 'drowningDamage', old: 'drowningDamage', neu: 'drowning_damage', type: 'bool', group: 'jugadores', label: 'Ahogarse bajo el agua', help: 'Quedarse sin aire hace daño.' },
  { key: 'freezeDamage', old: 'freezeDamage', neu: 'freeze_damage', type: 'bool', group: 'jugadores', label: 'Congelarse en nieve polvo', help: 'La nieve polvo hace daño por frío.' },
  { key: 'showDeathMessages', old: 'showDeathMessages', neu: 'show_death_messages', type: 'bool', group: 'jugadores', label: 'Avisar en el chat cuando alguien muere', help: 'Ej.: "Gatito fue asesinado por un zombi".' },
  { key: 'announceAdvancements', old: 'announceAdvancements', neu: 'show_advancement_messages', type: 'bool', group: 'jugadores', label: 'Avisar los logros en el chat', help: 'Ej.: "Gatito ha conseguido el logro ¡Diamantes!".' },
  { key: 'playersSleepingPercentage', old: 'playersSleepingPercentage', neu: 'players_sleeping_percentage', type: 'int', min: 0, max: 100, group: 'jugadores', label: '% de jugadores que deben dormir para pasar la noche', help: '100 = todos. 50 = la mitad. 0 = basta con uno.' },
  { key: 'spawnRadius', old: 'spawnRadius', neu: 'respawn_radius', type: 'int', min: 0, max: 128, group: 'jugadores', label: 'Radio de aparición (bloques)', help: 'Qué tan lejos del punto de aparición puede salir un jugador nuevo o sin cama.' },

  { key: 'daylightCycle', old: 'doDaylightCycle', neu: 'advance_time', type: 'bool', group: 'mundo', label: 'El tiempo avanza (día y noche)', help: 'Apágalo para dejar fija la hora actual, por ejemplo siempre de día.' },
  { key: 'weatherCycle', old: 'doWeatherCycle', neu: 'advance_weather', type: 'bool', group: 'mundo', label: 'El clima cambia solo', help: 'Apágalo para dejar fijo el clima actual.' },
  { key: 'fireTick', old: 'doFireTick', neu: null, type: 'bool', group: 'mundo', label: 'El fuego se propaga', help: 'El fuego quema bloques cercanos (madera, lana…).' },
  { key: 'tileDrops', old: 'doTileDrops', neu: 'block_drops', type: 'bool', group: 'mundo', label: 'Los bloques rotos sueltan objeto', help: 'Al romper un bloque cae su objeto.' },
  { key: 'randomTickSpeed', old: 'randomTickSpeed', neu: 'random_tick_speed', type: 'int', min: 0, max: 1000, group: 'mundo', label: 'Velocidad de crecimiento', help: 'Qué tan rápido crecen cultivos, árboles y hierba. Normal: 3. 0 = nada crece.' },
  { key: 'raids', old: 'disableRaids', neu: 'raids', invertOld: true, group: 'mundo', type: 'bool', label: 'Asaltos a aldeas', help: 'Con el efecto "Mal augurio", los saqueadores atacan la aldea.' },

  { key: 'mobSpawning', old: 'doMobSpawning', neu: 'spawn_mobs', type: 'bool', group: 'criaturas', label: 'Aparecen criaturas', help: 'Animales y monstruos aparecen solos.' },
  { key: 'mobGriefing', old: 'mobGriefing', neu: 'mob_griefing', type: 'bool', group: 'criaturas', label: 'Las criaturas rompen bloques', help: 'Creepers que rompen el terreno, endermans que roban bloques… Apágalo para proteger las construcciones.' },
  { key: 'insomnia', old: 'doInsomnia', neu: 'spawn_phantoms', type: 'bool', group: 'criaturas', label: 'Phantoms si no duermes', help: 'Tras varias noches sin dormir aparecen phantoms.' },
  { key: 'patrols', old: 'doPatrolSpawning', neu: 'spawn_patrols', type: 'bool', group: 'criaturas', label: 'Patrullas de saqueadores', help: 'Grupos de saqueadores que rondan el mundo.' },
  { key: 'traders', old: 'doTraderSpawning', neu: 'spawn_wandering_traders', type: 'bool', group: 'criaturas', label: 'Comerciante errante', help: 'El vendedor ambulante con sus llamas.' },
  { key: 'mobLoot', old: 'doMobLoot', neu: 'mob_drops', type: 'bool', group: 'criaturas', label: 'Las criaturas sueltan botín', help: 'Al matar una criatura cae su botín y experiencia.' },

  { key: 'commandBlockOutput', old: 'commandBlockOutput', neu: 'command_block_output', type: 'bool', group: 'avanzado', label: 'Bloques de comandos avisan en el chat', help: 'Útil para depurar; molesto si hay muchos.' },
  { key: 'sendCommandFeedback', old: 'sendCommandFeedback', neu: 'send_command_feedback', type: 'bool', group: 'avanzado', label: 'Respuesta de los comandos en el chat', help: 'Muestra "Hecho" y similares al usar comandos.' },
  { key: 'logAdminCommands', old: 'logAdminCommands', neu: 'log_admin_commands', type: 'bool', group: 'avanzado', label: 'Avisar a los OP de los comandos de otros', help: 'Los administradores ven en gris los comandos que usan los demás.' },
  { key: 'maxEntityCramming', old: 'maxEntityCramming', neu: 'max_entity_cramming', type: 'int', min: 0, max: 1000, group: 'avanzado', label: 'Máximo de criaturas apretadas', help: 'Si hay más que esto en un mismo bloque empiezan a hacerse daño. 0 = sin límite.' },
]

export const DIFFICULTIES = ['peaceful', 'easy', 'normal', 'hard'] as const
export type Difficulty = typeof DIFFICULTIES[number]
export const WEATHERS = ['clear', 'rain', 'thunder'] as const
export type Weather = typeof WEATHERS[number]
export const TIMES: Record<string, number> = { day: 1000, noon: 6000, sunset: 12000, night: 13000, midnight: 18000, sunrise: 23000 }

// 1.21.11 en adelante (y los 26.x con versión por año)
export function snakeRules(version: string): boolean {
  const m = version.match(/^(\d+)\.(\d+)(?:\.(\d+))?/)
  if (!m) return false
  const [a, b, c] = [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)]
  if (a !== 1) return a >= 25
  return b > 21 || (b === 21 && c >= 11)
}

function ruleName(def: RuleDef, snake: boolean): string | null {
  return snake ? def.neu : def.old
}

function toBool(v: unknown): boolean | null {
  if (typeof v === 'number') return v !== 0
  if (typeof v === 'string') return v === 'true' ? true : v === 'false' ? false : null
  return null
}

export interface RuleValue extends RuleDef { value: boolean | number | null; supported: boolean }

export interface WorldInfo {
  online: boolean
  levelName: string
  seed: string | null
  hardcore: boolean
  difficulty: Difficulty | null
  difficultyLocked: boolean
  daytime: number | null
  day: number | null
  weather: Weather | null
  border: { size: number; centerX: number; centerZ: number } | null
  spawn: { x: number; y: number; z: number } | null
  snake: boolean
  rules: RuleValue[]
  sizeMb: number | null
}

function readLevel(dir: string): Nbt | undefined {
  try { return parseNbt(fs.readFileSync(path.join(worldDir(dir), 'level.dat'))) } catch { return undefined }
}

function num(n: Nbt | undefined): number | null {
  return typeof n === 'number' && Number.isFinite(n) ? n : null
}

function dirSize(p: string, budget = { files: 200_000 }): number {
  let total = 0
  let entries: fs.Dirent[] = []
  try { entries = fs.readdirSync(p, { withFileTypes: true }) } catch { return 0 }
  for (const e of entries) {
    if (--budget.files < 0) break
    const full = path.join(p, e.name)
    if (e.isDirectory()) total += dirSize(full, budget)
    else if (e.isFile()) { try { total += fs.statSync(full).size } catch { /* se borró */ } }
  }
  return total
}

// Reglas guardadas en level.dat (antes: Data.GameRules con texto;
// después: Data.game_rules con números)
function savedRules(data: Nbt | undefined, snake: boolean): Map<string, unknown> {
  const out = new Map<string, unknown>()
  const box = (get(data, 'GameRules') ?? get(data, 'game_rules')) as Record<string, Nbt> | undefined
  if (!box || typeof box !== 'object') return out
  for (const [k, v] of Object.entries(box)) out.set(k.replace(/^minecraft:/, ''), v)
  void snake
  return out
}

function ruleValue(def: RuleDef, raw: unknown, snake: boolean): boolean | number | null {
  if (raw === undefined || raw === null) return null
  if (def.type === 'int') {
    const n = typeof raw === 'number' ? raw : Number(raw)
    return Number.isFinite(n) ? n : null
  }
  const b = toBool(raw)
  if (b === null) return null
  // el valor guardado es del nombre de esa versión: se pasa a "nuestro" sentido
  return def.invertOld && !snake ? !b : b
}

// Lo que hay en disco
export function worldFromDisk(dir: string, opts: { version: string; properties: Record<string, string> }): WorldInfo {
  const snake = snakeRules(opts.version)
  const root = readLevel(dir)
  const data = get(root, 'Data')
  const props = opts.properties

  const diffNum = num(get(data, 'Difficulty'))
  const diffProp = (props.difficulty ?? '').toLowerCase()
  const difficulty: Difficulty | null =
    diffNum !== null ? DIFFICULTIES[diffNum] ?? null
    : (DIFFICULTIES as readonly string[]).includes(diffProp) ? diffProp as Difficulty
    : ['0', '1', '2', '3'].includes(diffProp) ? DIFFICULTIES[Number(diffProp)] : null

  const raining = num(get(data, 'raining'))
  const thundering = num(get(data, 'thundering'))
  const weather: Weather | null = raining === null ? null : thundering ? 'thunder' : raining ? 'rain' : 'clear'

  const dayTime = num(get(data, 'DayTime'))
  const borderSize = num(get(data, 'BorderSize')) ?? num(get(data, 'world_border', 'size'))
  const sx = num(get(data, 'SpawnX')) ?? num(get(data, 'spawn', 'pos', 0))
  const sy = num(get(data, 'SpawnY')) ?? num(get(data, 'spawn', 'pos', 1))
  const sz = num(get(data, 'SpawnZ')) ?? num(get(data, 'spawn', 'pos', 2))
  const seedN = get(data, 'WorldGenSettings', 'seed') ?? get(data, 'RandomSeed')

  const saved = savedRules(data, snake)
  const rules: RuleValue[] = RULES.map((def) => {
    const name = ruleName(def, snake)
    return { ...def, supported: !!name, value: name ? ruleValue(def, saved.get(name), snake) : null }
  })

  return {
    online: false,
    levelName: path.basename(worldDir(dir)),
    seed: typeof seedN === 'number' || typeof seedN === 'string' ? String(seedN) : (props['level-seed'] || null),
    hardcore: num(get(data, 'hardcore')) === 1 || props.hardcore === 'true',
    difficulty,
    difficultyLocked: num(get(data, 'DifficultyLocked')) === 1,
    daytime: dayTime === null ? null : ((dayTime % 24000) + 24000) % 24000,
    day: dayTime === null ? null : Math.floor(dayTime / 24000) + 1,
    weather,
    border: borderSize === null ? null : {
      size: borderSize,
      centerX: num(get(data, 'BorderCenterX')) ?? num(get(data, 'world_border', 'center_x')) ?? 0,
      centerZ: num(get(data, 'BorderCenterZ')) ?? num(get(data, 'world_border', 'center_z')) ?? 0,
    },
    spawn: sx !== null && sy !== null && sz !== null ? { x: sx, y: sy, z: sz } : null,
    snake,
    rules,
    sizeMb: Math.round(dirSize(worldDir(dir)) / 1048576),
  }
}

// ── Lectura en vivo ────────────────────────────────────────

const RULE_LINE = /Game ?rule (?:minecraft:)?(\S+?) is currently set to:? (\S+)/i
const LIVE_LINE = /Game ?rule .* is currently set to|^The time is \d+|world border is currently|^The difficulty is/i
const ERR_LINE = /Unknown game ?rule|Incorrect argument for command|<--\[HERE\]|Unknown or incomplete command/i

// Último clima pedido desde el panel (Minecraft no tiene comando para leerlo)
const lastWeather = new Map<number, Weather>()

export async function worldLive(inst: MinecraftInstance, base: WorldInfo): Promise<WorldInfo> {
  const snake = base.snake
  const names = base.rules.filter((r) => r.supported).map((r) => ruleName(r, snake) as string)
  const cmds = ['time query daytime', 'time query day', 'difficulty', 'worldborder get', ...names.map((n) => `gamerule ${n}`)]
  const lines = await inst.capture(cmds, (t) => LIVE_LINE.test(t) || ERR_LINE.test(t), { timeoutMs: 4000, settleMs: 500 })

  const out: WorldInfo = { ...base, online: true, rules: base.rules.map((r) => ({ ...r })) }
  const times = lines.map((l) => l.match(/^The time is (\d+)/)).filter(Boolean) as RegExpMatchArray[]
  if (times[0]) out.daytime = Number(times[0][1]) % 24000
  if (times[1]) out.day = Number(times[1][1]) + 1
  for (const l of lines) {
    const d = l.match(/^The difficulty is (\w+)/i)
    if (d) {
      const name = d[1].toLowerCase()
      if ((DIFFICULTIES as readonly string[]).includes(name)) out.difficulty = name as Difficulty
    }
    const b = l.match(/world border is currently ([\d.]+)/i)
    if (b) out.border = { ...(out.border ?? { centerX: 0, centerZ: 0 }), size: Number(b[1]) }
    const r = l.match(RULE_LINE)
    if (r) {
      const rule = out.rules.find((x) => ruleName(x, snake) === r[1])
      if (rule) rule.value = ruleValue(rule, r[2], snake)
    }
  }
  const w = lastWeather.get(inst.id)
  if (w) out.weather = w
  return out
}

// ── Cambios ────────────────────────────────────────────────

export interface WorldChange {
  rule?: { key: string; value: boolean | number }
  time?: string | number
  weather?: Weather
  weatherMinutes?: number
  difficulty?: Difficulty
  border?: { size?: number; seconds?: number; centerX?: number; centerZ?: number }
  spawnHere?: { x: number; y: number; z: number }
}

const intIn = (v: unknown, min: number, max: number, what: string): number => {
  const n = Number(v)
  if (!Number.isInteger(n) || n < min || n > max) throw new PlayersError(`${what}: tiene que ser un número entre ${min} y ${max}`)
  return n
}

// Comandos para un cambio (validado). El servidor tiene que estar encendido.
export function commandsForChange(change: WorldChange, version: string): { commands: string[]; message: string; confirm: RegExp } {
  const snake = snakeRules(version)
  if (change.rule) {
    const def = RULES.find((r) => r.key === change.rule!.key)
    if (!def) throw new PlayersError('Regla desconocida')
    const name = ruleName(def, snake)
    if (!name) throw new PlayersError('Esta regla no existe en esta versión de Minecraft')
    let value: string
    if (def.type === 'bool') {
      if (typeof change.rule.value !== 'boolean') throw new PlayersError('Valor inválido')
      value = String(def.invertOld && !snake ? !change.rule.value : change.rule.value)
    } else {
      value = String(intIn(change.rule.value, def.min ?? 0, def.max ?? 1_000_000, def.label))
    }
    return { commands: [`gamerule ${name} ${value}`], message: `${def.label}: ${def.type === 'bool' ? (change.rule.value ? 'sí' : 'no') : value}`, confirm: /Game ?rule .* (is now set to|now set)|set to/i }
  }
  if (change.time !== undefined) {
    const t = typeof change.time === 'string' && change.time in TIMES ? TIMES[change.time] : intIn(change.time, 0, 23999, 'Hora')
    return { commands: [`time set ${t}`], message: 'Hora cambiada', confirm: /Set the time to/i }
  }
  if (change.weather) {
    if (!(WEATHERS as readonly string[]).includes(change.weather)) throw new PlayersError('Clima inválido')
    const min = change.weatherMinutes === undefined ? null : intIn(change.weatherMinutes, 1, 1440, 'Duración')
    // desde 1.20.5 la duración acepta unidades ("10m"); en las anteriores son segundos
    return { commands: [`weather ${change.weather}${min ? ` ${min * 60}` : ''}`], message: 'Clima cambiado', confirm: /Set the weather|Changing to/i }
  }
  if (change.difficulty) {
    if (!(DIFFICULTIES as readonly string[]).includes(change.difficulty)) throw new PlayersError('Dificultad inválida')
    return { commands: [`difficulty ${change.difficulty}`], message: 'Dificultad cambiada', confirm: /difficulty (has been set|did not change)|The difficulty/i }
  }
  if (change.border) {
    const cmds: string[] = []
    const b = change.border
    if (b.centerX !== undefined || b.centerZ !== undefined) {
      cmds.push(`worldborder center ${intIn(b.centerX ?? 0, -29_999_984, 29_999_984, 'Centro X')} ${intIn(b.centerZ ?? 0, -29_999_984, 29_999_984, 'Centro Z')}`)
    }
    if (b.size !== undefined) {
      const size = intIn(b.size, 1, 59_999_968, 'Tamaño')
      const secs = b.seconds ? intIn(b.seconds, 0, 86_400, 'Segundos') : 0
      cmds.push(`worldborder set ${size}${secs ? ` ${secs}` : ''}`)
    }
    if (!cmds.length) throw new PlayersError('Nada que cambiar')
    return { commands: cmds, message: 'Borde del mundo actualizado', confirm: /world ?border|Set the center|Nothing changed/i }
  }
  if (change.spawnHere) {
    const { x, y, z } = change.spawnHere
    return {
      commands: [`setworldspawn ${intIn(x, -29_999_984, 29_999_984, 'X')} ${intIn(y, -64, 320, 'Y')} ${intIn(z, -29_999_984, 29_999_984, 'Z')}`],
      message: 'Punto de aparición cambiado',
      confirm: /Set the world spawn/i,
    }
  }
  throw new PlayersError('Nada que cambiar')
}

export async function applyChange(inst: MinecraftInstance, change: WorldChange, version: string): Promise<{ message: string; reply: string[] }> {
  const { commands, message, confirm } = commandsForChange(change, version)
  const reply = await inst.capture(commands, (t) => confirm.test(t) || ERR_LINE.test(t), { timeoutMs: 3000, settleMs: 300 })
  const err = reply.find((l) => ERR_LINE.test(l))
  if (err) throw new PlayersError(`El servidor no aceptó el cambio: ${err}`)
  if (change.weather) lastWeather.set(inst.id, change.weather)
  return { message, reply }
}

export function forgetWeather(id: number): void { lastWeather.delete(id) }

// "gamerule doDaylightCycle false" escrito con cualquiera de los dos nombres
// → el nombre que entiende esta versión (invirtiendo disableRaids ↔ raids).
// Si la regla no existe en esta versión devuelve null; otros comandos pasan igual.
export function translateGamerule(cmd: string, version: string): string | null {
  const m = cmd.trim().match(/^\/?gamerule\s+(\S+)(?:\s+(\S+))?\s*$/i)
  if (!m) return cmd
  const def = RULES.find((r) => r.old === m[1] || r.neu === m[1] || r.key === m[1])
  if (!def) return cmd
  const snake = snakeRules(version)
  const name = ruleName(def, snake)
  if (!name) return null
  let value = m[2]
  const given = m[1] === def.old && def.old !== def.neu ? 'old' : m[1] === def.neu ? 'new' : 'key'
  if (def.invertOld && value !== undefined && (value === 'true' || value === 'false')) {
    // El valor viene en el sentido del nombre usado (key/new = "raids" positivo)
    const positive = given === 'old' ? value === 'false' : value === 'true'
    value = String(snake ? positive : !positive)
  }
  return value === undefined ? `gamerule ${name}` : `gamerule ${name} ${value}`
}
