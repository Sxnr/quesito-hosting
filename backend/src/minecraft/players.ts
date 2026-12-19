// =========================================================
// JUGADORES de Minecraft
// ---------------------------------------------------------
// Junta en una sola lista lo que el servidor guarda por separado:
// usercache.json, whitelist.json, ops.json, banned-*.json, las
// estadísticas (world/stats/<uuid>.json) y los datos del jugador
// (world/playerdata/<uuid>.dat). Con el servidor encendido las
// acciones van como comandos; apagado, las listas se editan en
// los JSON (el servidor las lee al arrancar).
// =========================================================

import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { parseNbt, get, type Nbt } from '../utils/nbt'
import type { MinecraftInstance } from './MinecraftInstance'

export class PlayersError extends Error {
  constructor(message: string, readonly status = 400) { super(message) }
}

// Java: 3–16 letras, números y _. Bedrock (Floodgate) suma un prefijo (".", "*").
export const NAME_RE = /^[.*]?[A-Za-z0-9_]{1,16}$/
const UUID_RE = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i
const ID_RE = /^([a-z0-9_.-]+:)?[a-z0-9_./-]{1,80}$/

export function assertName(name: unknown): string {
  if (typeof name !== 'string' || !NAME_RE.test(name)) throw new PlayersError('Nombre de jugador inválido')
  return name
}

