// =========================================================
// SERVER LAYOUT — Detecta cómo se arranca un servidor de Minecraft
// ---------------------------------------------------------
// Dada la carpeta de un servidor (p. ej. un modpack importado)
// averigua:
//   - el loader (forge, neoforge, fabric, quilt, paper, vanilla…)
//   - la versión de Minecraft
//   - CÓMO se lanza:
//       jar   → java -jar <archivo.jar> nogui
//       args  → java @user_jvm_args.txt @libraries/.../unix_args.txt nogui
//               (Forge 1.17+ y NeoForge)
//       install → solo trae el instalador; hay que correrlo primero
//   - qué versión de Java necesita
// Además lista los Java instalados en el host para elegir el correcto.
// =========================================================

import fs from 'fs'
import path from 'path'
import { spawnSync } from 'child_process'
import AdmZip from 'adm-zip'

export type LaunchType = 'jar' | 'args' | 'install'

export interface ServerLayout {
  loader: string                // forge | neoforge | fabric | quilt | paper | purpur | spigot | vanilla | custom
  mcVersion: string | null
  loaderVersion: string | null
  launchType: LaunchType | null  // null = no se encontró cómo arrancarlo
  launchTarget: string | null    // ruta RELATIVA a la carpeta del servidor
  javaMajor: number              // Java requerido (8, 17, 21…)
  hasMods: boolean
  hasWorld: boolean
  notes: string[]
}

// ── Java requerido según la versión de Minecraft ─────────
export function requiredJava(mcVersion: string | null): number {
  if (!mcVersion) return 21
  // Numeración nueva (26.1, 26.2…): Java 25
  const year = mcVersion.match(/^(\d{2})\.\d+/)
  if (year && Number(year[1]) >= 26) return 25
  const m = mcVersion.match(/^1\.(\d+)(?:\.(\d+))?/)
  if (!m) return 21
  const minor = Number(m[1])
  const patch = Number(m[2] || 0)
  if (minor > 20 || (minor === 20 && patch >= 5)) return 21
  if (minor >= 18) return 17
  if (minor === 17) return 16
  return 8
}

const exists = (...p: string[]) => fs.existsSync(path.join(...p))
const listDir = (dir: string): string[] => {
  try { return fs.readdirSync(dir) } catch { return [] }
}

// Busca .../<grupo>/<versión>/unix_args.txt (Forge 1.17+, NeoForge)
function findArgsFile(dir: string, group: string): { rel: string; version: string } | null {
  const base = path.join(dir, 'libraries', ...group.split('/'))
  const versions = listDir(base).sort().reverse()
  for (const v of versions) {
    if (exists(base, v, 'unix_args.txt')) {
      return { rel: path.join('libraries', ...group.split('/'), v, 'unix_args.txt'), version: v }
    }
  }
  return null
}

// Lee el manifiesto de un modpack (CurseForge manifest.json o Modrinth
// modrinth.index.json) si viene incluido en la carpeta
function readManifest(dir: string): { mc?: string; loader?: string; loaderVersion?: string } {
  try {
    if (exists(dir, 'modrinth.index.json')) {
      const j = JSON.parse(fs.readFileSync(path.join(dir, 'modrinth.index.json'), 'utf8'))
      const deps = j.dependencies || {}
      const loader = ['neoforge', 'forge', 'fabric-loader', 'quilt-loader'].find((k) => deps[k])
      return {
        mc: deps.minecraft,
        loader: loader?.replace('-loader', ''),
        loaderVersion: loader ? deps[loader] : undefined,
      }
    }
    if (exists(dir, 'manifest.json')) {
      const j = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'))
      const ml = j.minecraft?.modLoaders?.[0]?.id as string | undefined // "forge-47.2.0"
      const [loader, loaderVersion] = ml ? ml.split('-') : []
      return { mc: j.minecraft?.version, loader, loaderVersion }
    }
  } catch {
    /* manifiesto ilegible: se ignora */
  }
  return {}
}

// Versión de Minecraft dentro de un server.jar vanilla (version.json)
function mcVersionFromJar(jarPath: string): string | null {
  try {
    const entry = new AdmZip(jarPath).getEntry('version.json')
    if (!entry) return null
    const j = JSON.parse(entry.getData().toString('utf8'))
    return j.id || j.name || null
  } catch {
    return null
  }
}

// Versión de MC para Fabric/Quilt: libraries/net/minecraft/server/<ver>
// o .fabric/server/<ver>-server.jar
function mcVersionFromLibraries(dir: string): string | null {
  const libs = listDir(path.join(dir, 'libraries', 'net', 'minecraft', 'server'))
  if (libs.length) return libs.sort().reverse()[0]
  const fab = listDir(path.join(dir, '.fabric', 'server'))
    .map((f) => f.match(/^(1\.[\d.]+)-server\.jar$/)?.[1])
    .filter(Boolean) as string[]
  return fab.sort().reverse()[0] || null
}

