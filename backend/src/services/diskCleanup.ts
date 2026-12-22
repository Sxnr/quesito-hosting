// =========================================================
// LIMPIEZA DE DISCO — "Liberar espacio" con un clic
// ---------------------------------------------------------
// Solo toca cosas que el panel puede volver a generar o que ya se
// dieron por perdidas: papeleras, temporales, logs viejos, informes de
// crasheo antiguos, lenguajes de bots que ningún bot usa y la caché de
// npm. Nunca borra mundos, backups, bases de datos ni archivos de sitios.
// =========================================================

import fs from 'fs'
import os from 'os'
import path from 'path'
import { MC_CONFIG } from '../config/minecraft'
import { TR_CONFIG } from '../config/terraria'
import { TS_CONFIG } from '../config/teamspeak'
import { WEB_MODULE_CONFIG } from '../config/webhosting'
import { LOGS_DIR } from '../utils/diskLog'
import { TMP_DIR, TRASH_DIR, sizeOf } from '../utils/fileManager'
import type { BotManager } from '../bots/BotManager'
import { RUNTIME_KINDS, type RuntimeKind } from '../bots/runtimes'

export type CleanupKey = 'trash' | 'tmp' | 'mc_logs' | 'crash_reports' | 'panel_logs' | 'runtimes' | 'npm_cache'

export interface CleanupCategory {
  key: CleanupKey
  label: string
  hint: string
  bytes: number
  count: number
  safe: boolean          // se marca sola en la pantalla
}

interface Target { path: string; bytes: number }

const DAY = 86400_000
const LABELS: Record<CleanupKey, { label: string; hint: string; safe: boolean }> = {
  trash:         { label: 'Papeleras', hint: 'Lo que se borró desde el gestor de archivos (se pierde la opción de recuperarlo)', safe: false },
  tmp:           { label: 'Subidas a medias', hint: 'Restos de subidas cortadas o descomprimidas a medias', safe: true },
  mc_logs:       { label: 'Logs viejos de Minecraft', hint: 'Los .log.gz de más de 7 días (el log actual se queda)', safe: true },
  crash_reports: { label: 'Informes de crasheo antiguos', hint: 'De más de 30 días', safe: true },
  panel_logs:    { label: 'Registros rotados del panel', hint: 'Copias viejas de los registros (.log.1, .log.2…): la búsqueda de registros verá menos historia', safe: true },
  runtimes:      { label: 'Lenguajes de bots sin usar', hint: 'Versiones descargadas (Node, Go…) que ningún bot tiene elegidas', safe: true },
  npm_cache:     { label: 'Caché de npm', hint: 'Se vuelve a llenar sola la próxima vez que se instale algo', safe: true },
}

function dirs(root: string): string[] {
  try { return fs.readdirSync(root).map(n => path.join(root, n)).filter(p => { try { return fs.statSync(p).isDirectory() } catch { return false } }) }
  catch { return [] }
}

/** Carpetas raíz de cada servidor/sitio (donde vive su papelera y sus temporales) */
export function serverBases(): string[] {
  const out = [
    ...dirs(MC_CONFIG.serversDir),
    ...dirs(TR_CONFIG.serversDir),
    ...dirs(TS_CONFIG.serversDir).map(d => path.join(d, 'server')),
    ...dirs(WEB_MODULE_CONFIG.baseDir),
  ]
  return [...new Set(out)].filter(d => fs.existsSync(d))
}

function filesIn(dir: string, test: (name: string, st: fs.Stats) => boolean): Target[] {
  const out: Target[] = []
  let names: string[] = []
  try { names = fs.readdirSync(dir) } catch { return out }
  for (const n of names) {
    const p = path.join(dir, n)
    try {
      const st = fs.lstatSync(p)
      if (test(n, st)) out.push({ path: p, bytes: st.isDirectory() ? sizeOf(p) : st.size })
    } catch { /* desapareció */ }
  }
  return out
}

export class DiskCleanup {
  constructor(private bots: BotManager | null) {}

  private targets(key: CleanupKey): Target[] {
    const now = Date.now()
    switch (key) {
      case 'trash':
        return serverBases().flatMap(b => filesIn(path.join(b, TRASH_DIR), () => true))
      case 'tmp':
        // Más de una hora: así no se corta una subida en curso
        return serverBases().flatMap(b => filesIn(path.join(b, TMP_DIR), (_n, st) => now - st.mtimeMs > 3600_000))
      case 'mc_logs':
        return dirs(MC_CONFIG.serversDir).flatMap(s => filesIn(path.join(s, 'logs'), (n, st) => /\.log\.gz$/.test(n) && now - st.mtimeMs > 7 * DAY))
      case 'crash_reports':
        return dirs(MC_CONFIG.serversDir).flatMap(s => filesIn(path.join(s, 'crash-reports'), (_n, st) => st.isFile() && now - st.mtimeMs > 30 * DAY))
      case 'panel_logs':
        return dirs(LOGS_DIR).flatMap(k => filesIn(k, (n, st) => st.isFile() && /\.log\.\d+$/.test(n)))
      case 'runtimes': {
        if (!this.bots) return []
        const used = new Set<string>()
        for (const b of this.bots.listBots()) {
          const r = this.bots.getMeta(b.id)?.runtime
          if (r?.kind && r.kind !== 'auto' && r.version) used.add(`${r.kind}/${r.version}`)
        }
        const out: Target[] = []
        for (const kind of [...RUNTIME_KINDS] as RuntimeKind[]) {
          for (const v of this.bots.runtimesStore.installed(kind)) {
            if (used.has(`${kind}/${v}`)) continue
            const p = path.join(this.bots.baseDir, '.runtimes', kind, v)
            out.push({ path: p, bytes: sizeOf(p) })
          }
        }
        return out
      }
      case 'npm_cache': {
        const p = path.join(os.homedir(), '.npm', '_cacache')
        return fs.existsSync(p) ? [{ path: p, bytes: sizeOf(p) }] : []
      }
    }
  }

  scan(): CleanupCategory[] {
    return (Object.keys(LABELS) as CleanupKey[]).map(key => {
      const t = this.targets(key)
      return { key, ...LABELS[key], bytes: t.reduce((n, x) => n + x.bytes, 0), count: t.length }
    })
  }

  run(keys: CleanupKey[]): { freed: number; removed: number; errors: string[] } {
    let freed = 0; let removed = 0
    const errors: string[] = []
    for (const key of keys) {
      if (!(key in LABELS)) continue
      for (const t of this.targets(key)) {
        try { fs.rmSync(t.path, { recursive: true, force: true }); freed += t.bytes; removed++ }
        catch (e) { if (errors.length < 5) errors.push(`${path.basename(t.path)}: ${(e as Error).message}`) }
      }
    }
    return { freed, removed, errors }
  }

  /** Lo que se hace solo cada día: vencer papeleras (7 días) y temporales */
  daily(): number {
    let freed = 0
    const limit = Date.now() - 7 * DAY
    for (const b of serverBases()) {
      for (const t of filesIn(path.join(b, TRASH_DIR), () => true)) {
        let at = 0
        try { at = new Date(JSON.parse(fs.readFileSync(path.join(t.path, 'meta.json'), 'utf8')).deletedAt).getTime() } catch { at = 0 }
        if (at < limit) { fs.rmSync(t.path, { recursive: true, force: true }); freed += t.bytes }
      }
    }
    return freed
  }
}
