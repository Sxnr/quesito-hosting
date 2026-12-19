// =========================================================
// MAPA DEL MUNDO con BlueMap
// ---------------------------------------------------------
// BlueMap (plugin o mod, Modrinth swbUV1cr) dibuja el mundo en 3D y
// lo sirve con su propio servidor web. El panel lo deja escuchando
// solo en 127.0.0.1 (nada nuevo queda abierto hacia afuera) y lo
// muestra a través de /api/minecraft/:id/map/ (routes/minecraftMap.ts).
//
// BlueMap crea su configuración al arrancar por primera vez y no
// dibuja nada hasta aceptar la descarga de recursos de Mojang:
// el panel edita esos archivos (accept-download, ip y puerto).
// =========================================================

import fs from 'fs'
import path from 'path'
import { hasPlugin } from './players'
import type { MinecraftInstance } from './MinecraftInstance'

export const BLUEMAP_PROJECT = 'swbUV1cr'

// Un puerto fijo por servidor (no hace falta abrirlo en el router)
export function mapPort(id: number): number {
  return 18100 + (id % 1000)
}

export function configDir(dir: string, kind: 'plugin' | 'mod'): string {
  return kind === 'plugin' ? path.join(dir, 'plugins', 'BlueMap') : path.join(dir, 'config', 'bluemap')
}

export function bluemapInstalled(dir: string): boolean {
  return hasPlugin(dir, /^bluemap/i)
}

// Cambia (o agrega) una clave de un .conf (HOCON simple, clave: valor)
export function setConfKey(text: string, key: string, value: string): string {
  const re = new RegExp(`^(\\s*)#?\\s*${key.replace(/[-]/g, '\\-')}\\s*[:=].*$`, 'm')
  if (re.test(text)) return text.replace(re, `$1${key}: ${value}`)
  return text.replace(/\s*$/, '') + `\n${key}: ${value}\n`
}

export function readConfKey(text: string, key: string): string | null {
  const m = text.match(new RegExp(`^\\s*${key.replace(/[-]/g, '\\-')}\\s*[:=]\\s*(.+?)\\s*$`, 'm'))
  return m ? m[1].replace(/^"|"$/g, '') : null
}

export interface MapConfig {
  generated: boolean   // BlueMap ya arrancó una vez y creó sus archivos
  accepted: boolean    // aceptó la descarga de recursos
  localOnly: boolean   // escucha solo en 127.0.0.1
  port: number | null
}

export function readMapConfig(dir: string, kind: 'plugin' | 'mod'): MapConfig {
  const cfg = configDir(dir, kind)
  let core = ''
  let web = ''
  try { core = fs.readFileSync(path.join(cfg, 'core.conf'), 'utf8') } catch { /* aún no */ }
  try { web = fs.readFileSync(path.join(cfg, 'webserver.conf'), 'utf8') } catch { /* aún no */ }
  const port = readConfKey(web, 'port')
  return {
    generated: !!core && !!web,
    accepted: readConfKey(core, 'accept-download') === 'true',
    localOnly: readConfKey(web, 'ip') === '127.0.0.1',
    port: port && /^\d+$/.test(port) ? Number(port) : null,
  }
}

// Deja BlueMap listo: acepta la descarga, solo local y en su puerto.
// Devuelve true si cambió algo (hay que hacer "bluemap reload").
export function configureMap(dir: string, kind: 'plugin' | 'mod', id: number): boolean {
  const cfg = configDir(dir, kind)
  const coreFile = path.join(cfg, 'core.conf')
  const webFile = path.join(cfg, 'webserver.conf')
  if (!fs.existsSync(coreFile) || !fs.existsSync(webFile)) return false
  let changed = false
  const edit = (file: string, fn: (t: string) => string) => {
    const before = fs.readFileSync(file, 'utf8')
    const after = fn(before)
    if (after !== before) { fs.writeFileSync(file, after); changed = true }
  }
  edit(coreFile, (t) => readConfKey(t, 'accept-download') === 'true' ? t : setConfKey(t, 'accept-download', 'true'))
  edit(webFile, (t) => {
    let out = t
    if (readConfKey(out, 'enabled') !== 'true') out = setConfKey(out, 'enabled', 'true')
    if (readConfKey(out, 'ip') !== '127.0.0.1') out = setConfKey(out, 'ip', '"127.0.0.1"')
    if (readConfKey(out, 'port') !== String(mapPort(id))) out = setConfKey(out, 'port', String(mapPort(id)))
    return out
  })
  return changed
}

// Ruta pedida al mapa → ruta segura para BlueMap (sin "..", sin dobles barras)
export function safeMapPath(rest: string): string | null {
  let p: string
  try { p = decodeURIComponent(rest) } catch { return null }
  if (p.includes('\0') || p.includes('\\')) return null
  const parts = p.split('/').filter((s) => s && s !== '.')
  if (parts.some((s) => s === '..')) return null
  return '/' + parts.map(encodeURIComponent).join('/') + (rest.endsWith('/') && parts.length ? '/' : '')
}

// Al terminar de encender: si BlueMap ya creó su configuración y falta
// algo (primera vez), se arregla y se recarga sin reiniciar el servidor.
export function attachMap(inst: MinecraftInstance, dir: string): void {
  const fix = () => {
    if (!bluemapInstalled(dir)) return
    for (const kind of ['plugin', 'mod'] as const) {
      if (!fs.existsSync(configDir(dir, kind))) continue
      try {
        if (configureMap(dir, kind, inst.id)) {
          inst.log('[Panel] BlueMap configurado para verse en la pestaña Mundo; recargando el mapa…')
          inst.sendCommand('bluemap reload')
        }
      } catch { /* archivos ilegibles: se deja como está */ }
    }
  }
  inst.on('status', (s: string) => { if (s === 'online') fix() })
  // BlueMap crea sus archivos un poco después del "Done" y avisa que
  // falta aceptar la descarga: ahí se configura
  inst.on('console', (msg: { text: string }) => {
    if (msg.text.includes('BlueMap') && /accept the required file download|webserver.*(failed|could not)/i.test(msg.text)) setTimeout(fix, 500)
  })
}
