// =========================================================
// BACKUPS SEGUROS — Verificación y copia fuera de casa
// ---------------------------------------------------------
// • Verificación: al crear un backup se guarda su huella (sha256) y se
//   prueba que el .tar.gz se pueda leer entero. Cada semana se vuelven a
//   revisar todos: si uno se dañó (disco con sectores malos, archivo
//   cambiado) llega un aviso.
// • Fuera de casa (opcional): con rclone, cada backup nuevo se sube a
//   Google Drive, Dropbox o cualquier remoto de rclone. Al borrar un
//   backup (a mano o por la retención) se borra también allá.
//   La cuenta se conecta pegando el token de `rclone authorize`.
// =========================================================

import fs from 'fs'
import os from 'os'
import path from 'path'
import crypto from 'crypto'
import { spawn } from 'child_process'
import type { Pool } from 'pg'
import { encrypt, decrypt } from '../utils/secretBox'
import { listTar } from '../minecraft/backups'
import { resolveBackupFile, setBackupHooks, type MirrorGame } from '../utils/backupMirror'

export const BACKUP_TABLE: Record<MirrorGame, string> = {
  minecraft: 'minecraft_backups', terraria: 'terraria_backups', teamspeak: 'teamspeak_backups', bots: 'bot_backups',
}
const INSTANCE_TABLE: Record<MirrorGame, { table: string; label: string }> = {
  minecraft: { table: 'minecraft_instances', label: 'Minecraft' },
  terraria: { table: 'terraria_instances', label: 'Terraria' },
  teamspeak: { table: 'teamspeak_instances', label: 'TeamSpeak' },
  bots: { table: '', label: 'Bot' },
}
const REVERIFY_DAYS = 7
const CHECK_EVERY_MS = 6 * 3600_000
const MAX_PER_ROUND = 40

export type OffsiteProvider = 'drive' | 'dropbox' | 'custom'
export interface OffsiteConfig {
  enabled: boolean
  provider: OffsiteProvider
  folder: string
  bwlimit: string | null
  secret: string            // cifrado: token JSON o sección de config de rclone
  connectedAt: string
}
export interface OffsiteStatus {
  rclone: string | null     // versión, o null si no está instalado
  configured: boolean
  enabled: boolean
  provider: OffsiteProvider | null
  folder: string | null
  bwlimit: string | null
  connectedAt: string | null
  queue: number
  uploading: string | null
  last: { at: string; ok: boolean; message: string } | null
}

export const FOLDER = /^(?!.*(?:^|\/)\.{1,2}(?:\/|$))[\w .-]{1,60}(\/[\w .-]{1,60}){0,3}$/
export const BWLIMIT = /^\d{1,5}(\.\d{1,2})?[KMG]?$/i

/** Arma la config de rclone (formato INI) para el remoto "quesito" */
export function rcloneConfig(provider: OffsiteProvider, secret: string): string {
  if (provider === 'custom') {
    // Se aceptan solo líneas "clave = valor" (la primera sección se renombra a [quesito])
    const lines = secret.split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('#') && !l.startsWith(';'))
    const body: string[] = []
    let sections = 0
    for (const l of lines) {
      if (/^\[.+\]$/.test(l)) { if (++sections > 1) break; continue }
      if (!/^[a-z_][a-z0-9_]*\s*=\s*.*$/i.test(l)) throw Object.assign(new Error(`Línea no válida en la config: ${l.slice(0, 40)}`), { statusCode: 400 })
      body.push(l)
    }
    if (!body.some(l => /^type\s*=/.test(l))) throw Object.assign(new Error('Falta "type = …" en la config de rclone'), { statusCode: 400 })
    return `[quesito]\n${body.join('\n')}\n`
  }
  const token = parseToken(secret)
  const extra = provider === 'drive' ? 'scope = drive.file\n' : ''
  return `[quesito]\ntype = ${provider}\n${extra}token = ${token}\n`
}

