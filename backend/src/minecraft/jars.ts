// =========================================================
// JARs de Minecraft: versiones disponibles por software y
// descarga (con progreso) a la caché MC_CONFIG.jarsDir
// =========================================================

import fs from 'fs'
import path from 'path'
import axios from 'axios'
import { MC_CONFIG } from '../config/minecraft'
import { errMsg } from '../utils/errors'

// Fill v3 (PaperMC) exige un User-Agent identificable
export const PAPER_UA = 'QuesitoHosting/1.0 (https://quesitohosting.shop)'

const MOJANG_MANIFEST = 'https://launchermeta.mojang.com/mc/game/version_manifest.json'

interface MojangVersion { id: string; type: string; url: string }

// Listas de respaldo por si las APIs externas no son alcanzables
// (el servidor puede tener el egress restringido a internet).
const FALLBACK_VERSIONS: Record<string, string[]> = {
  vanilla: ['1.21.4', '1.21.3', '1.21.1', '1.20.6', '1.20.4', '1.20.1', '1.19.4', '1.18.2', '1.17.1', '1.16.5'],
  paper:   ['1.21.4', '1.21.3', '1.21.1', '1.20.6', '1.20.4', '1.20.1', '1.19.4', '1.18.2', '1.17.1', '1.16.5'],
  folia:   ['1.21.4', '1.21.3', '1.20.6', '1.20.4', '1.20.2', '1.20.1', '1.19.4'],
  purpur:  ['1.21.4', '1.21.3', '1.21.1', '1.20.6', '1.20.4', '1.20.1', '1.19.4', '1.18.2', '1.17.1', '1.16.5'],
  fabric:  ['1.21.4', '1.21.3', '1.21.1', '1.20.6', '1.20.4', '1.20.1', '1.19.4', '1.18.2', '1.17.1', '1.16.5'],
  forge:   ['1.21.4', '1.20.6', '1.20.1', '1.19.4', '1.18.2', '1.16.5', '1.12.2'],
  neoforge:['1.21.4', '1.21.1', '1.20.6', '1.20.4', '1.20.1'],
  spigot:  ['1.21.4', '1.21.3', '1.21.1', '1.20.6', '1.20.4', '1.20.2', '1.20.1', '1.19.4', '1.18.2', '1.17.1', '1.16.5'],
  quilt:   ['1.21.4', '1.21.3', '1.21.1', '1.20.6', '1.20.4', '1.20.1', '1.19.4'],
  arclight:['1.21.4', '1.20.6', '1.20.1', '1.19.4', '1.18.2', '1.16.5'],
  bedrock: ['1.21.4', '1.21.3', '1.21.1', '1.20.6', '1.20.4', '1.20.1'],
  pocketmine: ['5.0.0', '4.0.0', '3.30.0'],
  velocity: ['4.4.1', '4.4.0'],
}

// Solo versiones estables: fuera "-rc-1", "-pre2", snapshots…
const isStable = (v: string) => /^\d+(\.\d+)+$/.test(v)

/** Versiones disponibles de un software, de la más nueva a la más vieja */
export async function fetchVersions(software: string): Promise<string[]> {
  const fallback = FALLBACK_VERSIONS[software] ?? FALLBACK_VERSIONS.paper
  try {
    switch (software) {
      case 'vanilla':
      case 'fabric':
      case 'forge':
      case 'neoforge': {
        // Mojang ya las entrega de la más nueva a la más vieja
        const res = await axios.get(MOJANG_MANIFEST, { timeout: 10_000 })
        return (res.data.versions as MojangVersion[]).filter((v) => v.type === 'release').map((v) => v.id)
      }
      case 'paper':
      case 'folia': {
        // PaperMC retiró api.papermc.io/v2 → Fill v3 (más nueva primero). Folia es de PaperMC también
        const res = await axios.get(`https://fill.papermc.io/v3/projects/${software}/versions`, {
          headers: { 'User-Agent': PAPER_UA }, timeout: 10_000,
        })
        return ((res.data.versions ?? []) as Array<{ version: { id: string } }>)
          .map((v) => v.version.id).filter(isStable)
      }
      case 'velocity': {
        // Proxy de PaperMC: solo versiones estables (las -SNAPSHOT cambian a diario)
        const res = await axios.get('https://fill.papermc.io/v3/projects/velocity/versions', {
          headers: { 'User-Agent': PAPER_UA }, timeout: 10_000,
        })
        const list = ((res.data.versions ?? []) as Array<{ version: { id: string } }>).map((v) => v.version.id).filter(isStable)
        return list.length ? list : fallback
      }
      case 'purpur': {
        // Purpur las entrega de la más vieja a la más nueva
        const res = await axios.get('https://api.purpurmc.org/v2/purpur', { timeout: 10_000 })
        return [...(res.data.versions as string[])].reverse()
      }
      default:
        return fallback
    }
  } catch {
    // Si alguna API externa falla (sin internet / bloqueado), usamos respaldo
    return fallback
  }
}

