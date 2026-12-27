// =========================================================
// ¿FUNCIONAN MIS PLUGINS EN FOLIA?
// ---------------------------------------------------------
// Folia reparte el mundo en regiones que corren en varios núcleos
// a la vez. Muchos plugins no están hechos para eso: solo los que
// ponen "folia-supported: true" en su plugin.yml (o paper-plugin.yml)
// funcionan. Aquí se abre cada .jar de plugins/ y se lee eso.
// =========================================================

import fs from 'fs'
import path from 'path'
import AdmZip from 'adm-zip'
import { parse } from 'yaml'

export interface PluginCompat { file: string; name: string; version: string | null; folia: boolean; error?: string }

export const FOLIA_FAMILY = ['paper', 'purpur', 'folia']

/** Lee el descriptor de un plugin (.jar) */
export function readPluginInfo(jar: string): PluginCompat {
  const file = path.basename(jar)
  try {
    const zip = new AdmZip(jar)
    const entry = zip.getEntry('paper-plugin.yml') ?? zip.getEntry('plugin.yml')
    if (!entry) return { file, name: file.replace(/\.jar$/i, ''), version: null, folia: false, error: 'No es un plugin de Paper/Spigot' }
    const data = parse(entry.getData().toString('utf8')) as Record<string, unknown> | null
    const folia = data?.['folia-supported'] === true || String(data?.['folia-supported']).toLowerCase() === 'true'
    return { file, name: String(data?.name ?? file.replace(/\.jar$/i, '')), version: data?.version != null ? String(data.version) : null, folia }
  } catch (e) {
    return { file, name: file.replace(/\.jar$/i, ''), version: null, folia: false, error: `No se pudo leer: ${(e as Error).message}` }
  }
}

/** Revisa todos los plugins del servidor */
export function foliaCheck(serverDir: string): { plugins: PluginCompat[]; ok: number; bad: number } {
  const dir = path.join(serverDir, 'plugins')
  let jars: string[] = []
  try { jars = fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.jar')) } catch { /* sin plugins */ }
  const plugins = jars.map((f) => readPluginInfo(path.join(dir, f))).sort((a, b) => Number(a.folia) - Number(b.folia) || a.name.localeCompare(b.name))
  const ok = plugins.filter((p) => p.folia).length
  return { plugins, ok, bad: plugins.length - ok }
}
