// =========================================================
// BACKUPS DE TEAMSPEAK — Copias .tar.gz de los datos del servidor
// de voz: la base ts3server.sqlitedb (canales, grupos, permisos,
// usuarios registrados, baneos) y sus llaves; el completo suma los
// archivos subidos (iconos, avatares, archivos de canales).
// ---------------------------------------------------------
// Con el servidor encendido también se guarda un "snapshot" por
// ServerQuery (canales y permisos en texto) por si la base se
// copiara a medio escribir. Restaurar exige el servidor apagado.
// =========================================================

import fs from 'fs'
import path from 'path'
import type { Pool } from 'pg'
import { mirrorCopy, mirrorRemove, mirrorRemoveAll, mirrorStatus, resolveBackupFile, type MirrorStatus } from '../utils/backupMirror'
import { TS_CONFIG } from '../config/teamspeak'
import { runTar, listTar, type BackupKind, type BackupRow, type BackupScope } from '../minecraft/backups'
import type { TeamSpeakManager } from './TeamSpeakManager'

export type { BackupRow }

const SNAPSHOT = 'quesito-snapshot.txt'
// Rutas relativas a <carpeta>/server
const DATA = [
  'ts3server.sqlitedb', 'ts3server.sqlitedb-wal', 'ts3server.sqlitedb-shm',
  'licensekey.dat', 'serverkey.dat', 'ssh_host_rsa_key',
  'query_ip_allowlist.txt', 'query_ip_denylist.txt', SNAPSHOT,
]
const ENTRIES: Record<BackupScope, string[]> = {
  world: DATA,
  full: [...DATA, 'files'],
}

type LastResult = { op: 'backup' | 'restore'; ok: boolean; message: string; at: string }

export class TeamSpeakBackupService {
  private busy = new Set<number>()
  private queued = new Set<number>()
  private last = new Map<number, LastResult>()

  constructor(private db: Pool, private ts: TeamSpeakManager) {}

