// =========================================================
// BACKUPS DE BOTS — Copias .tar.gz de la carpeta del bot
// (o del repo completo si el bot está en una subcarpeta),
// con restauración y retención. Mismo formato y rutas que
// los backups de Minecraft, Terraria y TeamSpeak.
// ---------------------------------------------------------
//   world → archivos del bot + .env (sin dependencias ni .git)
//   full  → lo mismo + el historial git (.git)
// node_modules, .venv y cachés nunca se guardan: se vuelven a
// instalar solos al encender el bot.
// =========================================================

import fs from 'fs'
import path from 'path'
import type { Pool } from 'pg'
import { BOT_CONFIG } from '../config/bots'
import { runTar, listTar, type BackupKind, type BackupRow, type BackupScope } from '../minecraft/backups'
import { mirrorCopy, mirrorRemove, mirrorRemoveAll, mirrorStatus, resolveBackupFile, type MirrorStatus } from '../utils/backupMirror'
import type { BotManager } from './BotManager'

export type { BackupRow }

// Lo que se reinstala solo o no sirve en un backup (a cualquier profundidad)
export const BOT_EXCLUDES = ['node_modules', '.venv', 'venv', '__pycache__', '.cache', '.npm', '.pnpm-store']
// Lo que se conserva al restaurar (no viene en el backup)
const KEEP_ON_RESTORE = new Set(['node_modules', '.venv', 'venv'])