const dashed = (u: string) => {
  const h = u.replace(/-/g, '').toLowerCase()
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

// UUID que usa un servidor en modo "offline" (sin cuenta premium)
export function offlineUuid(name: string): string {
  const md5 = crypto.createHash('md5').update(`OfflinePlayer:${name}`).digest()
  md5[6] = (md5[6] & 0x0f) | 0x30
  md5[8] = (md5[8] & 0x3f) | 0x80
  return dashed(md5.toString('hex'))
}

// ── Archivos del servidor ─────────────────────────────────
function readJson<T>(dir: string, file: string, fallback: T): T {
  try { return JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')) as T } catch { return fallback }
}
function writeJson(dir: string, file: string, data: unknown) {
  const p = path.join(dir, file)
  fs.writeFileSync(`${p}.tmp`, JSON.stringify(data, null, 2))
  fs.renameSync(`${p}.tmp`, p)
}

export function readProperties(dir: string): Record<string, string> {
  const out: Record<string, string> = {}
  let text = ''
  try { text = fs.readFileSync(path.join(dir, 'server.properties'), 'utf8') } catch { return out }
  for (const line of text.split('\n')) {
    if (!line || line.startsWith('#')) continue
    const i = line.indexOf('=')
    if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1).trim()
  }
  return out
}

export function worldDir(dir: string): string {
  const name = readProperties(dir)['level-name'] || 'world'
  const safe = path.basename(name)
  return path.join(dir, safe)
}

interface CacheEntry { name: string; uuid: string; expiresOn?: string }
interface ListEntry { uuid: string; name: string }
interface OpEntry extends ListEntry { level: number; bypassesPlayerLimit?: boolean }
interface BanEntry extends ListEntry { created?: string; source?: string; expires?: string; reason?: string }
interface IpBan { ip: string; created?: string; source?: string; expires?: string; reason?: string }

export interface PlayerRow {
  name: string
  uuid: string | null
  online: boolean
  since: number | null          // conectado desde (ms)
  ip: string | null             // solo para admin
  op: number | null             // nivel de OP (1–4)
  whitelisted: boolean
  banned: { reason: string | null; source: string | null; created: string | null; expires: string | null } | null
  lastSeen: string | null       // ISO
  group: string | null          // grupo de LuckPerms
  bedrock: boolean
}

export interface PlayersSnapshot {
  players: PlayerRow[]
  whitelistEnabled: boolean
  enforceWhitelist: boolean
  onlineMode: boolean
  maxPlayers: number
  ipBans: IpBan[]
  luckperms: boolean
  spark: boolean
  graves: boolean
}

const statFile = (world: string, uuid: string) => path.join(world, 'stats', `${uuid}.json`)
const dataFile = (world: string, uuid: string) => path.join(world, 'playerdata', `${uuid}.dat`)

const mtime = (p: string) => { try { return fs.statSync(p).mtime.toISOString() } catch { return null } }

export function hasPlugin(dir: string, re: RegExp): boolean {
  for (const sub of ['plugins', 'mods']) {
    try { if (fs.readdirSync(path.join(dir, sub)).some((f) => re.test(f) && f.endsWith('.jar'))) return true } catch { /* no existe */ }
  }
  return false
}

// Paper y Purpur traen spark incluido desde la 1.21
export function sparkAvailable(dir: string, software: string, version: string): boolean {
  if (hasPlugin(dir, /^spark/i)) return true
  if (!/^(paper|purpur)$/i.test(software)) return false
  const m = version.match(/^1\.(\d+)/)
  return !m || Number(m[1]) >= 21
}

export function snapshot(dir: string, inst: MinecraftInstance | null, opts: { software: string; version: string; groups?: Map<string, string> }): PlayersSnapshot {
  const props = readProperties(dir)
  const world = worldDir(dir)
  const cache = readJson<CacheEntry[]>(dir, 'usercache.json', [])
  const wl = readJson<ListEntry[]>(dir, 'whitelist.json', [])
  const ops = readJson<OpEntry[]>(dir, 'ops.json', [])
  const bans = readJson<BanEntry[]>(dir, 'banned-players.json', [])
  const ipBans = readJson<IpBan[]>(dir, 'banned-ips.json', [])
  const sessions = inst?.sessions ?? new Map()
  const online = new Set(inst?.players ?? [])

  const byKey = new Map<string, PlayerRow>()
  const keyOf = (name: string) => name.toLowerCase()
  const row = (name: string, uuid: string | null): PlayerRow => {
    const k = keyOf(name)
    let r = byKey.get(k)
    if (!r) {
      r = { name, uuid: null, online: false, since: null, ip: null, op: null, whitelisted: false, banned: null, lastSeen: null, group: null, bedrock: /^[.*]/.test(name) }
      byKey.set(k, r)
    }
    if (uuid && !r.uuid) r.uuid = dashed(uuid)
    return r
  }

  for (const c of cache) if (c?.name) row(c.name, c.uuid ?? null)
  for (const w of wl) if (w?.name) row(w.name, w.uuid).whitelisted = true
  for (const o of ops) if (o?.name) row(o.name, o.uuid).op = Number(o.level) || 4
  for (const b of bans) {
    if (!b?.name) continue
    row(b.name, b.uuid).banned = { reason: b.reason ?? null, source: b.source ?? null, created: b.created ?? null, expires: b.expires && b.expires !== 'forever' ? b.expires : null }
  }
  for (const name of online) {
    const s = sessions.get(name)
    const r = row(name, s?.uuid ?? null)
    r.online = true
    r.since = s?.since ?? null
    r.ip = s?.ip ?? null
  }
  for (const r of byKey.values()) {
    if (r.uuid) r.lastSeen = r.online ? new Date().toISOString() : (mtime(dataFile(world, r.uuid)) ?? mtime(statFile(world, r.uuid)))
    r.group = opts.groups?.get(keyOf(r.name)) ?? null
  }

  const players = [...byKey.values()].sort((a, b) =>
    Number(b.online) - Number(a.online) || (b.lastSeen ?? '').localeCompare(a.lastSeen ?? '') || a.name.localeCompare(b.name))

  return {
    players,
    whitelistEnabled: props['white-list'] === 'true',
    enforceWhitelist: props['enforce-whitelist'] === 'true',
    onlineMode: props['online-mode'] !== 'false',
    maxPlayers: Number(props['max-players']) || 20,
    ipBans,
    luckperms: hasPlugin(dir, /^LuckPerms/i),
    spark: sparkAvailable(dir, opts.software, opts.version),
    graves: false,
  }
}

// ── Detalle de un jugador ──────────────────────────────────
const GAMEMODES = ['survival', 'creative', 'adventure', 'spectator'] as const

export interface PlayerDetail {
  uuid: string
  stats: {
    playTimeTicks: number; deaths: number; mobKills: number; playerKills: number; jumps: number
    distanceCm: number; blocksMined: number; itemsCrafted: number; damageDealt: number; damageTaken: number
    timeSinceDeathTicks: number | null; sleptTimes: number; fishCaught: number; tradedWithVillager: number
  } | null
  data: {
    savedAt: string | null
    dimension: string | null
    pos: [number, number, number] | null
    gamemode: string | null
    health: number | null
    food: number | null
    xpLevel: number | null
    inventoryCount: number | null
  } | null
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

export function playerDetail(dir: string, uuid: string): PlayerDetail {
  if (!UUID_RE.test(uuid)) throw new PlayersError('UUID inválido')
  const id = dashed(uuid)
  const world = worldDir(dir)
  let stats: PlayerDetail['stats'] = null
  try {
    const raw = JSON.parse(fs.readFileSync(statFile(world, id), 'utf8')) as { stats?: Record<string, Record<string, number>> }
    const s = raw.stats ?? {}
    const custom = s['minecraft:custom'] ?? {}
    const sum = (o: Record<string, number> | undefined) => Object.values(o ?? {}).reduce((a, b) => a + num(b), 0)
    const c = (k: string) => num(custom[`minecraft:${k}`])
    const distance = Object.entries(custom).filter(([k]) => k.endsWith('_one_cm')).reduce((a, [, v]) => a + num(v), 0)
    stats = {
      playTimeTicks: c('play_time') || c('play_one_minute'),
      deaths: c('deaths'), mobKills: c('mob_kills'), playerKills: c('player_kills'), jumps: c('jump'),
      distanceCm: distance, blocksMined: sum(s['minecraft:mined']), itemsCrafted: sum(s['minecraft:crafted']),
      damageDealt: c('damage_dealt') / 10, damageTaken: c('damage_taken') / 10,
      timeSinceDeathTicks: custom['minecraft:time_since_death'] ?? null,
      sleptTimes: c('sleep_in_bed'), fishCaught: c('fish_caught'), tradedWithVillager: c('traded_with_villager'),
    }
  } catch { /* nunca jugó o no se guardó */ }

  let data: PlayerDetail['data'] = null
  const df = dataFile(world, id)
  try {
    const nbt = parseNbt(fs.readFileSync(df)) as Nbt
    const pos = get(nbt, 'Pos') as number[] | undefined
    const gm = get(nbt, 'playerGameType')
    const inv = get(nbt, 'Inventory') as unknown[] | undefined
    const dim = get(nbt, 'Dimension')
    data = {
      savedAt: mtime(df),
      dimension: typeof dim === 'string' ? dim : typeof dim === 'number' ? ['minecraft:the_nether', 'minecraft:overworld', 'minecraft:the_end'][dim + 1] ?? null : null,
      pos: Array.isArray(pos) && pos.length === 3 ? [Math.round(pos[0]), Math.round(pos[1]), Math.round(pos[2])] : null,
      gamemode: typeof gm === 'number' ? GAMEMODES[gm] ?? null : null,
      health: typeof get(nbt, 'Health') === 'number' ? Math.round((get(nbt, 'Health') as number) * 10) / 10 : null,
      food: typeof get(nbt, 'foodLevel') === 'number' ? get(nbt, 'foodLevel') as number : null,
      xpLevel: typeof get(nbt, 'XpLevel') === 'number' ? get(nbt, 'XpLevel') as number : null,
      inventoryCount: Array.isArray(inv) ? inv.length : null,
    }
  } catch { /* sin datos guardados */ }

  return { uuid: id, stats, data }
}

// Punto de aparición del mundo (level.dat): para "llevar al spawn"
export function worldSpawn(dir: string): { x: number; y: number; z: number } | null {
  try {
    const nbt = parseNbt(fs.readFileSync(path.join(worldDir(dir), 'level.dat')))
    const x = get(nbt, 'Data', 'SpawnX'), y = get(nbt, 'Data', 'SpawnY'), z = get(nbt, 'Data', 'SpawnZ')
    if (typeof x === 'number' && typeof y === 'number' && typeof z === 'number') return { x, y, z }
    const p = get(nbt, 'Data', 'spawn', 'pos') as number[] | undefined   // 1.21.5+
    if (Array.isArray(p) && p.length === 3) return { x: p[0], y: p[1], z: p[2] }
  } catch { /* sin mundo */ }
  return null
}

// ── Acciones ──────────────────────────────────────────────
const text = (v: unknown, max = 200) => String(v ?? '').replace(/[\r\n\u0000-\u001f]/g, ' ').trim().slice(0, max)
const int = (v: unknown, min: number, max: number, def: number) => {
  const n = Math.trunc(Number(v))
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def
}
const coord = (v: unknown) => {
  const n = Number(v)
  if (!Number.isFinite(n) || Math.abs(n) > 30_000_000) throw new PlayersError('Coordenada inválida')
  return Math.round(n * 100) / 100
}
const mcId = (v: unknown, what: string) => {
  const s = String(v ?? '').trim().toLowerCase()
  if (!ID_RE.test(s)) throw new PlayersError(`${what} inválido`)
  return s.includes(':') ? s : `minecraft:${s}`
}
const DIMENSIONS = new Set(['minecraft:overworld', 'minecraft:the_nether', 'minecraft:the_end'])

export type ActionBody = Record<string, unknown> & { action: string }

// Acciones que exigen el servidor encendido → comandos. Devuelve la lista de comandos.
export function commandsFor(name: string, body: ActionBody, dir: string): { commands: string[]; message: string } {
  const p = name
  switch (body.action) {
    case 'gamemode': {
      const mode = String(body.mode)
      if (!(GAMEMODES as readonly string[]).includes(mode)) throw new PlayersError('Modo de juego inválido')
      return { commands: [`gamemode ${mode} ${p}`], message: `${p} ahora está en modo ${mode}` }
    }
    case 'kick': {
      const r = text(body.reason)
      return { commands: [`kick ${p}${r ? ` ${r}` : ''}`], message: `${p} fue expulsado` }
    }
    case 'heal':
      return { commands: [`effect give ${p} minecraft:instant_health 1 28 true`, `effect give ${p} minecraft:regeneration 5 4 true`], message: `${p} fue curado` }
    case 'feed':
      return { commands: [`effect give ${p} minecraft:saturation 1 28 true`], message: `${p} ya no tiene hambre` }
    case 'xp': {
      const amount = int(body.amount, -100000, 100000, 0)
      const unit = body.unit === 'points' ? 'points' : 'levels'
      return { commands: [`xp add ${p} ${amount} ${unit}`], message: `Experiencia de ${p}: ${amount > 0 ? '+' : ''}${amount} ${unit === 'levels' ? 'niveles' : 'puntos'}` }
    }
    case 'effect': {
      const effect = mcId(body.effect, 'Efecto')
      const seconds = int(body.seconds, 1, 1_000_000, 30)
      const amp = int(body.amplifier, 0, 255, 0)
      return { commands: [`effect give ${p} ${effect} ${seconds} ${amp}${body.hideParticles ? ' true' : ''}`], message: `Efecto aplicado a ${p}` }
    }
    case 'effect-clear':
      return { commands: [`effect clear ${p}`], message: `Se quitaron los efectos de ${p}` }
    case 'give': {
      const item = mcId(body.item, 'Ítem')
      const count = int(body.count, 1, 6400, 1)
      return { commands: [`give ${p} ${item} ${count}`], message: `Se le dio ${count} × ${item.replace('minecraft:', '')} a ${p}` }
    }
    case 'clear':
      return { commands: [`clear ${p}`], message: `Se vació el inventario de ${p}` }
    case 'kill':
      return { commands: [`kill ${p}`], message: `${p} murió` }
    case 'tp-player': {
      const target = assertName(body.target)
      return { commands: [`tp ${p} ${target}`], message: `${p} fue llevado a ${target}` }
    }
    case 'tp-here': {
      const target = assertName(body.target)
      return { commands: [`tp ${target} ${p}`], message: `${target} fue llevado a ${p}` }
    }
    case 'tp-coords': {
      const dim = String(body.dimension || 'minecraft:overworld')
      if (!DIMENSIONS.has(dim)) throw new PlayersError('Dimensión inválida')
      return { commands: [`execute in ${dim} run tp ${p} ${coord(body.x)} ${coord(body.y)} ${coord(body.z)}`], message: `${p} fue teletransportado` }
    }
    case 'tp-spawn': {
      const s = worldSpawn(dir)
      if (!s) throw new PlayersError('No se pudo leer el punto de aparición del mundo')
      return { commands: [`execute in minecraft:overworld run tp ${p} ${s.x + 0.5} ${s.y} ${s.z + 0.5}`], message: `${p} fue llevado al spawn` }
    }
    case 'msg': {
      const t = text(body.text, 256)
      if (!t) throw new PlayersError('Escribe un mensaje')
      return { commands: [`tell ${p} ${t}`], message: `Mensaje enviado a ${p}` }
    }
    case 'title': {
      const t = text(body.text, 60)
      if (!t) throw new PlayersError('Escribe un título')
      return { commands: [`title ${p} title ${JSON.stringify({ text: t, color: 'gold' })}`], message: `Título mostrado a ${p}` }
    }
    case 'group': {
      const g = String(body.group ?? '')
      if (!/^[a-z0-9_-]{1,36}$/i.test(g)) throw new PlayersError('Grupo inválido')
      return { commands: [`lp user ${p} parent set ${g}`], message: `${p} ahora es del grupo ${g}` }
    }
    default:
      throw new PlayersError('Acción desconocida')
  }
}

// ── Listas (whitelist, OP, baneos) ─────────────────────────
// Encendido: comando. Apagado: se edita el JSON.
export type ListAction = 'whitelist-add' | 'whitelist-remove' | 'op' | 'deop' | 'ban' | 'pardon' | 'ban-ip' | 'pardon-ip'

export async function resolveUuid(dir: string, name: string, onlineMode: boolean): Promise<string> {
  const cache = readJson<CacheEntry[]>(dir, 'usercache.json', [])
  const hit = cache.find((c) => c.name?.toLowerCase() === name.toLowerCase())
  if (hit?.uuid) return dashed(hit.uuid)
  if (!onlineMode || /^[.*]/.test(name)) return offlineUuid(name)
  const res = await fetch(`https://api.minecraftservices.com/minecraft/profile/lookup/name/${encodeURIComponent(name)}`, { signal: AbortSignal.timeout(8000) })
  if (res.status === 404 || res.status === 204) throw new PlayersError(`No existe una cuenta de Minecraft llamada ${name}`, 404)
  if (!res.ok) throw new PlayersError('No se pudo consultar la cuenta en Mojang', 502)
  const j = await res.json() as { id?: string; name?: string }
  if (!j.id) throw new PlayersError(`No existe una cuenta de Minecraft llamada ${name}`, 404)
  return dashed(j.id)
}

export function listCommand(action: ListAction, name: string, reason?: string): string {
  const r = text(reason)
  switch (action) {
    case 'whitelist-add': return `whitelist add ${name}`
    case 'whitelist-remove': return `whitelist remove ${name}`
    case 'op': return `op ${name}`
    case 'deop': return `deop ${name}`
    case 'ban': return `ban ${name}${r ? ` ${r}` : ''}`
    case 'pardon': return `pardon ${name}`
    case 'ban-ip': return `ban-ip ${name}${r ? ` ${r}` : ''}`
    case 'pardon-ip': return `pardon-ip ${name}`
  }
}

const IP_RE = /^(\d{1,3}\.){3}\d{1,3}$|^[0-9a-f:]{2,39}$/i

export async function editListOffline(dir: string, action: ListAction, nameOrIp: string, opts: { reason?: string; level?: number; by: string }): Promise<void> {
  const props = readProperties(dir)
  const onlineMode = props['online-mode'] !== 'false'
  const now = new Date().toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' +0000')
  if (action === 'pardon-ip' || action === 'ban-ip') {
    if (!IP_RE.test(nameOrIp)) throw new PlayersError(action === 'ban-ip' ? 'Con el servidor apagado, escribe la IP a banear' : 'IP inválida')
    const list = readJson<IpBan[]>(dir, 'banned-ips.json', []).filter((b) => b.ip !== nameOrIp)
    if (action === 'ban-ip') list.push({ ip: nameOrIp, created: now, source: opts.by, expires: 'forever', reason: text(opts.reason) || 'Baneado desde el panel' })
    writeJson(dir, 'banned-ips.json', list)
    return
  }
  const name = assertName(nameOrIp)
  const removing = action === 'whitelist-remove' || action === 'deop' || action === 'pardon'
  const file = action.startsWith('whitelist') ? 'whitelist.json' : action === 'op' || action === 'deop' ? 'ops.json' : 'banned-players.json'
  const list = readJson<Array<ListEntry & Record<string, unknown>>>(dir, file, []).filter((e) => e.name?.toLowerCase() !== name.toLowerCase())
  if (!removing) {
    const uuid = await resolveUuid(dir, name, onlineMode)
    if (action === 'whitelist-add') list.push({ uuid, name })
    if (action === 'op') list.push({ uuid, name, level: Math.min(4, Math.max(1, opts.level ?? 4)), bypassesPlayerLimit: false })
    if (action === 'ban') list.push({ uuid, name, created: now, source: opts.by, expires: 'forever', reason: text(opts.reason) || 'Baneado desde el panel' })
  }
  writeJson(dir, file, list)
}

// ── LuckPerms (rangos) ─────────────────────────────────────
// Las respuestas llegan como "[LP] -  admin - 100" y "[LP]     Primary Group: default"
const lp = (t: string) => t.replace(/^\[LP\]\s?/, '')

export async function luckpermsGroups(inst: MinecraftInstance): Promise<string[]> {
  const lines = await inst.capture('lp listgroups', (t) => t.startsWith('[LP]'), { timeoutMs: 2500 })
  const groups = new Set<string>()
  for (const l of lines) {
    const m = lp(l).match(/^-\s+([A-Za-z0-9_-]+)\s+-\s+\d+/)
    if (m) groups.add(m[1].toLowerCase())
  }
  return [...groups]
}

export async function luckpermsPrimary(inst: MinecraftInstance, names: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  for (const n of names.slice(0, 40)) {
    const lines = await inst.capture(`lp user ${n} info`, (t) => t.startsWith('[LP]'), { timeoutMs: 2000, settleMs: 250 })
    const pg = lines.map((l) => lp(l).match(/Primary Group:\s*([A-Za-z0-9_-]+)/i)).find(Boolean)
    if (pg) out.set(n.toLowerCase(), pg[1].toLowerCase())
  }
  return out
}

// ── Ping (spark): "Player Steve has 34 ms ping." ───────────
export async function pings(inst: MinecraftInstance): Promise<Record<string, number>> {
  const out: Record<string, number> = {}
  for (const n of inst.players.slice(0, 50)) {
    const lines = await inst.capture(`spark ping --player ${n}`, (t) => /ms ping\.|Ping data is not available/i.test(t), { timeoutMs: 2000, settleMs: 100 })
    for (const l of lines) {
      const m = l.match(/has (\d+) ms ping/i)
      if (m) { out[n] = Number(m[1]); break }
    }
  }
  return out
}

// ── Recuperar ítems tras morir (tumbas) ────────────────────
// Un proyecto de Modrinth que solo corre en el servidor, según el software.
export function gravesProject(software: string): { id: string; title: string } | null {
  const sw = software.toLowerCase()
  if (['paper', 'purpur', 'spigot', 'arclight'].includes(sw)) return { id: 'Cz6msz34', title: 'AxGraves' }
  if (['fabric', 'quilt'].includes(sw)) return { id: 'yn9u3ypm', title: 'Universal Graves' }
  if (['forge', 'neoforge'].includes(sw)) return { id: 'lL35xmSR', title: 'Your Items Are Safe' }
  return null
}

// Cambia una propiedad de server.properties sin tocar las demás líneas
export function writeProperties(dir: string, patch: Record<string, string>): void {
  const file = path.join(dir, 'server.properties')
  let lines: string[] = []
  try { lines = fs.readFileSync(file, 'utf8').split('\n') } catch { /* se crea */ }
  const pending = new Map(Object.entries(patch).map(([k, v]) => [k, String(v).replace(/[\r\n]/g, ' ')]))
  lines = lines.map((line) => {
    const i = line.indexOf('=')
    if (line.startsWith('#') || i < 1) return line
    const k = line.slice(0, i).trim()
    if (!pending.has(k)) return line
    const v = pending.get(k) as string
    pending.delete(k)
    return `${k}=${v}`
  })
  while (lines.length && lines[lines.length - 1] === '') lines.pop()
  for (const [k, v] of pending) lines.push(`${k}=${v}`)
  fs.writeFileSync(file, lines.join('\n') + '\n')
}