export function detectServerLayout(dir: string): ServerLayout {
  const files = listDir(dir)
  const jars = files.filter((f) => f.toLowerCase().endsWith('.jar'))
  const manifest = readManifest(dir)
  const notes: string[] = []
  const out: ServerLayout = {
    loader: 'custom',
    mcVersion: manifest.mc || null,
    loaderVersion: manifest.loaderVersion || null,
    launchType: null,
    launchTarget: null,
    javaMajor: 21,
    hasMods: exists(dir, 'mods') && listDir(path.join(dir, 'mods')).some((f) => f.endsWith('.jar')),
    hasWorld: files.some((f) => exists(dir, f, 'level.dat')),
    notes,
  }

  // 1) NeoForge (libraries/net/neoforged/neoforge/<ver>/unix_args.txt)
  const neo = findArgsFile(dir, 'net/neoforged/neoforge')
  if (neo) {
    out.loader = 'neoforge'
    out.loaderVersion = neo.version
    out.launchType = 'args'
    out.launchTarget = neo.rel
    // NeoForge 20.4.x → MC 1.20.4, 21.1.x → MC 1.21.1
    if (!out.mcVersion) {
      const [maj, min] = neo.version.split('.')
      out.mcVersion = min === '0' ? `1.${maj}` : `1.${maj}.${min}`
    }
  }

  // 1b) NeoForge para 1.20.1 (se publicaba como net/neoforged/forge/1.20.1-47.x)
  if (!out.launchType) {
    const neoLegacy = findArgsFile(dir, 'net/neoforged/forge')
    if (neoLegacy) {
      const [mc, nv] = neoLegacy.version.split('-')
      out.loader = 'neoforge'
      out.mcVersion = out.mcVersion || mc
      out.loaderVersion = nv || neoLegacy.version
      out.launchType = 'args'
      out.launchTarget = neoLegacy.rel
    }
  }

  // 2) Forge 1.17+ (libraries/net/minecraftforge/forge/<mc>-<forge>/unix_args.txt)
  if (!out.launchType) {
    const forge = findArgsFile(dir, 'net/minecraftforge/forge')
    if (forge) {
      out.loader = 'forge'
      const [mc, fv] = forge.version.split('-')
      out.mcVersion = out.mcVersion || mc
      out.loaderVersion = fv || forge.version
      out.launchType = 'args'
      out.launchTarget = forge.rel
    }
  }

  // 3) Fabric / Quilt (lanzador propio)
  if (!out.launchType) {
    const fabric = jars.find((j) => j === 'fabric-server-launch.jar')
      || jars.find((j) => /^fabric-server-mc\..*launcher.*\.jar$/.test(j))
    const quilt = jars.find((j) => j === 'quilt-server-launch.jar')
    if (fabric || quilt) {
      out.loader = fabric ? 'fabric' : 'quilt'
      out.launchType = 'jar'
      out.launchTarget = (fabric || quilt) as string
      out.mcVersion = out.mcVersion
        || fabric?.match(/fabric-server-mc\.(1\.[\d.]+)-/)?.[1]
        || mcVersionFromLibraries(dir)
      const lv = fabric?.match(/loader\.([\d.]+)-/)?.[1]
      if (lv) out.loaderVersion = lv
    }
  }

  // 4) Forge antiguo (≤1.16): forge-<mc>-<ver>.jar o forge-...-universal.jar
  if (!out.launchType) {
    const forgeJar = jars.find((j) => /^forge-.*\.jar$/i.test(j) && !/installer/i.test(j))
    if (forgeJar) {
      out.loader = 'forge'
      out.launchType = 'jar'
      out.launchTarget = forgeJar
      const m = forgeJar.match(/^forge-(1\.\d+(?:\.\d+)?)-(\d+(?:\.\d+)*)/i)
      if (m) { out.mcVersion = out.mcVersion || m[1]; out.loaderVersion = m[2] }
    }
  }

  // 5) Solo instalador de Forge/NeoForge → hay que instalar primero
  if (!out.launchType) {
    const installer = jars.find((j) => /^(neoforge|forge)-.*installer\.jar$/i.test(j))
    if (installer) {
      out.loader = /^neoforge/i.test(installer) ? 'neoforge' : 'forge'
      out.launchType = 'install'
      out.launchTarget = installer
      const m = installer.match(/^forge-(1\.\d+(?:\.\d+)?)-(\d+(?:\.\d+)*)/i)
      if (m) { out.mcVersion = out.mcVersion || m[1]; out.loaderVersion = m[2] }
      notes.push('Solo trae el instalador: se instalará automáticamente al primer arranque')
    }
  }

  // 6) Paper / Purpur / Spigot / Vanilla (un jar ejecutable normal)
  if (!out.launchType) {
    const pick = (re: RegExp) => jars.find((j) => re.test(j.toLowerCase()))
    const special: Array<[string, RegExp]> = [
      ['folia', /^folia.*\.jar$/], ['paper', /^paper.*\.jar$/], ['purpur', /^purpur.*\.jar$/], ['spigot', /^spigot.*\.jar$/],
    ]
    for (const [loader, re] of special) {
      const j = pick(re)
      if (j) {
        out.loader = loader; out.launchType = 'jar'; out.launchTarget = j
        out.mcVersion = out.mcVersion || j.match(/(1\.\d+(?:\.\d+)?)/)?.[1] || null
        break
      }
    }
    if (!out.launchType && jars.includes('server.jar')) {
      out.loader = 'vanilla'
      out.launchType = 'jar'
      out.launchTarget = 'server.jar'
      out.mcVersion = out.mcVersion || mcVersionFromJar(path.join(dir, 'server.jar'))
    }
    // Último recurso: un único .jar en la carpeta
    if (!out.launchType && jars.length === 1) {
      out.launchType = 'jar'
      out.launchTarget = jars[0]
      notes.push(`Se usará ${jars[0]} como ejecutable (no se reconoció el tipo)`)
    }
  }

  if (!out.loader || out.loader === 'custom') {
    if (manifest.loader) out.loader = manifest.loader
  }
  if (!out.launchType) {
    notes.push('No se encontró cómo arrancar el servidor (falta el .jar o los archivos del loader)')
  }
  if (out.loaderVersion === null && manifest.loaderVersion) out.loaderVersion = manifest.loaderVersion
  out.javaMajor = requiredJava(out.mcVersion)
  return out
}