/** Acepta lo que imprime `rclone authorize` (con o sin las flechas) y devuelve el JSON del token */
export function parseToken(raw: string): string {
  const m = raw.match(/\{[\s\S]*\}/)
  if (!m) throw Object.assign(new Error('No encontré el token: pega todo lo que imprimió rclone authorize (empieza con { y termina con })'), { statusCode: 400 })
  let obj: Record<string, unknown>
  try { obj = JSON.parse(m[0]) } catch { throw Object.assign(new Error('El token no es JSON válido: cópialo completo'), { statusCode: 400 }) }
  if (typeof obj.access_token !== 'string' && typeof obj.refresh_token !== 'string') {
    throw Object.assign(new Error('Ese JSON no parece un token de rclone (falta access_token)'), { statusCode: 400 })
  }
  return JSON.stringify(obj)
}

export function sha256File(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256')
    fs.createReadStream(file).on('data', d => h.update(d)).on('error', reject).on('end', () => resolve(h.digest('hex')))
  })
}

interface Notify { (level: 'alert' | 'info', message: string): void }

export class BackupGuard {
  private timer: NodeJS.Timeout | null = null
  private queue: { game: MirrorGame; id: number; file: string }[] = []
  private uploading: string | null = null
  private last: OffsiteStatus['last'] = null
  private rcloneVersion: string | null | undefined
  notify: Notify = () => {}

  constructor(private db: Pool, private dirs: Record<MirrorGame, string>) {}

  start() {
    setBackupHooks({
      created: (game, id, file) => { void this.onCreated(game, id, file) },
      removed: (game, id, fileName) => { void this.remoteDelete(`${game}/${id}/${fileName}`, false) },
      removedAll: (game, id) => { void this.remoteDelete(`${game}/${id}`, true) },
    })
    // Primera revisión a los 10 minutos de encender; después cada 6 horas
    const first = setTimeout(() => { void this.reverifyRound() }, 10 * 60_000)
    first.unref()
    this.timer = setInterval(() => { void this.reverifyRound() }, CHECK_EVERY_MS)
    this.timer.unref()
  }

  stop() { if (this.timer) clearInterval(this.timer) }

  // ── Verificación ────────────────────────────────────────
  private async rowByFile(game: MirrorGame, id: number, fileName: string) {
    // El hook llega justo después del INSERT; por si acaso se reintenta un poco
    for (let i = 0; i < 5; i++) {
      const { rows } = await this.db.query(`SELECT id FROM ${BACKUP_TABLE[game]} WHERE instance_id = $1 AND file_name = $2`, [id, fileName])
      if (rows[0]) return rows[0].id as number
      await new Promise(r => setTimeout(r, 400))
    }
    return null
  }

  private async onCreated(game: MirrorGame, id: number, file: string) {
    const rowId = await this.rowByFile(game, id, path.basename(file)).catch(() => null)
    if (rowId) await this.verify(game, rowId, { first: true }).catch(() => {})
    if ((await this.config())?.enabled) this.enqueue(game, id, file)
  }

  /** Verifica un backup: lee el .tar.gz entero y compara su huella con la guardada */
  async verify(game: MirrorGame, backupId: number, opts: { first?: boolean } = {}): Promise<{ ok: boolean; message: string }> {
    const table = BACKUP_TABLE[game]
    const { rows } = await this.db.query(`SELECT * FROM ${table} WHERE id = $1`, [backupId])
    const b = rows[0]
    if (!b) throw Object.assign(new Error('Backup no encontrado'), { statusCode: 404 })
    const file = resolveBackupFile(game, b.instance_id, path.join(this.dirs[game], String(b.instance_id), b.file_name))
    let ok = false
    let message: string
    let sha: string | null = b.sha256
    try {
      if (!fs.existsSync(file)) throw new Error('El archivo ya no está en el disco')
      const now = await sha256File(file)
      if (sha && sha !== now) throw new Error('El archivo cambió desde que se hizo el backup (puede estar dañado)')
      sha = sha ?? now
      const tops = await listTar(file)
      if (!tops.length) throw new Error('El backup está vacío')
      ok = true
      message = `Se puede leer entero (${tops.length} carpeta${tops.length === 1 ? '' : 's'}/archivo${tops.length === 1 ? '' : 's'} principales)`
    } catch (e) {
      message = (e as Error).message
    }
    await this.db.query(
      `UPDATE ${table} SET sha256 = $2, verified_at = NOW(), verify_ok = $3, verify_msg = $4 WHERE id = $1`,
      [backupId, sha, ok, message])
    if (!ok && !opts.first) {
      const name = await this.instanceName(game, b.instance_id)
      this.notify('alert', `El backup **${b.file_name}** de ${INSTANCE_TABLE[game].label} **${name}** no pasó la verificación: ${message}`)
    }
    return { ok, message }
  }

