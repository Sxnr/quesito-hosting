// =========================================================
// COPIA DE LOS BACKUPS EN OTRO DISCO (opcional)
// ---------------------------------------------------------
// Con BACKUP_MIRROR_DIR (p. ej. un disco USB montado en
// /mnt/respaldo) cada backup nuevo de Minecraft, Terraria,
// TeamSpeak o bots se copia también ahí:
//   <BACKUP_MIRROR_DIR>/<juego>/<id>/<archivo>.tar.gz
// La retención es la misma: al borrar un backup (a mano o por
// la tarea programada) se borra también su copia. Si el
// archivo original se pierde, restaurar y descargar usan la
// copia del otro disco.
// =========================================================

import fs from 'fs'
import path from 'path'

export type MirrorGame = 'minecraft' | 'terraria' | 'teamspeak' | 'bots'

export interface MirrorStatus {
  dir: string
  ok: boolean                  // la carpeta existe y se puede escribir
  sameDisk: boolean | null     // true = está en el mismo disco que los backups (no protege de un disco muerto)
  freeBytes: number | null
  totalBytes: number | null
  last: { at: string; ok: boolean; message: string } | null
}

let last: MirrorStatus['last'] = null

// Avisos para la verificación y la copia fuera de casa (services/backupGuard)
export interface BackupHooks {
  created?: (game: MirrorGame, instanceId: number, file: string) => void
  removed?: (game: MirrorGame, instanceId: number, fileName: string) => void
  removedAll?: (game: MirrorGame, instanceId: number) => void
}
let hooks: BackupHooks = {}
export function setBackupHooks(h: BackupHooks): void { hooks = h }
const safely = (fn: () => void) => { try { fn() } catch (e) { console.error('[backups]', (e as Error).message) } }

export function mirrorDir(): string {
  const d = (process.env.BACKUP_MIRROR_DIR ?? '').trim()
  return d ? path.resolve(d) : ''
}

// Nombre de archivo seguro (sin carpetas)
function clean(fileName: string): string {
  const b = path.basename(fileName)
  if (!b || b === '.' || b === '..') throw new Error('Nombre de backup no válido')
  return b
}

export function mirrorPath(game: MirrorGame, instanceId: number, fileName: string): string | null {
  const root = mirrorDir()
  if (!root || !Number.isInteger(instanceId)) return null
  return path.join(root, game, String(instanceId), clean(fileName))
}

// Copia un backup recién creado al otro disco. Nunca lanza: si el disco
// no está montado o se llena, el backup principal sigue siendo válido y
// el error queda visible en la pestaña Backups.
export async function mirrorCopy(game: MirrorGame, instanceId: number, src: string): Promise<boolean> {
  safely(() => hooks.created?.(game, instanceId, src))
  const dest = mirrorPath(game, instanceId, src)
  if (!dest) return false
  const tmp = `${dest}.part`
  try {
    const root = mirrorDir()
    // Si el disco no está montado no se crea la carpeta raíz: así no se
    // llena por error el disco del sistema con las copias.
    if (!fs.existsSync(root)) throw new Error(`No existe ${root} (¿el disco está montado?)`)
    await fs.promises.mkdir(path.dirname(dest), { recursive: true })
    await fs.promises.copyFile(src, tmp)
    await fs.promises.rename(tmp, dest)
    last = { at: new Date().toISOString(), ok: true, message: `Copiado ${path.basename(src)}` }
    return true
  } catch (err) {
    await fs.promises.rm(tmp, { force: true }).catch(() => {})
    last = { at: new Date().toISOString(), ok: false, message: `No se pudo copiar al otro disco: ${(err as Error).message}` }
    console.error(`[backups] ${last.message}`)
    return false
  }
}

export function mirrorRemove(game: MirrorGame, instanceId: number, fileName: string): void {
  safely(() => hooks.removed?.(game, instanceId, path.basename(fileName)))
  const p = mirrorPath(game, instanceId, fileName)
  if (p) fs.rmSync(p, { force: true })
}

export function mirrorRemoveAll(game: MirrorGame, instanceId: number): void {
  safely(() => hooks.removedAll?.(game, instanceId))
  const root = mirrorDir()
  if (!root || !Number.isInteger(instanceId)) return
  fs.rmSync(path.join(root, game, String(instanceId)), { recursive: true, force: true })
}

// Archivo a usar para restaurar/descargar: el original o, si se perdió,
// la copia del otro disco.
export function resolveBackupFile(game: MirrorGame, instanceId: number, primary: string): string {
  if (fs.existsSync(primary)) return primary
  const m = mirrorPath(game, instanceId, primary)
  return m && fs.existsSync(m) ? m : primary
}

export function mirrorStatus(backupsDir?: string): MirrorStatus | null {
  const dir = mirrorDir()
  if (!dir) return null
  let ok = false
  let freeBytes: number | null = null
  let totalBytes: number | null = null
  let sameDisk: boolean | null = null
  try {
    fs.accessSync(dir, fs.constants.W_OK)
    ok = true
    const s = fs.statfsSync(dir)
    freeBytes = s.bavail * s.bsize
    totalBytes = s.blocks * s.bsize
    if (backupsDir && fs.existsSync(backupsDir)) sameDisk = fs.statSync(dir).dev === fs.statSync(backupsDir).dev
  } catch { /* no montado o sin permiso */ }
  return { dir, ok, sameDisk, freeBytes, totalBytes, last }
}

// Al arrancar: copia al otro disco los backups que todavía no estén ahí
// (por ejemplo los que se hicieron antes de configurar BACKUP_MIRROR_DIR
// o mientras el disco estaba desconectado). No borra nada.
export async function mirrorCatchUp(dirs: Record<MirrorGame, string>): Promise<number> {
  const root = mirrorDir()
  if (!root || !fs.existsSync(root)) return 0
  let copied = 0
  for (const [game, base] of Object.entries(dirs) as [MirrorGame, string][]) {
    let ids: string[] = []
    try { ids = fs.readdirSync(base).filter((d) => /^\d+$/.test(d)) } catch { continue }
    for (const id of ids) {
      let files: string[] = []
      try { files = fs.readdirSync(path.join(base, id)).filter((f) => f.endsWith('.tar.gz')) } catch { continue }
      for (const f of files) {
        const dest = mirrorPath(game, Number(id), f)
        if (dest && !fs.existsSync(dest) && (await mirrorCopy(game, Number(id), path.join(base, id, f)))) copied++
      }
    }
  }
  return copied
}
