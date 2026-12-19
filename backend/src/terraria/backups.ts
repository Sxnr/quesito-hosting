// =========================================================
// BACKUPS DE TERRARIA — Copias .tar.gz de los mundos (o del
// servidor completo: mundos + serverconfig + TShock), con
// restauración y retención. Mismo formato que los de Minecraft.
// ---------------------------------------------------------
// En caliente se manda "save" y se espera a que Terraria
// termine de escribir el .wld antes de empaquetar.
// =========================================================

import fs from 'fs'
import path from 'path'
import type { Pool } from 'pg'
import { mirrorCopy, mirrorRemove, mirrorRemoveAll, mirrorStatus, resolveBackupFile, type MirrorStatus } from '../utils/backupMirror'
import { TR_CONFIG } from '../config/terraria'
import { runTar, listTar, type BackupKind, type BackupRow, type BackupScope } from '../minecraft/backups'
import type { TerrariaManager } from './TerrariaManager'

export type { BackupRow }

// Qué se guarda según el alcance (rutas relativas a la carpeta del servidor)
const ENTRIES: Record<BackupScope, string[]> = {
  world: ['worlds'],
  full: ['worlds', 'tshock', 'serverconfig.txt'],
}
// Dentro de tshock/ no vale la pena guardar logs ni volcados de errores
const FULL_EXCLUDES = ['tshock/logs', 'tshock/crashes']

type LastResult = { op: 'backup' | 'restore'; ok: boolean; message: string; at: string }

export class TerrariaBackupService {
  private busy = new Set<number>()
  private queued = new Set<number>()
  private last = new Map<number, LastResult>()

  constructor(private db: Pool, private tr: TerrariaManager) {}

  dirFor(instanceId: number): string {
    return path.join(TR_CONFIG.backupsDir, String(instanceId))
  }

  isBusy(instanceId: number): boolean {
    return this.busy.has(instanceId) || this.queued.has(instanceId)
  }

  lastResult(instanceId: number) {
    return this.last.get(instanceId) ?? null
  }

  runInBackground(instanceId: number, op: 'backup' | 'restore', fn: () => Promise<string>): void {
    if (this.isBusy(instanceId)) throw Object.assign(new Error('Ya hay un backup o restauración en curso'), { statusCode: 409 })
    this.last.delete(instanceId)
    this.queued.add(instanceId)
    fn()
      .finally(() => this.queued.delete(instanceId))
      .then((message) => this.last.set(instanceId, { op, ok: true, message, at: new Date().toISOString() }))
      .catch((err) => this.last.set(instanceId, { op, ok: false, message: (err as Error).message, at: new Date().toISOString() }))
  }

  async list(instanceId: number): Promise<BackupRow[]> {
    const { rows } = await this.db.query<BackupRow>(
      'SELECT * FROM terraria_backups WHERE instance_id = $1 ORDER BY created_at DESC', [instanceId],
    )
    return rows
  }

  async get(backupId: number): Promise<BackupRow | null> {
    const { rows } = await this.db.query<BackupRow>('SELECT * FROM terraria_backups WHERE id = $1', [backupId])
    return rows[0] ?? null
  }

  filePath(row: BackupRow): string {
    return resolveBackupFile('terraria', row.instance_id, path.join(this.dirFor(row.instance_id), path.basename(row.file_name)))
  }

  diskInfo(): { freeBytes: number; totalBytes: number; mirror: MirrorStatus | null } | null {
    try {
      fs.mkdirSync(TR_CONFIG.backupsDir, { recursive: true })
      const s = fs.statfsSync(TR_CONFIG.backupsDir)
      return { freeBytes: s.bavail * s.bsize, totalBytes: s.blocks * s.bsize, mirror: mirrorStatus(TR_CONFIG.backupsDir) }
    } catch {
      return null
    }
  }

