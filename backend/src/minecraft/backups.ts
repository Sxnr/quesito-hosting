// =========================================================
// BACKUPS DE MINECRAFT — Copias .tar.gz del mundo o del
// servidor completo, con restauración y retención.
// ---------------------------------------------------------
// Si el servidor está encendido se hace "en caliente":
//   save-off → save-all flush → (espera "Saved the game") → tar → save-on
// así el mundo no queda a medio escribir dentro del backup.
// =========================================================

import fs from 'fs'
import path from 'path'
import { spawn } from 'child_process'
import type { Pool } from 'pg'
import { mirrorCopy, mirrorRemove, mirrorRemoveAll, mirrorStatus, resolveBackupFile, type MirrorStatus } from '../utils/backupMirror'
import { MC_CONFIG } from '../config/minecraft'
import type { MinecraftManager } from './MinecraftManager'

export type BackupScope = 'world' | 'full'
// Minecraft además respalda solo mods/plugins
export type McBackupScope = BackupScope | 'addons'

// Carpetas de mods/plugins y su configuración (backup liviano antes de tocarlos)
export const ADDON_DIRS = ['mods', 'plugins', 'config', 'defaultconfigs', 'kubejs']
// Datos pesados que se regeneran solos (mapas renderizados, perfiles)
const ADDON_EXCLUDES = ['plugins/.paper-remapped', 'plugins/LuckPerms/libs', 'plugins/BlueMap/web/maps', 'bluemap/web/maps', 'plugins/dynmap/web/tiles', 'plugins/spark/tmp*', 'plugins/spark/*.sparkprofile', 'config/spark/tmp*']
export type BackupKind = 'manual' | 'scheduled' | 'pre-restore' | 'pre-change'

export interface BackupRow {
  id: number
  instance_id: number
  file_name: string
  size_bytes: string // BIGINT llega como string desde pg
  scope: BackupScope
  kind: BackupKind
  schedule_id: number | null
  note: string | null
  created_at: string
}

// Carpetas que no tiene sentido guardar en un backup "completo"
const FULL_EXCLUDES = new Set([
  '.qh-tmp', '.qh-trash', '.qh-versions', // carpetas internas del panel (temporales, papelera, versiones)
  'logs', 'crash-reports', 'cache', '.cache', 'debug', '.fabric', 'libraries',
  'versions', 'bundler', '.mixin.out',
])

export function runTar(args: string[], cwd: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn('tar', args, { cwd, stdio: ['ignore', 'ignore', 'pipe'] })
    let err = ''
    p.stderr.on('data', (d) => { err += d.toString() })
    p.on('error', reject)
    p.on('close', (code) => {
      // tar devuelve 1 si un archivo cambió mientras se leía (normal en caliente)
      if (code === 0 || code === 1) resolve()
      else reject(new Error(`tar terminó con código ${code}: ${err.trim().slice(-300)}`))
    })
  })
}

export function listTar(file: string): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const p = spawn('tar', ['-tzf', file], { stdio: ['ignore', 'pipe', 'pipe'] })
    const tops = new Set<string>()
    let buf = ''
    p.stdout.on('data', (d) => {
      buf += d.toString()
      const lines = buf.split('\n')
      buf = lines.pop() ?? ''
      for (const l of lines) {
        const top = l.replace(/^\.\//, '').split('/')[0]
        if (top) tops.add(top)
      }
    })
    p.on('error', reject)
    p.on('close', (code) => {
      if (buf) { const top = buf.replace(/^\.\//, '').split('/')[0]; if (top) tops.add(top) }
      code === 0 ? resolve([...tops]) : reject(new Error('El backup está dañado (tar no pudo leerlo)'))
    })
  })
}

function readLevelName(dir: string): string {
  try {
    const m = fs.readFileSync(path.join(dir, 'server.properties'), 'utf8').match(/^level-name=(.*)$/m)
    const name = m?.[1]?.trim()
    if (name && !name.includes('/') && !name.includes('..')) return name
  } catch { /* sin server.properties */ }
  return 'world'
}

export class BackupService {
  private busy = new Set<number>() // instancias con un backup/restore en curso
  private queued = new Set<number>() // operaciones lanzadas en segundo plano
  // Resultado de la última operación lanzada en segundo plano, por instancia
  private last = new Map<number, { op: 'backup' | 'restore'; ok: boolean; message: string; at: string }>()