/** URL de descarga del JAR de servidor para un software y versión */
export async function downloadUrl(software: string, version: string): Promise<string> {
  switch (software) {
    case 'vanilla': {
      const manifest = await axios.get(MOJANG_MANIFEST)
      const ver = (manifest.data.versions as MojangVersion[]).find((v) => v.id === version)
      if (!ver) throw new Error(`Versión vanilla ${version} no encontrada`)
      const verMeta = await axios.get(ver.url)
      return verMeta.data.downloads.server.url
    }
    case 'paper':
    case 'folia': {
      const res = await axios.get(
        `https://fill.papermc.io/v3/projects/${software}/versions/${version}/builds/latest`,
        { headers: { 'User-Agent': PAPER_UA } },
      )
      const url = res.data?.downloads?.['server:default']?.url
      if (!url) throw new Error(`No se encontró el JAR para ${software === 'folia' ? 'Folia' : 'Paper'} ${version}`)
      return url
    }
    case 'velocity': {
      const res = await axios.get(
        `https://fill.papermc.io/v3/projects/velocity/versions/${version}/builds/latest`,
        { headers: { 'User-Agent': PAPER_UA } },
      )
      const url = res.data?.downloads?.['server:default']?.url
      if (!url) throw new Error(`No se encontró el JAR para Velocity ${version}`)
      return url
    }
    case 'purpur':
      return `https://api.purpurmc.org/v2/purpur/${version}/latest/download`
    case 'fabric': {
      const loaderRes = await axios.get('https://meta.fabricmc.net/v2/versions/loader')
      const installerRes = await axios.get('https://meta.fabricmc.net/v2/versions/installer')
      return `https://meta.fabricmc.net/v2/versions/loader/${version}/${loaderRes.data[0].version}/${installerRes.data[0].version}/server/jar`
    }
    default:
      throw new Error(`Descarga automática no soportada para ${software}. Sube el JAR manualmente.`)
  }
}

// Un JAR/ZIP válido termina en la firma del End Of Central Directory:
// bytes "PK\x05\x06" (magic 0x06054b50). Si el archivo quedó a medio
// descargar, esa firma no está al final → devuelve false.
export function isValidJar(filePath: string): boolean {
  try {
    const fd = fs.openSync(filePath, 'r')
    const size = fs.fstatSync(fd).size
    if (size < 22) { fs.closeSync(fd); return false }
    const tail = Buffer.alloc(22)
    fs.readSync(fd, tail, 0, 22, size - 22)
    fs.closeSync(fd)
    return tail.indexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06])) !== -1
  } catch {
    return false
  }
}

export function formatBytes(b: number): string {
  if (b < 1024 ** 2) return `${(b / 1024).toFixed(0)} KB`
  return `${(b / 1024 ** 2).toFixed(1)} MB`
}

export interface DownloadProgress {
  percent: number
  status:  'downloading' | 'done' | 'error'
  message: string
}

/** Descarga JARs a la caché y recuerda el progreso de cada uno */
export class JarDownloader {
  private state = new Map<string, DownloadProgress>()

  constructor(private jarsDir: string = MC_CONFIG.jarsDir) {}

  progress(software: string, version: string): DownloadProgress | null {
    return this.state.get(`${software}-${version}`) ?? null
  }

  async download(software: string, version: string): Promise<string> {
    const key      = `${software}-${version}`
    const destDir  = path.join(this.jarsDir, software)
    const destPath = path.join(destDir, `${version}.jar`)

    if (fs.existsSync(destPath)) {
      this.state.set(key, { percent: 100, status: 'done', message: 'JAR ya disponible en caché' })
      // Si el archivo existente está corrupto/incompleto, no se reutiliza:
      // se descarga de nuevo (evita el bucle de "JAR inválido").
      if (isValidJar(destPath)) return destPath
      fs.unlinkSync(destPath)
    }

    fs.mkdirSync(destDir, { recursive: true })
    this.state.set(key, { percent: 0, status: 'downloading', message: 'Obteniendo URL de descarga...' })

    try {
      const url = await downloadUrl(software, version)
      this.state.set(key, { percent: 5, status: 'downloading', message: `Descargando ${software} ${version}...` })

      const response = await axios.get(url, {
        responseType: 'stream',
        timeout:      180_000,
        headers:      { 'User-Agent': PAPER_UA },
      })

      const total = parseInt(String(response.headers['content-length'] ?? '0'), 10)
      let downloaded = 0

      await new Promise<void>((resolve, reject) => {
        const writer = fs.createWriteStream(destPath)
        response.data.on('data', (chunk: Buffer) => {
          downloaded += chunk.length
          if (total > 0) {
            this.state.set(key, {
              percent: Math.round((downloaded / total) * 95) + 5,
              status:  'downloading',
              message: `Descargando... ${formatBytes(downloaded)} / ${formatBytes(total)}`,
            })
          }
        })
        response.data.pipe(writer)
        writer.on('finish', resolve)
        writer.on('error',  reject)
      })

      // Lo descargado tiene que ser un ZIP/JAR íntegro (no truncado)
      if (!isValidJar(destPath)) {
        fs.unlinkSync(destPath)
        throw new Error('JAR descargado incompleto o corrupto')
      }

      this.state.set(key, { percent: 100, status: 'done', message: '¡JAR descargado correctamente!' })
      return destPath
    } catch (err) {
      if (fs.existsSync(destPath)) fs.unlinkSync(destPath)
      this.state.set(key, { percent: 0, status: 'error', message: errMsg(err) })
      throw err
    }
  }
}