// ── Java instalados en el host ───────────────────────────
export interface JavaRuntime { major: number; path: string; label: string }

function javaMajorOf(bin: string): number | null {
  // "java -version" escribe en stderr: openjdk version "21.0.5" / "1.8.0_392"
  const r = spawnSync(bin, ['-version'], { encoding: 'utf8', timeout: 10_000 })
  if (r.error) return null
  return parseJavaVersion(`${r.stderr || ''}\n${r.stdout || ''}`)
}

function parseJavaVersion(text: string): number | null {
  const m = text.match(/version "(\d+)(?:\.(\d+))?/)
  if (!m) return null
  return m[1] === '1' ? Number(m[2]) : Number(m[1])
}

// Ruta real de un ejecutable ("java" → /usr/lib/jvm/.../bin/java)
function realBin(bin: string): string {
  const tries = bin.includes('/')
    ? [bin]
    : (process.env.PATH || '').split(':').map((d) => path.join(d, bin))
  for (const t of tries) {
    try { if (fs.existsSync(t)) return fs.realpathSync(t) } catch { /* sigue */ }
  }
  return bin
}

let javaCache: { at: number; list: JavaRuntime[] } | null = null

export function listJavaRuntimes(defaultJava: string): JavaRuntime[] {
  if (javaCache && Date.now() - javaCache.at < 60_000) return javaCache.list
  const candidates = new Set<string>()
  for (const base of ['/usr/lib/jvm', '/opt/java', '/opt/jdk']) {
    for (const d of listDir(base)) {
      const bin = path.join(base, d, 'bin', 'java')
      if (fs.existsSync(bin)) candidates.add(fs.realpathSync(bin))
    }
  }
  const found: JavaRuntime[] = []
  const seen = new Set<string>()
  for (const bin of [defaultJava, ...candidates]) {
    const major = javaMajorOf(bin)
    if (!major) continue
    const real = realBin(bin)
    if (seen.has(real)) continue
    seen.add(real)
    found.push({ major, path: bin, label: `Java ${major}` })
  }
  found.sort((a, b) => a.major - b.major)
  javaCache = { at: Date.now(), list: found }
  return found
}

// Elige el Java más adecuado: el mismo major, o el siguiente superior
// (Java es retrocompatible para Minecraft moderno, salvo MC ≤1.16 que
// prefiere exactamente Java 8).
export function pickJava(required: number, runtimes: JavaRuntime[]): JavaRuntime | null {
  const exact = runtimes.find((r) => r.major === required)
  if (exact) return exact
  if (required === 8) return null
  return runtimes.find((r) => r.major > required) || null
}