  lastResult(instanceId: number) {
    return this.last.get(instanceId) ?? null
  }

  // Lanza una operación sin esperarla (Cloudflare corta las peticiones a
  // los 100 s y un mundo grande puede tardar más). El panel consulta el
  // estado con GET /backups (busy + last).
  runInBackground(instanceId: number, op: 'backup' | 'restore', fn: () => Promise<string>): void {
    if (this.isBusy(instanceId)) throw Object.assign(new Error('Ya hay un backup o restauración en curso'), { statusCode: 409 })
    this.last.delete(instanceId)
    this.queued.add(instanceId)
    fn()
      .finally(() => this.queued.delete(instanceId))
      .then((message) => this.last.set(instanceId, { op, ok: true, message, at: new Date().toISOString() }))
      .catch((err) => this.last.set(instanceId, { op, ok: false, message: (err as Error).message, at: new Date().toISOString() }))
  }

  constructor(private db: Pool, private mc: MinecraftManager) {}

  dirFor(instanceId: number): string {
    return path.join(MC_CONFIG.backupsDir, String(instanceId))
  }

  isBusy(instanceId: number): boolean {
    return this.busy.has(instanceId) || this.queued.has(instanceId)
  }

  async list(instanceId: number): Promise<BackupRow[]> {
    const { rows } = await this.db.query<BackupRow>(
      'SELECT * FROM minecraft_backups WHERE instance_id = $1 ORDER BY created_at DESC',
      [instanceId],
    )
    return rows
  }

  async get(backupId: number): Promise<BackupRow | null> {
    const { rows } = await this.db.query<BackupRow>('SELECT * FROM minecraft_backups WHERE id = $1', [backupId])
    return rows[0] ?? null
  }

  filePath(row: BackupRow): string {
    return resolveBackupFile('minecraft', row.instance_id, path.join(this.dirFor(row.instance_id), path.basename(row.file_name)))
  }

  // Espacio libre en el disco de los backups
  diskInfo(): { freeBytes: number; totalBytes: number; mirror: MirrorStatus | null } | null {
    try {
      fs.mkdirSync(MC_CONFIG.backupsDir, { recursive: true })
      const s = fs.statfsSync(MC_CONFIG.backupsDir)
      return { freeBytes: s.bavail * s.bsize, totalBytes: s.blocks * s.bsize, mirror: mirrorStatus(MC_CONFIG.backupsDir) }
    } catch {
      return null
    }
  }

