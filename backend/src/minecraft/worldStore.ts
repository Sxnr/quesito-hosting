// =========================================================
// TIENDA DE MUNDOS — mapas de aventura, parkour, lobbies…
// publicados en CurseForge (categoría "Worlds", classId 17).
// Buscar → elegir versión → se descarga y se carga con el mismo
// importador de mundos que usa "Subir un mundo".
// Necesita CURSEFORGE_API_KEY (la misma de los modpacks).
// =========================================================

import fs from 'fs'
import path from 'path'
import {
  CF_GAME_MINECRAFT, CURSEFORGE, CURSEFORGE_HOSTS, ModpackError, allowedHost, cfHeaders, downloadTo, getJson, sortVersions,
} from './modpacks'

export const CF_CLASS_WORLDS = 17
const WORLD_MAX_BYTES = 1024 ** 3 // 1 GB

export interface WorldHit {
  id: string
  title: string
  description: string
  author: string
  downloads: number
  icon: string | null
  url: string
  gameVersions: string[]
  categories: string[]
}

export interface WorldFile {
  id: string
  name: string
  gameVersions: string[]
  date: string
  sizeMb: number
  downloadable: boolean
}

interface CfMod {
  id: number; name: string; slug: string; summary: string; downloadCount: number; classId?: number
  logo?: { thumbnailUrl?: string } | null; authors?: Array<{ name: string }>; links?: { websiteUrl?: string }
  latestFilesIndexes?: Array<{ gameVersion: string }>; categories?: Array<{ name: string }>
}
interface CfFile {
  id: number; modId: number; displayName: string; fileName: string; fileDate: string; fileLength: number
  downloadUrl: string | null; gameVersions: string[]; hashes: Array<{ value: string; algo: number }>
}

const num = (v: string, what: string): number => {
  const n = Number(v)
  if (!Number.isInteger(n) || n <= 0) throw new ModpackError(`${what} inválido`)
  return n
}
const mcVersions = (list: string[]) => sortVersions([...new Set(list.filter((v) => /^\d+\.\d+(\.\d+)?$/.test(v)))])

export function toHit(m: CfMod): WorldHit {
  return {
    id: String(m.id), title: m.name, description: m.summary || '', author: m.authors?.[0]?.name ?? '',
    downloads: m.downloadCount, icon: m.logo?.thumbnailUrl ?? null,
    url: m.links?.websiteUrl || `https://www.curseforge.com/minecraft/worlds/${m.slug}`,
    gameVersions: mcVersions((m.latestFilesIndexes ?? []).map((f) => f.gameVersion)),
    categories: (m.categories ?? []).map((c) => c.name).slice(0, 4),
  }
}

export async function searchWorlds(query: string, offset = 0, gameVersion = ''): Promise<{ hits: WorldHit[]; total: number }> {
  const text = query.trim().slice(0, 80)
  const params = new URLSearchParams({
    gameId: String(CF_GAME_MINECRAFT), classId: String(CF_CLASS_WORLDS),
    searchFilter: text, sortField: text ? '1' : '2', sortOrder: 'desc', pageSize: '20',
    index: String(Math.max(0, Math.min(9_980, offset))),
  })
  if (/^\d+\.\d+(\.\d+)?$/.test(gameVersion)) params.set('gameVersion', gameVersion)
  const r = await getJson<{ data: CfMod[]; pagination: { totalCount: number } }>(`${CURSEFORGE}/mods/search?${params}`, { headers: cfHeaders() })
  return { total: Math.min(r.pagination.totalCount, 10_000), hits: r.data.map(toHit) }
}

async function worldProject(projectId: string): Promise<CfMod> {
  const r = await getJson<{ data: CfMod }>(`${CURSEFORGE}/mods/${num(projectId, 'Mundo')}`, { headers: cfHeaders() })
  if (r.data.classId !== CF_CLASS_WORLDS) throw new ModpackError('Eso no es un mundo de CurseForge')
  return r.data
}

export function toFile(f: CfFile): WorldFile {
  return {
    id: String(f.id), name: f.displayName || f.fileName, gameVersions: mcVersions(f.gameVersions),
    date: f.fileDate, sizeMb: Math.round((f.fileLength / 1024 / 1024) * 10) / 10,
    downloadable: !!f.downloadUrl && allowedHost(f.downloadUrl, CURSEFORGE_HOSTS),
  }
}

export async function listWorldFiles(projectId: string): Promise<WorldFile[]> {
  await worldProject(projectId)
  const r = await getJson<{ data: CfFile[] }>(`${CURSEFORGE}/mods/${num(projectId, 'Mundo')}/files?pageSize=30`, { headers: cfHeaders() })
  return r.data.map(toFile)
}

// Descarga el archivo del mundo a `dir` y devuelve su ruta (el que llama lo borra)
export async function downloadWorld(projectId: string, fileId: string, dir: string): Promise<{ file: string; title: string; version: string }> {
  const project = await worldProject(projectId)
  const r = await getJson<{ data: CfFile }>(`${CURSEFORGE}/mods/${project.id}/files/${num(fileId, 'Archivo')}`, { headers: cfHeaders() })
  const f = r.data
  if (f.modId !== project.id) throw new ModpackError('El archivo no es de ese mundo')
  if (!f.downloadUrl) {
    throw new ModpackError(`El autor de "${project.name}" no permite descargarlo desde otras apps. Bájalo desde su página y súbelo con "Subir un mundo".`, 409)
  }
  if (!allowedHost(f.downloadUrl, CURSEFORGE_HOSTS)) throw new ModpackError('Enlace de descarga no permitido', 502)
  if (f.fileLength > WORLD_MAX_BYTES) throw new ModpackError('El mundo pesa más de 1 GB')
  // El nombre conserva la extensión (.zip/.rar/.7z) para que el importador la reconozca
  const ext = (path.extname(f.fileName).toLowerCase().match(/^\.(zip|rar|7z|gz|tgz|tar|mcworld)$/)?.[0]) ?? '.zip'
  const dest = path.join(dir, `tienda-${project.id}-${f.id}${ext}`)
  const sha1 = f.hashes.find((h) => h.algo === 1)?.value
  fs.mkdirSync(dir, { recursive: true })
  await downloadTo(f.downloadUrl, dest, sha1 ? { algo: 'sha1', value: sha1 } : null, { left: WORLD_MAX_BYTES })
  return { file: dest, title: project.name, version: f.displayName || f.fileName }
}