  private async instanceName(game: MirrorGame, id: number): Promise<string> {
    const t = INSTANCE_TABLE[game].table
    if (!t) return `#${id}`
    try { const { rows } = await this.db.query(`SELECT name FROM ${t} WHERE id = $1`, [id]); return rows[0]?.name ?? `#${id}` }
    catch { return `#${id}` }
  }

  /** Revisa los backups que no se verifican hace más de una semana */
  async reverifyRound(): Promise<{ checked: number; bad: number }> {
    let checked = 0; let bad = 0
    for (const game of Object.keys(BACKUP_TABLE) as MirrorGame[]) {
      const { rows } = await this.db.query(
        `SELECT id FROM ${BACKUP_TABLE[game]} WHERE verified_at IS NULL OR verified_at < NOW() - INTERVAL '${REVERIFY_DAYS} days'
          ORDER BY verified_at NULLS FIRST LIMIT ${MAX_PER_ROUND}`).catch(() => ({ rows: [] as { id: number }[] }))
      for (const r of rows) {
        if (checked >= MAX_PER_ROUND) break
        const res = await this.verify(game, r.id).catch(() => null)
        checked++
        if (res && !res.ok) bad++
      }
    }
    return { checked, bad }
  }

  /** Resumen para la pantalla de ajustes */
  async summary() {
    const out: { total: number; ok: number; bad: number; pending: number; lastAt: string | null } = { total: 0, ok: 0, bad: 0, pending: 0, lastAt: null }
    for (const t of Object.values(BACKUP_TABLE)) {
      const { rows } = await this.db.query(
        `SELECT count(*)::int total, count(*) FILTER (WHERE verify_ok)::int ok, count(*) FILTER (WHERE verify_ok = false)::int bad,
                count(*) FILTER (WHERE verified_at IS NULL)::int pending, max(verified_at) last FROM ${t}`).catch(() => ({ rows: [] as never[] }))
      const r = rows[0] as { total: number; ok: number; bad: number; pending: number; last: Date | null } | undefined
      if (!r) continue
      out.total += r.total; out.ok += r.ok; out.bad += r.bad; out.pending += r.pending
      if (r.last && (!out.lastAt || r.last.toISOString() > out.lastAt)) out.lastAt = r.last.toISOString()
    }
    return out
  }

  // ── Fuera de casa (rclone) ──────────────────────────────
  async config(): Promise<OffsiteConfig | null> {
    const { rows } = await this.db.query(`SELECT value FROM panel_kv WHERE key = 'offsite'`).catch(() => ({ rows: [] as { value: OffsiteConfig }[] }))
    return rows[0]?.value ?? null
  }

  async rclone(): Promise<string | null> {
    if (this.rcloneVersion !== undefined) return this.rcloneVersion
    const r = await this.run(['version'], null, 10_000).catch(() => null)
    this.rcloneVersion = r && r.code === 0 ? (r.out.match(/rclone v?([\d.]+)/)?.[1] ?? 'instalado') : null
    return this.rcloneVersion
  }

  async status(): Promise<OffsiteStatus> {
    const c = await this.config()
    return {
      rclone: await this.rclone(), configured: !!c, enabled: !!c?.enabled, provider: c?.provider ?? null,
      folder: c?.folder ?? null, bwlimit: c?.bwlimit ?? null, connectedAt: c?.connectedAt ?? null,
      queue: this.queue.length, uploading: this.uploading, last: this.last,
    }
  }

