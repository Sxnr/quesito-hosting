// =========================================================
// PRESENTACIÓN del servidor de Minecraft
// ---------------------------------------------------------
//  · MOTD: el texto que sale en la lista de servidores. Se guarda en
//    server.properties con los colores como \u00A7 (así lo escribe
//    el propio Minecraft).
//  · Ícono: server-icon.png de 64×64 en la carpeta del servidor.
//  · Bienvenida y reglas: el panel se las manda por tellraw a cada
//    jugador que entra (quesito-welcome.json en la carpeta).
// =========================================================

import fs from 'fs'
import path from 'path'
import type { MinecraftInstance } from './MinecraftInstance'
import { PlayersError, readProperties, writeProperties } from './players'

// ── MOTD ───────────────────────────────────────────────────

// "\u00A7aHola" (como está en el archivo) → "§aHola"
export function decodeProp(v: string): string {
  return v.replace(/\\u([0-9a-fA-F]{4})|\\(.)/g, (_m, hex: string | undefined, ch: string | undefined) => {
    if (hex) return String.fromCharCode(parseInt(hex, 16))
    return ch === 'n' ? '\n' : ch === 't' ? '\t' : (ch ?? '')
  })
}

// "§aHola\nChau" → "\u00A7aHola\nChau" (ASCII seguro para .properties)
export function encodeProp(v: string): string {
  let out = ''
  for (const ch of v) {
    const c = ch.codePointAt(0) as number
    if (ch === '\\') out += '\\\\'
    else if (ch === '\n') out += '\\n'
    else if (c < 0x20) continue
    else if (c > 0x7e) {
      // fuera de ASCII: \uXXXX (los emoji van como par sustituto)
      for (const unit of ch.split('')) out += '\\u' + unit.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')
    } else out += ch
  }
  return out
}

// Texto visible sin códigos de color
export function plainMotd(motd: string): string {
  return motd.replace(/§[0-9a-fk-orx]/gi, '')
}

export function readMotd(dir: string): string {
  return decodeProp(readProperties(dir).motd ?? 'A Minecraft Server')
}

// Acepta & o § para los colores; máximo 2 líneas
export function normalizeMotd(raw: unknown): string {
  if (typeof raw !== 'string') throw new PlayersError('El MOTD tiene que ser texto')
  const lines = raw.replace(/\r/g, '').split('\n').slice(0, 2)
  const motd = lines.join('\n').replace(/&([0-9a-fk-or])/gi, '§$1')
  if (plainMotd(motd).length > 120) throw new PlayersError('El MOTD es muy largo (máximo 120 letras sin contar los colores)')
  return motd
}

export function writeMotd(dir: string, motd: string): string {
  const encoded = encodeProp(motd)
  writeProperties(dir, { motd: encoded })
  return encoded
}

// ── Ícono ──────────────────────────────────────────────────

export function iconPath(dir: string): string {
  return path.join(dir, 'server-icon.png')
}

// PNG de 64×64 (Minecraft ignora cualquier otro tamaño)
export function validateIcon(buf: Buffer): void {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  if (buf.length < 33 || !buf.subarray(0, 8).equals(sig)) throw new PlayersError('El ícono tiene que ser una imagen PNG')
  if (buf.subarray(12, 16).toString('latin1') !== 'IHDR') throw new PlayersError('PNG dañado')
  const w = buf.readUInt32BE(16)
  const h = buf.readUInt32BE(20)
  if (w !== 64 || h !== 64) throw new PlayersError(`El ícono tiene que medir 64×64 (este mide ${w}×${h})`)
  if (buf.length > 256 * 1024) throw new PlayersError('El ícono pesa demasiado')
}

export function writeIcon(dir: string, buf: Buffer): void {
  validateIcon(buf)
  fs.writeFileSync(iconPath(dir), buf)
}

// ── Bienvenida y reglas ───────────────────────────────────

export interface Welcome {
  enabled: boolean
  title: string        // título grande en pantalla ("" = sin título)
  subtitle: string
  message: string      // líneas en el chat
  rules: string[]
  showRules: boolean   // mandar las reglas al entrar
}