type LastResult = { op: 'backup' | 'restore'; ok: boolean; message: string; at: string }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export class BotBackupService {
  private busy = new Set<number>()
  private queued = new Set<number>()
  private last = new Map<number, LastResult>()

  constructor(private db: Pool, private bots: BotManager) {}

  dirFor(botId: number): string {
    return path.join(BOT_CONFIG.backupsDir, String(botId))
  }

  isBusy(botId: number): boolean {
    return this.busy.has(botId) || this.queued.has(botId)
  }

  lastResult(botId: number) {
    return this.last.get(botId) ?? null
  }

  runInBackground(botId: number, op: 'backup' | 'restore', fn: () => Promise<string>): void {
    if (this.isBusy(botId)) throw Object.assign(new Error('Ya hay un backup o restauración en curso'), { statusCode: 409 })
    this.last.delete(botId)
    this.queued.add(botId)
    fn()
      .finally(() => this.queued.delete(botId))
      .then((message) => this.last.set(botId, { op, ok: true, message, at: new Date().toISOString() }))
      .catch((err) => this.last.set(botId, { op, ok: false, message: (err as Error).message, at: new Date().toISOString() }))
  }

  async list(botId: number): Promise<BackupRow[]> {
    const { rows } = await this.db.query<BackupRow>(
      'SELECT * FROM bot_backups WHERE instance_id = $1 ORDER BY created_at DESC', [botId],
    )
    return rows
  }

  async get(backupId: number): Promise<BackupRow | null> {
    const { rows } = await this.db.query<BackupRow>('SELECT * FROM bot_backups WHERE id = $1', [backupId])
    return rows[0] ?? null
  }

  filePath(row: BackupRow): string {
    return resolveBackupFile('bots', row.instance_id, path.join(this.dirFor(row.instance_id), path.basename(row.file_name)))
  }

  diskInfo(): { freeBytes: number; totalBytes: number; mirror: MirrorStatus | null } | null {
    try {
      fs.mkdirSync(BOT_CONFIG.backupsDir, { recursive: true })
      const s = fs.statfsSync(BOT_CONFIG.backupsDir)
      return { freeBytes: s.bavail * s.bsize, totalBytes: s.blocks * s.bsize, mirror: mirrorStatus(BOT_CONFIG.backupsDir) }
    } catch {
      return null
    }
  }

  async create(botId: number, opts: {
    scope?: BackupScope; kind?: BackupKind; scheduleId?: number | null; note?: string | null
  } = {}): Promise<BackupRow> {
    if (!this.bots.getMeta(botId)) throw new Error('Bot no encontrado')
    if (this.busy.has(botId)) throw new Error('Ya hay un backup o restauración en curso')
    this.busy.add(botId)

    const scope = opts.scope ?? 'world'
    const kind = opts.kind ?? 'manual'
    const repoDir = this.bots.getRepoDir(botId)
    const outDir = this.dirFor(botId)
    fs.mkdirSync(outDir, { recursive: true })
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
    const fileName = `${stamp}_${scope}_${kind}.tar.gz`
    const outFile = path.join(outDir, fileName)

    try {
      if (!fs.existsSync(repoDir)) throw new Error('La carpeta del bot no existe')
      const entries = fs.readdirSync(repoDir).filter((e) => !BOT_EXCLUDES.includes(e) && (scope === 'full' || e !== '.git'))
      if (entries.length === 0) throw new Error('El bot no tiene archivos todavía')
      const excludes = BOT_EXCLUDES.map((e) => `--exclude=${e}`)
      await runTar(['-czf', outFile, '--warning=no-file-changed', ...excludes, '--', ...entries], repoDir)

      const size = fs.statSync(outFile).size
      const { rows } = await this.db.query<BackupRow>(
        `INSERT INTO bot_backups (instance_id, file_name, size_bytes, scope, kind, schedule_id, note)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
        [botId, fileName, size, scope, kind, opts.scheduleId ?? null, opts.note ?? null],
      )
      void mirrorCopy('bots', botId, outFile)
      this.bots.log(botId, `[Panel] Backup listo (${(size / 1024 / 1024).toFixed(1)} MB)`)
      return rows[0]
    } catch (err) {
      fs.rmSync(outFile, { force: true })
      throw err
    } finally {
      this.busy.delete(botId)
    }
  }

  // Restaura un backup con el bot apagado. Antes guarda lo actual como
  // backup "pre-restore". Las dependencias instaladas se conservan.
  async restore(backupId: number, opts: { safetyBackup?: boolean } = {}): Promise<void> {
    const b = await this.get(backupId)
    if (!b) throw new Error('Backup no encontrado')
    if (!this.bots.getMeta(b.instance_id)) throw new Error('Bot no encontrado')
    if (this.bots.isRunning(b.instance_id)) throw new Error('Apaga el bot antes de restaurar')
    const file = this.filePath(b)
    if (!fs.existsSync(file)) throw new Error('El archivo del backup ya no existe en el disco')

    const tops = await listTar(file)
    if (tops.some((t) => t === '..' || t.includes('..') || path.isAbsolute(t) || KEEP_ON_RESTORE.has(t))) {
      throw new Error('Backup con rutas no válidas')
    }

    if (opts.safetyBackup !== false) {
      try {
        await this.create(b.instance_id, { scope: b.scope, kind: 'pre-restore', note: `Antes de restaurar #${b.id}` })
      } catch (err) {
        if (!/no tiene archivos|no existe/.test((err as Error).message)) throw err
      }
    }

    if (this.busy.has(b.instance_id)) throw new Error('Ya hay un backup o restauración en curso')
    this.busy.add(b.instance_id)
    try {
      const repoDir = this.bots.getRepoDir(b.instance_id)
      fs.mkdirSync(repoDir, { recursive: true })
      // Se deja la carpeta igual que en el backup: se borra todo menos las
      // dependencias (y .git si el backup no lo trae).
      const hasGit = tops.includes('.git')
      for (const e of fs.readdirSync(repoDir)) {
        if (KEEP_ON_RESTORE.has(e) || (e === '.git' && !hasGit)) continue
        fs.rmSync(path.join(repoDir, e), { recursive: true, force: true })
      }
      await runTar(['-xzf', file, '--no-same-owner'], repoDir)
      this.bots.log(b.instance_id, `[Panel] Backup del ${new Date(b.created_at).toLocaleString('es-CL')} restaurado`)
    } finally {
      this.busy.delete(b.instance_id)
    }
  }

  async remove(backupId: number): Promise<void> {
    const b = await this.get(backupId)
    if (!b) return
    fs.rmSync(path.join(this.dirFor(b.instance_id), path.basename(b.file_name)), { force: true })
    mirrorRemove('bots', b.instance_id, b.file_name)
    await this.db.query('DELETE FROM bot_backups WHERE id = $1', [backupId])
  }

  async prune(scheduleId: number, keep: number): Promise<number> {
    const { rows } = await this.db.query<BackupRow>(
      `SELECT * FROM bot_backups WHERE schedule_id = $1 AND kind = 'scheduled'
       ORDER BY created_at DESC OFFSET $2`,
      [scheduleId, Math.max(1, keep)],
    )
    for (const r of rows) await this.remove(r.id)
    return rows.length
  }

  // Al borrar un bot: sus archivos y filas (no hay ON DELETE CASCADE)
  async removeAll(botId: number): Promise<void> {
    fs.rmSync(this.dirFor(botId), { recursive: true, force: true })
    mirrorRemoveAll('bots', botId)
    await this.db.query('DELETE FROM bot_backups WHERE instance_id = $1', [botId])
    await this.db.query('DELETE FROM bot_schedules WHERE instance_id = $1', [botId])
  }

  // Para el programador: espera a que el bot termine de apagarse
  async waitStopped(botId: number, timeoutMs = 15_000): Promise<void> {
    const end = Date.now() + timeoutMs
    while (this.bots.isRunning(botId) && Date.now() < end) await sleep(250)
  }
}