  async save(input: { provider?: OffsiteProvider; secret?: string; folder?: string; bwlimit?: string | null; enabled?: boolean }) {
    const cur = await this.config()
    const provider = input.provider ?? cur?.provider
    if (!provider || !['drive', 'dropbox', 'custom'].includes(provider)) throw Object.assign(new Error('Elige dónde guardar'), { statusCode: 400 })
    const folder = (input.folder ?? cur?.folder ?? 'Quesito Hosting').trim().replace(/^\/+|\/+$/g, '')
    if (!FOLDER.test(folder)) throw Object.assign(new Error('Nombre de carpeta no válido'), { statusCode: 400 })
    const bw = input.bwlimit === undefined ? cur?.bwlimit ?? null : (input.bwlimit?.trim() || null)
    if (bw && !BWLIMIT.test(bw)) throw Object.assign(new Error('Límite no válido: por ejemplo 2M (2 MB/s) o 500K'), { statusCode: 400 })
    let secret = cur?.secret
    if (input.secret?.trim()) {
      rcloneConfig(provider, input.secret) // valida
      secret = encrypt(input.secret.trim())
    } else if (!secret || (cur && cur.provider !== provider)) {
      throw Object.assign(new Error(provider === 'custom' ? 'Pega la config de rclone' : 'Pega el token de rclone authorize'), { statusCode: 400 })
    }
    const next: OffsiteConfig = {
      enabled: input.enabled ?? cur?.enabled ?? true, provider, folder, bwlimit: bw, secret: secret!,
      connectedAt: input.secret?.trim() ? new Date().toISOString() : (cur?.connectedAt ?? new Date().toISOString()),
    }
    await this.db.query(
      `INSERT INTO panel_kv (key, value) VALUES ('offsite', $1) ON CONFLICT (key) DO UPDATE SET value = $1, updated_at = NOW()`, [next])
  }

  async disconnect() {
    await this.db.query(`DELETE FROM panel_kv WHERE key = 'offsite'`)
    this.queue = []
  }

  /** rclone con una config temporal (0600) que se borra al terminar */
  private async run(args: string[], cfg: OffsiteConfig | null, timeout = 60_000): Promise<{ code: number; out: string; err: string }> {
    let dir: string | null = null
    const env: NodeJS.ProcessEnv = { ...process.env }
    if (cfg) {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quesito-rclone-'))
      const conf = path.join(dir, 'rclone.conf')
      fs.writeFileSync(conf, rcloneConfig(cfg.provider, decrypt(cfg.secret)), { mode: 0o600 })
      env.RCLONE_CONFIG = conf
    }
    try {
      return await new Promise((resolve, reject) => {
        const p = spawn(process.env.RCLONE_BIN || 'rclone', args, { env, stdio: ['ignore', 'pipe', 'pipe'] })
        let out = ''; let err = ''
        const t = setTimeout(() => p.kill('SIGTERM'), timeout)
        p.stdout.on('data', d => { if (out.length < 1e6) out += d })
        p.stderr.on('data', d => { if (err.length < 64e3) err += d })
        p.on('error', e => { clearTimeout(t); reject(e) })
        p.on('close', code => { clearTimeout(t); resolve({ code: code ?? -1, out, err }) })
      })
    } finally {
      if (dir) fs.rmSync(dir, { recursive: true, force: true })
    }
  }

  private remote(cfg: OffsiteConfig, sub = '') { return `quesito:${cfg.folder}${sub ? '/' + sub : ''}` }

  private rcloneError(r: { err: string; code: number }): string {
    const lines = r.err.split('\n').map(l => l.replace(/^\d{4}\/\d\d\/\d\d \d\d:\d\d:\d\d\s+(ERROR|NOTICE|INFO)\s*:\s*/, '').trim()).filter(Boolean)
    const msg = lines.filter(l => !/^Failed to /i.test(l) || lines.length === 1).slice(-2).join(' · ') || `rclone terminó con código ${r.code}`
    if (/invalid_grant|token.*expired|unauthorized|401/i.test(msg)) return 'La cuenta se desconectó o el token venció: vuelve a pegar uno nuevo de rclone authorize'
    return msg.slice(0, 400)
  }

