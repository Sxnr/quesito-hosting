// =========================================================
// TCPSHIELD — Proxy anti-DDoS gratuito para Minecraft Java.
// ---------------------------------------------------------
// El jugador entra por el dominio (CNAME a TCPShield) y TCPShield
// reenvía al origen IP:puerto, así la IP de casa no queda a la vista.
// En el servidor va un plugin/mod que recupera la IP real de cada
// jugador (si no, todos aparecerían con la IP de TCPShield):
//   Paper/Purpur/Spigot → plugin oficial (GitHub TCPShield/RealIP)
//   Fabric/Forge/NeoForge → mod "TCPShield" de Modrinth (comunidad)
// =========================================================

import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { AddonError, install, type Target } from './addons'

const REPO = 'TCPShield/RealIP'
const UA = 'quesito-hosting/1.0 (panel de servidores)'
const META_FILE = 'quesito-addons.json'
const MAX_BYTES = 30 * 1024 * 1024
const MODRINTH_ID = 'tcpshield'

interface Asset { name: string; size: number; browser_download_url: string; digest?: string | null }
interface Release { tag_name: string; draft: boolean; prerelease: boolean; assets: Asset[] }
type Meta = Record<string, { source: string; id: string; title: string; version: string; versionId: string; dependency?: boolean }>

function readMeta(serverDir: string): Meta {
  try { return JSON.parse(fs.readFileSync(path.join(serverDir, META_FILE), 'utf8')) as Meta } catch { return {} }
}

// El .jar del plugin dentro de una versión de GitHub (sin fuentes ni javadoc)
export function pickPluginAsset(assets: Asset[]): Asset | null {
  const jars = assets.filter((a) => /\.jar$/i.test(a.name) && !/sources|javadoc|api/i.test(a.name))
  return jars.find((a) => /tcpshield/i.test(a.name)) ?? jars[0] ?? null
}

export async function latestPluginRelease(): Promise<{ tag: string; asset: Asset }> {
  const res = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=10`, {
    headers: { 'User-Agent': UA, Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(15_000),
  })
  if (res.status === 403 || res.status === 429) throw new AddonError('GitHub limitó las consultas por ahora; prueba en un rato', 429)
  if (!res.ok) throw new AddonError(`GitHub respondió ${res.status} al buscar el plugin de TCPShield`, 502)
  const all = (await res.json()) as Release[]
  for (const r of all.filter((x) => !x.draft && !x.prerelease)) {
    const asset = pickPluginAsset(r.assets)
    if (asset) return { tag: r.tag_name, asset }
  }
  throw new AddonError('TCPShield no tiene una versión del plugin publicada en GitHub', 404)
}

export interface TcpShieldStatus { kind: 'plugin' | 'mod'; installed: boolean; file: string | null; version: string | null }

export function status(t: Target): TcpShieldStatus {
  let files: string[] = []
  try { files = fs.readdirSync(t.folder).filter((f) => /\.jar$/i.test(f)) } catch { /* sin carpeta aún */ }
  const meta = readMeta(t.serverDir)
  const file = files.find((f) => meta[f]?.source === 'tcpshield' || (meta[f]?.source === 'modrinth' && /tcpshield/i.test(meta[f]?.title ?? '')))
    ?? files.find((f) => /tcpshield/i.test(f)) ?? null
  return { kind: t.kind, installed: !!file, file, version: file ? meta[file]?.version ?? null : null }
}

// Instala (o actualiza) el plugin/mod que recupera la IP real
export async function enable(t: Target, software: string): Promise<{ installed: string[]; notes: string[] }> {
  const notes: string[] = []
  if (t.kind === 'mod') {
    const r = await install(t, 'modrinth', MODRINTH_ID)
    notes.push('Es un mod de la comunidad (TCPShield solo publica plugins). Si da problemas, quítalo desde Plugins/Mods.')
    return { installed: r.installed.map((a) => `${a.title} ${a.version}`), notes: [...notes, ...r.notes] }
  }

  const { tag, asset } = await latestPluginRelease()
  if (asset.size > MAX_BYTES) throw new AddonError('El plugin de TCPShield es demasiado grande')
  const dl = await fetch(asset.browser_download_url, { headers: { 'User-Agent': UA }, redirect: 'follow', signal: AbortSignal.timeout(120_000) })
  if (!dl.ok) throw new AddonError(`No se pudo descargar el plugin de TCPShield (${dl.status})`, 502)
  const buf = Buffer.from(await dl.arrayBuffer())
  if (buf.length > MAX_BYTES) throw new AddonError('El plugin de TCPShield es demasiado grande')
  // GitHub publica la huella sha256 de cada archivo: si viene, se exige
  const want = asset.digest?.match(/^sha256:([0-9a-f]{64})$/i)?.[1]
  if (want && crypto.createHash('sha256').update(buf).digest('hex') !== want.toLowerCase()) {
    throw new AddonError('La descarga del plugin de TCPShield no coincide con su huella: se descartó', 502)
  }

  const file = path.basename(asset.name).replace(/[^A-Za-z0-9._+-]/g, '_')
  fs.mkdirSync(t.folder, { recursive: true })
  const meta = readMeta(t.serverDir)
  // Quita la versión anterior para no tener dos
  for (const f of fs.readdirSync(t.folder)) {
    if (f !== file && /\.jar$/i.test(f) && (meta[f]?.source === 'tcpshield' || /^tcpshield/i.test(f))) {
      fs.rmSync(path.join(t.folder, f), { force: true })
      delete meta[f]
    }
  }
  fs.writeFileSync(path.join(t.folder, `${file}.part`), buf)
  fs.renameSync(path.join(t.folder, `${file}.part`), path.join(t.folder, file))
  meta[file] = { source: 'tcpshield', id: REPO, title: 'TCPShield', version: tag, versionId: tag }
  fs.writeFileSync(path.join(t.serverDir, META_FILE), JSON.stringify(meta, null, 2))

  if (software.toLowerCase() === 'spigot') {
    notes.push('En Spigot el plugin necesita ProtocolLib: búscalo e instálalo desde Plugins/Mods (en Paper y Purpur no hace falta).')
  }
  return { installed: [`TCPShield ${tag}`], notes }
}