  dirFor(instanceId: number): string {
    return path.join(TS_CONFIG.backupsDir, String(instanceId))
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
      'SELECT * FROM teamspeak_backups WHERE instance_id = $1 ORDER BY created_at DESC', [instanceId],
    )
    return rows
  }

  async get(backupId: number): Promise<BackupRow | null> {
    const { rows } = await this.db.query<BackupRow>('SELECT * FROM teamspeak_backups WHERE id = $1', [backupId])
    return rows[0] ?? null
  }

  filePath(row: BackupRow): string {
    return resolveBackupFile('teamspeak', row.instance_id, path.join(this.dirFor(row.instance_id), path.basename(row.file_name)))
  }

  diskInfo(): { freeBytes: number; totalBytes: number; mirror: MirrorStatus | null } | null {
    try {
      fs.mkdirSync(TS_CONFIG.backupsDir, { recursive: true })
      const s = fs.statfsSync(TS_CONFIG.backupsDir)
      return { freeBytes: s.bavail * s.bsize, totalBytes: s.blocks * s.bsize, mirror: mirrorStatus(TS_CONFIG.backupsDir) }
    } catch {
      return null
    }
  }

  async create(instanceId: number, opts: {
    scope?: BackupScope; kind?: BackupKind; scheduleId?: number | null; note?: string | null
  } = {}): Promise<BackupRow> {
    const row = await this.ts.get(instanceId)
    if (!row) throw new Error('Servidor no encontrado')
    if (this.busy.has(instanceId)) throw new Error('Ya hay un backup o restauración en curso')
    this.busy.add(instanceId)

    const scope = opts.scope ?? 'world'
    const kind = opts.kind ?? 'manual'
    const serverDir = path.join(this.ts.dir(row), 'server')
    const outDir = this.dirFor(instanceId)
    fs.mkdirSync(outDir, { recursive: true })
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
    const fileName = `${stamp}_${scope}_${kind}.tar.gz`
    const outFile = path.join(outDir, fileName)
    const inst = this.ts.mem(instanceId)
    const snapshot = path.join(serverDir, SNAPSHOT)

    try {
      if (!fs.existsSync(path.join(serverDir, 'ts3server.sqlitedb'))) {
        throw new Error('Todavía no hay datos (enciende el servidor una vez)')
      }
      fs.rmSync(snapshot, { force: true })
      if (inst.status === 'online') {
        try {
          const text = await this.ts.snapshot(instanceId)
          fs.writeFileSync(snapshot, text, { mode: 0o600 })
        } catch (err) {
          inst.log(`[Panel] No se pudo sacar el snapshot por ServerQuery: ${(err as Error).message}`, 'WARN')
        }
      }
      const entries = ENTRIES[scope].filter((e) => fs.existsSync(path.join(serverDir, e)))
      await runTar(['-czf', outFile, '--warning=no-file-changed', '--', ...entries], serverDir)

      const size = fs.statSync(outFile).size
      const { rows } = await this.db.query<BackupRow>(
        `INSERT INTO teamspeak_backups (instance_id, file_name, size_bytes, scope, kind, schedule_id, note)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
        [instanceId, fileName, size, scope, kind, opts.scheduleId ?? null, opts.note ?? null],
      )
      void mirrorCopy('teamspeak', instanceId, outFile)
      inst.log(`[Panel] Backup listo (${(size / 1024 / 1024).toFixed(1)} MB)`)
      return rows[0]
    } catch (err) {
      fs.rmSync(outFile, { force: true })
      inst.log(`[Panel] Falló el backup: ${(err as Error).message}`, 'ERROR')
      throw err
    } finally {
      fs.rmSync(snapshot, { force: true })
      this.busy.delete(instanceId)
    }
  }

  // Restaura con el servidor apagado; antes guarda lo actual por si acaso
  async restore(backupId: number, opts: { safetyBackup?: boolean } = {}): Promise<void> {
    const b = await this.get(backupId)
    if (!b) throw new Error('Backup no encontrado')
    const row = await this.ts.get(b.instance_id)
    if (!row) throw new Error('Servidor no encontrado')
    const inst = this.ts.mem(b.instance_id)
    if (inst.isRunning) throw new Error('Apaga el servidor antes de restaurar')
    const file = this.filePath(b)
    if (!fs.existsSync(file)) throw new Error('El archivo del backup ya no existe en el disco')

    const tops = await listTar(file)
    const allowed = new Set(ENTRIES.full)
    if (tops.some((t) => !allowed.has(t))) throw new Error('El backup tiene archivos que no son de TeamSpeak')

    if (opts.safetyBackup !== false) {
      try {
        await this.create(b.instance_id, { scope: b.scope, kind: 'pre-restore', note: `Antes de restaurar #${b.id}` })
      } catch (err) {
        if (!/Todavía no hay datos/.test((err as Error).message)) throw err
      }
    }

    if (this.busy.has(b.instance_id)) throw new Error('Ya hay un backup o restauración en curso')
    this.busy.add(b.instance_id)
    try {
      const serverDir = path.join(this.ts.dir(row), 'server')
      // La base vieja (y su WAL) se quita siempre: si no, SQLite mezclaría ambas
      for (const t of new Set([...tops, 'ts3server.sqlitedb-wal', 'ts3server.sqlitedb-shm'])) {
        fs.rmSync(path.join(serverDir, t), { recursive: true, force: true })
      }
      await runTar(['-xzf', file, '--no-same-owner', `--exclude=${SNAPSHOT}`], serverDir)
      inst.log(`[Panel] Backup del ${new Date(b.created_at).toLocaleString('es-CL')} restaurado`)
    } finally {
      this.busy.delete(b.instance_id)
    }
  }

  async remove(backupId: number): Promise<void> {
    const b = await this.get(backupId)
    if (!b) return
    fs.rmSync(path.join(this.dirFor(b.instance_id), path.basename(b.file_name)), { force: true })
    mirrorRemove('teamspeak', b.instance_id, b.file_name)
    await this.db.query('DELETE FROM teamspeak_backups WHERE id = $1', [backupId])
  }

  async prune(scheduleId: number, keep: number): Promise<number> {
    const { rows } = await this.db.query<BackupRow>(
      `SELECT * FROM teamspeak_backups WHERE schedule_id = $1 AND kind = 'scheduled'
       ORDER BY created_at DESC OFFSET $2`,
      [scheduleId, Math.max(1, keep)],
    )
    for (const r of rows) await this.remove(r.id)
    return rows.length
  }

  removeAllFiles(instanceId: number): void {
    fs.rmSync(this.dirFor(instanceId), { recursive: true, force: true })
    mirrorRemoveAll('teamspeak', instanceId)
  }
}