  /** Prueba: crea la carpeta y la lista */
  async test(): Promise<{ ok: boolean; message: string }> {
    if (!(await this.rclone())) return { ok: false, message: 'rclone no está instalado en el servidor' }
    const cfg = await this.config()
    if (!cfg) return { ok: false, message: 'Primero conecta una cuenta' }
    const mk = await this.run(['mkdir', this.remote(cfg)], cfg)
    if (mk.code !== 0) return { ok: false, message: this.rcloneError(mk) }
    const ls = await this.run(['size', '--json', this.remote(cfg)], cfg)
    if (ls.code !== 0) return { ok: false, message: this.rcloneError(ls) }
    try {
      const j = JSON.parse(ls.out) as { count: number; bytes: number }
      return { ok: true, message: `Conectado. En «${cfg.folder}» hay ${j.count} archivo${j.count === 1 ? '' : 's'} (${(j.bytes / 1024 / 1024).toFixed(1)} MB).` }
    } catch { return { ok: true, message: 'Conectado.' } }
  }

  private enqueue(game: MirrorGame, id: number, file: string) {
    if (this.queue.some(q => q.file === file)) return
    this.queue.push({ game, id, file })
    void this.drain()
  }

  private async drain() {
    if (this.uploading) return
    while (this.queue.length) {
      const job = this.queue.shift()!
      const cfg = await this.config()
      if (!cfg?.enabled) { this.queue = []; break }
      this.uploading = path.basename(job.file)
      try {
        if (!fs.existsSync(job.file)) continue
        const args = ['copyto', job.file, this.remote(cfg, `${job.game}/${job.id}/${path.basename(job.file)}`), '--retries', '3']
        if (cfg.bwlimit) args.push('--bwlimit', cfg.bwlimit)
        const r = await this.run(args, cfg, 6 * 3600_000)
        if (r.code !== 0) throw new Error(this.rcloneError(r))
        await this.db.query(`UPDATE ${BACKUP_TABLE[job.game]} SET offsite_at = NOW() WHERE instance_id = $1 AND file_name = $2`,
          [job.id, path.basename(job.file)]).catch(() => {})
        this.last = { at: new Date().toISOString(), ok: true, message: `Subido ${path.basename(job.file)}` }
      } catch (e) {
        this.last = { at: new Date().toISOString(), ok: false, message: `No se pudo subir ${path.basename(job.file)}: ${(e as Error).message}` }
        this.notify('alert', `La copia fuera de casa falló: ${(e as Error).message}`)
      } finally {
        this.uploading = null
      }
    }
  }

  private async remoteDelete(sub: string, dir: boolean) {
    const cfg = await this.config().catch(() => null)
    if (!cfg?.enabled || !(await this.rclone())) return
    await this.run([dir ? 'purge' : 'deletefile', this.remote(cfg, sub)], cfg).catch(() => null)
  }

  /** Sube los backups que todavía no están fuera de casa */
  async syncMissing(): Promise<number> {
    const cfg = await this.config()
    if (!cfg?.enabled) throw Object.assign(new Error('La copia fuera de casa está apagada'), { statusCode: 400 })
    if (!(await this.rclone())) throw Object.assign(new Error('rclone no está instalado en el servidor'), { statusCode: 400 })
    let n = 0
    for (const game of Object.keys(BACKUP_TABLE) as MirrorGame[]) {
      const { rows } = await this.db.query(`SELECT instance_id, file_name FROM ${BACKUP_TABLE[game]} WHERE offsite_at IS NULL ORDER BY created_at`)
      for (const r of rows) {
        const file = resolveBackupFile(game, r.instance_id, path.join(this.dirs[game], String(r.instance_id), r.file_name))
        if (fs.existsSync(file)) { this.enqueue(game, r.instance_id, file); n++ }
      }
    }
    return n
  }
}
