// =========================================================
// BEDROCK (celular, consola, Windows) con Geyser + Floodgate.
// Se descargan de la API oficial de GeyserMC (verificando sha256)
// y Geyser se configura con clone-remote-port: el puerto Bedrock es
// el MISMO número que el de Java, pero en UDP. Así cada servidor
// tiene el suyo sin chocar y en el router se abre el mismo número.
// Floodgate deja entrar a jugadores Bedrock sin cuenta de Java.
// =========================================================

import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { AddonError, install, type Target } from './addons'

const API = 'https://download.geysermc.org/v2/projects'
const UA = 'quesito-hosting/1.0 (panel de servidores)'
const META_FILE = 'quesito-addons.json'

type Platform = 'spigot' | 'fabric' | 'neoforge'

export function platformFor(software: string): Platform | null {
  const sw = software.toLowerCase()
  if (['paper', 'purpur', 'folia', 'spigot', 'arclight'].includes(sw)) return 'spigot'
  if (sw === 'fabric' || sw === 'quilt') return 'fabric'
  if (sw === 'neoforge') return 'neoforge'
  return null
}

function configPath(serverDir: string, p: Platform) {
  return p === 'spigot'
    ? path.join(serverDir, 'plugins', 'Geyser-Spigot', 'config.yml')
    : path.join(serverDir, 'config', p === 'fabric' ? 'Geyser-Fabric' : 'Geyser-NeoForge', 'config.yml')
}

interface Build { version: string; build: number; downloads: Record<string, { name: string; sha256: string }> }

async function latest(project: 'geyser' | 'floodgate'): Promise<Build> {
  const res = await fetch(`${API}/${project}/versions/latest/builds/latest`, {
    headers: { 'User-Agent': UA, Accept: 'application/json' }, redirect: 'follow', signal: AbortSignal.timeout(15_000),
  })
  if (!res.ok) throw new AddonError(`GeyserMC respondió ${res.status}`, 502)
  return res.json() as Promise<Build>
}

async function fetchJar(project: 'geyser' | 'floodgate', p: Platform, folder: string): Promise<{ file: string; version: string } | null> {
  const b = await latest(project)
  const dl = b.downloads[p]
  if (!dl) return null // Floodgate no existe para NeoForge, por ejemplo
  const res = await fetch(`${API}/${project}/versions/${b.version}/builds/${b.build}/downloads/${p}`, {
    headers: { 'User-Agent': UA }, redirect: 'follow', signal: AbortSignal.timeout(180_000),
  })
  if (!res.ok) throw new AddonError(`No se pudo descargar ${project} (${res.status})`, 502)
  const buf = Buffer.from(await res.arrayBuffer())
  if (crypto.createHash('sha256').update(buf).digest('hex') !== dl.sha256.toLowerCase()) {
    throw new AddonError(`La descarga de ${project} no coincide con su huella: se descartó`, 502)
  }
  const file = path.basename(dl.name).replace(/[^A-Za-z0-9._+-]/g, '_')
  fs.mkdirSync(folder, { recursive: true })
  fs.writeFileSync(path.join(folder, `${file}.part`), buf)
  fs.renameSync(path.join(folder, `${file}.part`), path.join(folder, file))
  return { file, version: `${b.version}-b${b.build}` }
}

// Deja clone-remote-port en true (crea la config si Geyser aún no arrancó;
// Geyser completa el resto de opciones con sus valores por defecto)
export function ensureClonePort(serverDir: string, p: Platform) {
  const cfg = configPath(serverDir, p)
  if (!fs.existsSync(cfg)) {
    fs.mkdirSync(path.dirname(cfg), { recursive: true })
    fs.writeFileSync(cfg, 'bedrock:\n  clone-remote-port: true\n')
    return
  }
  const txt = fs.readFileSync(cfg, 'utf8')
  if (/^\s*clone-remote-port:\s*true\b/m.test(txt)) return
  if (/^\s*clone-remote-port:/m.test(txt)) {
    fs.writeFileSync(cfg, txt.replace(/^(\s*clone-remote-port:\s*)\S+/m, '$1true'))
  } else {
    fs.writeFileSync(cfg, txt.replace(/^bedrock:\s*$/m, 'bedrock:\n  clone-remote-port: true'))
  }
}

function readMeta(serverDir: string): Record<string, { source: string; id: string; title: string; version: string; versionId: string; dependency?: boolean }> {
  try { return JSON.parse(fs.readFileSync(path.join(serverDir, META_FILE), 'utf8')) } catch { return {} }
}