export const DEFAULT_WELCOME: Welcome = {
  enabled: false,
  title: '&6¡Bienvenido!',
  subtitle: '&7Pásalo bien, {jugador}',
  message: '&e¡Hola {jugador}! &7Hay &a{conectados}&7 jugadores conectados.',
  rules: ['Respeta a todos', 'Nada de trampas ni hacks', 'No rompas lo que construyen los demás'],
  showRules: true,
}

const welcomeFile = (dir: string) => path.join(dir, 'quesito-welcome.json')

export function readWelcome(dir: string): Welcome {
  try {
    const raw = JSON.parse(fs.readFileSync(welcomeFile(dir), 'utf8')) as Partial<Welcome>
    return { ...DEFAULT_WELCOME, ...raw, rules: Array.isArray(raw.rules) ? raw.rules.filter((r) => typeof r === 'string') : DEFAULT_WELCOME.rules }
  } catch { return { ...DEFAULT_WELCOME } }
}

const clean = (v: unknown, max: number, what: string): string => {
  if (typeof v !== 'string') throw new PlayersError(`${what}: tiene que ser texto`)
  const s = v.replace(/\r/g, '')
  if (s.length > max) throw new PlayersError(`${what}: máximo ${max} letras`)
  return s
}

export function normalizeWelcome(body: Partial<Welcome>): Welcome {
  const rules = Array.isArray(body.rules) ? body.rules : []
  if (rules.length > 20) throw new PlayersError('Máximo 20 reglas')
  return {
    enabled: !!body.enabled,
    title: clean(body.title ?? '', 60, 'Título').replace(/\n/g, ' '),
    subtitle: clean(body.subtitle ?? '', 80, 'Subtítulo').replace(/\n/g, ' '),
    message: clean(body.message ?? '', 400, 'Mensaje'),
    rules: rules.map((r, i) => clean(r, 150, `Regla ${i + 1}`).replace(/\n/g, ' ').trim()).filter(Boolean),
    showRules: !!body.showRules,
  }
}

export function writeWelcome(dir: string, w: Welcome): void {
  fs.writeFileSync(welcomeFile(dir), JSON.stringify(w, null, 2))
}

// "&a" → "§a" y reemplaza {jugador} / {conectados}
function fill(text: string, vars: Record<string, string>): string {
  return text
    .replace(/\{(\w+)\}/g, (m, k: string) => vars[k] ?? m)
    .replace(/&([0-9a-fk-or])/gi, '§$1')
}

// JSON de texto para tellraw/title (escapado con JSON.stringify)
const component = (text: string) => JSON.stringify({ text })

// Comandos que recibe un jugador al entrar
export function welcomeCommands(w: Welcome, player: string, online: number): string[] {
  if (!w.enabled) return []
  const vars = { jugador: player, conectados: String(online) }
  const cmds: string[] = []
  if (w.title) {
    if (w.subtitle) cmds.push(`title ${player} subtitle ${component(fill(w.subtitle, vars))}`)
    cmds.push(`title ${player} title ${component(fill(w.title, vars))}`)
  }
  for (const line of w.message.split('\n').filter((l) => l.trim())) cmds.push(`tellraw ${player} ${component(fill(line, vars))}`)
  if (w.showRules && w.rules.length) {
    cmds.push(`tellraw ${player} ${component('§6§lReglas del servidor')}`)
    w.rules.forEach((r, i) => cmds.push(`tellraw ${player} ${component(`§e${i + 1}. §f${fill(r, vars)}`)}`))
  }
  return cmds
}

// Se engancha a cada instancia (MinecraftManager._track)
export function attachWelcome(inst: MinecraftInstance, dir: string): void {
  inst.on('playerJoin', (player: string) => {
    if (!/^[.*]?[A-Za-z0-9_]{1,16}$/.test(player)) return
    let w: Welcome
    try { w = readWelcome(dir) } catch { return }
    if (!w.enabled) return
    // un momento para que el jugador termine de cargar
    setTimeout(() => {
      if (inst.status !== 'online') return
      for (const c of welcomeCommands(w, player, inst.players.length)) inst.sendCommand(c)
    }, 2500)
  })
}