  async create(instanceId: number, opts: {
    scope?: McBackupScope; kind?: BackupKind; scheduleId?: number | null; note?: string | null
  } = {}): Promise<BackupRow> {
    const row = await this.mc.getInstance(instanceId)
    if (!row) throw new Error('Instancia no encontrada')
    if (this.busy.has(instanceId)) throw new Error('Ya hay un backup o restauración en curso')
    this.busy.add(instanceId)

    const scope = opts.scope ?? 'world'
    const kind = opts.kind ?? 'manual'
    const serverDir = path.join(MC_CONFIG.serversDir, row.folder_name)
    const outDir = this.dirFor(instanceId)
    fs.mkdirSync(outDir, { recursive: true })
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
    const fileName = `${stamp}_${scope}_${kind}.tar.gz`
    const outFile = path.join(outDir, fileName)

    const instance = this.mc.getInstance_mem(instanceId)
    const live = instance.status === 'online'

    try {
      let entries: string[]
      if (scope === 'world') {
        const level = readLevelName(serverDir)
        // Vanilla/Forge guardan todo en <level>/; Paper/Spigot separan las dimensiones
        entries = [level, `${level}_nether`, `${level}_the_end`]
          .filter((e) => fs.existsSync(path.join(serverDir, e)))
        if (entries.length === 0) throw new Error(`No existe el mundo "${level}" todavía (arranca el servidor una vez)`)
      } else if (scope === 'addons') {
        entries = ADDON_DIRS.filter((e) => fs.existsSync(path.join(serverDir, e)))
        if (entries.length === 0) throw new Error('Este servidor todavía no tiene mods ni plugins')
      } else {
        entries = fs.readdirSync(serverDir).filter((e) => !FULL_EXCLUDES.has(e))
      }

      if (live) {
        instance.log(`[Panel] Creando backup (${scope === 'world' ? 'mundo' : scope === 'addons' ? 'mods y plugins' : 'completo'})...`)
        instance.sendCommand('save-off')
        const saved = instance.waitForLine(/Saved the (game|world)|All dimensions are saved/i, 60_000)
        instance.sendCommand('save-all flush')
        if (!(await saved)) instance.log('[Panel] No se confirmó el guardado; el backup puede tener cambios recientes a medias', 'WARN')
      }

      try {
        const excludes = scope === 'addons' ? ADDON_EXCLUDES.map((e) => `--exclude=${e}`) : []
        await runTar(['-czf', outFile, '--warning=no-file-changed', ...excludes, '--', ...entries], serverDir)
      } finally {
        if (live) instance.sendCommand('save-on')
      }

      const size = fs.statSync(outFile).size
      const { rows } = await this.db.query<BackupRow>(
        `INSERT INTO minecraft_backups (instance_id, file_name, size_bytes, scope, kind, schedule_id, note)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
        [instanceId, fileName, size, scope, kind, opts.scheduleId ?? null, opts.note ?? null],
      )
      void mirrorCopy('minecraft', instanceId, outFile)
      if (live) instance.log(`[Panel] Backup listo (${(size / 1024 / 1024).toFixed(1)} MB)`)
      return rows[0]
    } catch (err) {
      fs.rmSync(outFile, { force: true })
      if (live) instance.log(`[Panel] Falló el backup: ${(err as Error).message}`, 'ERROR')
      throw err
    } finally {
      this.busy.delete(instanceId)
    }
  }

  // Restaura un backup. El servidor debe estar apagado. Antes se guarda
  // automáticamente lo actual como backup "pre-restore" (por si acaso).
  async restore(backupId: number, opts: { safetyBackup?: boolean } = {}): Promise<void> {
    const b = await this.get(backupId)
    if (!b) throw new Error('Backup no encontrado')
    const row = await this.mc.getInstance(b.instance_id)
    if (!row) throw new Error('Instancia no encontrada')
    const instance = this.mc.getInstance_mem(b.instance_id)
    if (instance.isRunning) throw new Error('Apaga el servidor antes de restaurar')
    const file = this.filePath(b)
    if (!fs.existsSync(file)) throw new Error('El archivo del backup ya no existe en el disco')

    const tops = await listTar(file)
    if (tops.some((t) => t === '..' || t.includes('..'))) throw new Error('Backup con rutas no válidas')

    if (opts.safetyBackup !== false) {
      try {
        await this.create(b.instance_id, { scope: b.scope, kind: 'pre-restore', note: `Antes de restaurar #${b.id}` })
      } catch (err) {
        // Sin mundo que respaldar (servidor recién creado): se sigue igual
        if (!/No existe el mundo/.test((err as Error).message)) throw err
      }
    }

    if (this.busy.has(b.instance_id)) throw new Error('Ya hay un backup o restauración en curso')
    this.busy.add(b.instance_id)
    try {
      const serverDir = path.join(MC_CONFIG.serversDir, row.folder_name)
      for (const t of tops) fs.rmSync(path.join(serverDir, t), { recursive: true, force: true })
      await runTar(['-xzf', file, '--no-same-owner'], serverDir)
      instance.log(`[Panel] Backup del ${new Date(b.created_at).toLocaleString('es-CL')} restaurado`)
    } finally {
      this.busy.delete(b.instance_id)
    }
  }

  async remove(backupId: number): Promise<void> {
    const b = await this.get(backupId)
    if (!b) return
    fs.rmSync(path.join(this.dirFor(b.instance_id), path.basename(b.file_name)), { force: true })
    mirrorRemove('minecraft', b.instance_id, b.file_name)
    await this.db.query('DELETE FROM minecraft_backups WHERE id = $1', [backupId])
  }

  // Deja solo los `keep` backups más nuevos de una tarea programada
  async prune(scheduleId: number, keep: number): Promise<number> {
    const { rows } = await this.db.query<BackupRow>(
      `SELECT * FROM minecraft_backups WHERE schedule_id = $1 AND kind = 'scheduled'
       ORDER BY created_at DESC OFFSET $2`,
      [scheduleId, Math.max(1, keep)],
    )
    for (const r of rows) await this.remove(r.id)
    return rows.length
  }

  // Al borrar una instancia: borra también sus archivos de backup
  removeAllFiles(instanceId: number): void {
    fs.rmSync(this.dirFor(instanceId), { recursive: true, force: true })
    mirrorRemoveAll('minecraft', instanceId)
  }
}