export interface BedrockStatus { supported: boolean; enabled: boolean; port: number | null; floodgate: boolean; note?: string }

export function status(t: Target, software: string, javaPort: number): BedrockStatus {
  const p = platformFor(software)
  if (!p) return { supported: false, enabled: false, port: null, floodgate: false, note: 'Geyser funciona con Paper, Purpur, Spigot, Fabric y NeoForge.' }
  let files: string[] = []
  try { files = fs.readdirSync(t.folder) } catch { /* */ }
  const geyser = files.some((f) => /^geyser/i.test(f) && f.endsWith('.jar'))
  const floodgate = files.some((f) => /^floodgate/i.test(f) && f.endsWith('.jar'))
  let port: number | null = null
  if (geyser) {
    try {
      const txt = fs.readFileSync(configPath(t.serverDir, p), 'utf8')
      port = /^\s*clone-remote-port:\s*true\b/m.test(txt) ? javaPort : Number(txt.match(/^bedrock:[\s\S]*?^\s{2}port:\s*(\d+)/m)?.[1] ?? 19132)
    } catch { port = javaPort }
  }
  return { supported: true, enabled: geyser, port, floodgate }
}

// Instala Geyser + Floodgate (+ lo que necesiten) y configura el puerto
export async function enable(t: Target, software: string): Promise<{ installed: string[]; notes: string[] }> {
  const p = platformFor(software)
  if (!p) throw new AddonError('Geyser funciona con Paper, Purpur, Spigot, Fabric y NeoForge (no con Forge ni Vanilla).')
  const installed: string[] = []
  const notes: string[] = []
  const meta = readMeta(t.serverDir)

  // Quita versiones anteriores de Geyser/Floodgate para no tener dos
  let files: string[] = []
  try { files = fs.readdirSync(t.folder) } catch { /* */ }
  for (const f of files) {
    if (/^(geyser|floodgate)/i.test(f) && f.endsWith('.jar')) { fs.rmSync(path.join(t.folder, f), { force: true }); delete meta[f] }
  }

  for (const project of ['geyser', 'floodgate'] as const) {
    const r = await fetchJar(project, p, t.folder)
    if (!r) { notes.push(`${project === 'floodgate' ? 'Floodgate' : 'Geyser'} no existe para esta plataforma: los jugadores Bedrock necesitarán una cuenta de Java.`); continue }
    meta[r.file] = { source: 'geysermc', id: project, title: project === 'geyser' ? 'Geyser' : 'Floodgate', version: r.version, versionId: r.version }
    installed.push(`${project === 'geyser' ? 'Geyser' : 'Floodgate'} ${r.version}`)
  }
  fs.writeFileSync(path.join(t.serverDir, META_FILE), JSON.stringify(meta, null, 2))
  ensureClonePort(t.serverDir, p)

  // Geyser habla la versión más nueva de Java: en servidores más viejos
  // hace falta ViaVersion (plugins) para traducir
  if (p === 'spigot') {
    try {
      const r = await install(t, 'modrinth', 'viaversion', { dependency: true })
      installed.push(...r.installed.map((a) => `${a.title} ${a.version}`))
    } catch (err) {
      notes.push(`No se pudo instalar ViaVersion (${(err as Error).message}). Si Geyser lo pide, instálalo desde esta pestaña.`)
    }
  } else if (p === 'fabric') {
    try {
      const r = await install(t, 'modrinth', 'P7dR8mSH', { dependency: true }) // Fabric API
      installed.push(...r.installed.map((a) => `${a.title} ${a.version}`))
    } catch (err) {
      notes.push(`No se pudo instalar Fabric API (${(err as Error).message}): Geyser la necesita.`)
    }
    notes.push('Si Geyser avisa que falta ViaVersion, instala "ViaFabric" desde la pestaña Mods.')
  }
  return { installed, notes }
}

export function disable(t: Target) {
  const meta = readMeta(t.serverDir)
  let files: string[] = []
  try { files = fs.readdirSync(t.folder) } catch { /* */ }
  for (const f of files) {
    if (/^(geyser|floodgate)/i.test(f) && f.endsWith('.jar')) { fs.rmSync(path.join(t.folder, f), { force: true }); delete meta[f] }
  }
  fs.writeFileSync(path.join(t.serverDir, META_FILE), JSON.stringify(meta, null, 2))
}