  async create(instanceId: number, opts: {
    scope?: BackupScope; kind?: BackupKind; scheduleId?: number | null; note?: string | null
  } = {}): Promise<BackupRow> {
    const row = await this.tr.get(instanceId)
    if (!row) throw new Error('Servidor no encontrado')
    if (this.busy.has(instanceId)) throw new Error('Ya hay un backup o restauración en curso')
    this.busy.add(instanceId)

    const scope = opts.scope ?? 'world'
    const kind = opts.kind ?? 'manual'
    const serverDir = this.tr.dir(row)
    const outDir = this.dirFor(instanceId)
    fs.mkdirSync(outDir, { recursive: true })
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
    const fileName = `${stamp}_${scope}_${kind}.tar.gz`
    const outFile = path.join(outDir, fileName)

    const inst = this.tr.mem(instanceId)
    const live = inst.status === 'online'

    try {
      const worlds = path.join(serverDir, 'worlds')
      if (!fs.existsSync(worlds) || !fs.readdirSync(worlds).some((f) => f.endsWith('.wld'))) {
        throw new Error('No hay mundos todavía (arranca el servidor una vez)')
      }
      const entries = ENTRIES[scope].filter((e) => fs.existsSync(path.join(serverDir, e)))

      if (live) {
        inst.log(`[Panel] Creando backup (${scope === 'world' ? 'mundos' : 'completo'})...`)
        // Vanilla termina con "Backing up world file"; TShock con "World saved"
        const saved = inst.waitForLine(/Backing up world file|World saved/i, 60_000)
        inst.sendCommand('save')
        if (!(await saved)) inst.log('[Panel] No se confirmó el guardado; el backup puede no tener lo último', 'WARN')
        else await new Promise((r) => setTimeout(r, 500))
      }

      const excludes = scope === 'full' ? FULL_EXCLUDES.map((e) => `--exclude=./${e}`).concat(FULL_EXCLUDES.map((e) => `--exclude=${e}`)) : []
      await runTar(['-czf', outFile, '--warning=no-file-changed', ...excludes, '--', ...entries], serverDir)

      const size = fs.statSync(outFile).size
      const { rows } = await this.db.query<BackupRow>(
        `INSERT INTO terraria_backups (instance_id, file_name, size_bytes, scope, kind, schedule_id, note)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
        [instanceId, fileName, size, scope, kind, opts.scheduleId ?? null, opts.note ?? null],
      )
      void mirrorCopy('terraria', instanceId, outFile)
      if (live) inst.log(`[Panel] Backup listo (${(size / 1024 / 1024).toFixed(1)} MB)`)
      return rows[0]
    } catch (err) {
      fs.rmSync(outFile, { force: true })
      if (live) inst.log(`[Panel] Falló el backup: ${(err as Error).message}`, 'ERROR')
      throw err
    } finally {
      this.busy.delete(instanceId)
    }
  }

  // Restaura un backup con el servidor apagado; antes guarda lo actual
  // como backup "pre-restore" por si acaso.
  async restore(backupId: number, opts: { safetyBackup?: boolean } = {}): Promise<void> {
    const b = await this.get(backupId)
    if (!b) throw new Error('Backup no encontrado')
    const row = await this.tr.get(b.instance_id)
    if (!row) throw new Error('Servidor no encontrado')
    const inst = this.tr.mem(b.instance_id)
    if (inst.isRunning) throw new Error('Apaga el servidor antes de restaurar')
    const file = this.filePath(b)
    if (!fs.existsSync(file)) throw new Error('El archivo del backup ya no existe en el disco')

    const tops = await listTar(file)
    const allowed = new Set(ENTRIES.full)
    if (tops.some((t) => !allowed.has(t))) throw new Error('El backup tiene archivos que no son de Terraria')

    if (opts.safetyBackup !== false) {
      try {
        await this.create(b.instance_id, { scope: b.scope, kind: 'pre-restore', note: `Antes de restaurar #${b.id}` })
      } catch (err) {
        if (!/No hay mundos/.test((err as Error).message)) throw err
      }
    }

    if (this.busy.has(b.instance_id)) throw new Error('Ya hay un backup o restauración en curso')
    this.busy.add(b.instance_id)
    try {
      const serverDir = this.tr.dir(row)
      // Se conservan los logs de TShock aunque el backup traiga tshock/
      for (const t of tops) {
        const target = path.join(serverDir, t)
        if (t === 'tshock' && fs.existsSync(target)) {
          for (const e of fs.readdirSync(target)) {
            if (e !== 'logs' && e !== 'crashes') fs.rmSync(path.join(target, e), { recursive: true, force: true })
          }
        } else {
          fs.rmSync(target, { recursive: true, force: true })
        }
      }
      await runTar(['-xzf', file, '--no-same-owner'], serverDir)
      inst.log(`[Panel] Backup del ${new Date(b.created_at).toLocaleString('es-CL')} restaurado`)
    } finally {
      this.busy.delete(b.instance_id)
    }
  }

  async remove(backupId: number): Promise<void> {
    const b = await this.get(backupId)
    if (!b) return
    fs.rmSync(path.join(this.dirFor(b.instance_id), path.basename(b.file_name)), { force: true })
    mirrorRemove('terraria', b.instance_id, b.file_name)
    await this.db.query('DELETE FROM terraria_backups WHERE id = $1', [backupId])
  }

  async prune(scheduleId: number, keep: number): Promise<number> {
    const { rows } = await this.db.query<BackupRow>(
      `SELECT * FROM terraria_backups WHERE schedule_id = $1 AND kind = 'scheduled'
       ORDER BY created_at DESC OFFSET $2`,
      [scheduleId, Math.max(1, keep)],
    )
    for (const r of rows) await this.remove(r.id)
    return rows.length
  }

  removeAllFiles(instanceId: number): void {
    fs.rmSync(this.dirFor(instanceId), { recursive: true, force: true })
    mirrorRemoveAll('terraria', instanceId)
  }
}
