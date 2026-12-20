// =========================================================
// ESTABILIDAD DE LOS SERVIDORES DE MINECRAFT
// ---------------------------------------------------------
//  - Apagado por inactividad: sin jugadores por N minutos → se apaga.
//  - Encender al entrar: apagado, el panel escucha su puerto (wake.ts).
//  - Detector de crasheos: cada caída queda explicada (crashAnalyzer.ts).
//  - Arranque seguro: si no enciende 3 veces seguidas, se desactivan los
//    mods/plugins nuevos desde la última vez que encendió bien y se
//    vuelve a intentar.
//  - Backup antes de cambios: activable (apagado por defecto) para no
//    llenar el disco; se guardan solo los últimos 3.
// =========================================================

import fs from 'fs'
import path from 'path'
import type { Pool } from 'pg'
import { MC_CONFIG } from '../config/minecraft'
import type { MinecraftManager } from './MinecraftManager'
import type { MinecraftInstance } from './MinecraftInstance'
import type { BackupService, McBackupScope, BackupRow } from './backups'
import { analyzeCrash, latestCrashReport, listAddonJars, prettyName, type CrashAnalysis } from './crashAnalyzer'
import { WakeListener } from './wake'
import { pregenStates } from './pregen'
import { isProxy } from './proxy'

export const SAFE_START_AFTER = 3          // caídas seguidas al encender
export const KEEP_PRE_CHANGE = 3           // backups "antes de un cambio" que se guardan
export const IDLE_CHOICES = [0, 5, 10, 15, 30, 60, 120]
const TICK_MS = 20_000

export interface StabilitySettings {
  idle_shutdown_minutes: number
  wake_on_join: boolean
  safe_start: boolean
  backup_before_changes: boolean
}

export interface SafeMode {
  at: string
  reason: string
  disabled: Array<{ folder: 'mods' | 'plugins'; file: string }>
  worked?: boolean
}

interface Row extends StabilitySettings {
  id: number
  name: string
  version: string
  edition: string
  software: string
  folder_name: string
  ram_mb: number
  last_good_addons: string[] | null
  safe_mode: SafeMode | null
  event_active: boolean
}

export class StabilityError extends Error {
  constructor(message: string, public status = 400) { super(message) }
}

type Log = { info: (m: string) => void; error: (m: string) => void }

export class StabilityService {
  private emptySince = new Map<number, number>()
  private fails = new Map<number, number>()
  private pending = new Map<number, Promise<boolean>>()
  private wakers = new Map<number, { listener: WakeListener; port: number; host: string }>()
  private wakeErrors = new Map<number, string>()
  private wokeAt = new Map<number, number>()
  private idleStopped = new Set<number>()
  private timer: NodeJS.Timeout | null = null
  private ticking = false

  // Avisos hacia afuera (monitor/Discord)
  public onSafeStart: (id: number, name: string, files: string[]) => void = () => {}

  constructor(private db: Pool, private mc: MinecraftManager, private backups: BackupService, private log: Log) {}

  init(): void {
    for (const [id, inst] of this.mc.entries()) this.attach(id, inst)
    this.mc.onTracked = (id, inst) => this.attach(id, inst)
    this.mc.beforeStart = (id) => this.release(id)
    this.mc.crashHandled = (id) => this.pending.get(id) ?? Promise.resolve(false)
    this.mc.onDeleted = (id) => { void this.release(id); this.forget(id) }
    this.timer = setInterval(() => { void this.tick() }, TICK_MS)
    this.timer.unref()
    setTimeout(() => { void this.tick() }, 3000).unref()
  }

  async stopAll(): Promise<void> {
    if (this.timer) clearInterval(this.timer)
    await Promise.all([...this.wakers.keys()].map((id) => this.release(id)))
  }

  private forget(id: number) {
    this.emptySince.delete(id); this.fails.delete(id); this.pending.delete(id)
    this.wakeErrors.delete(id); this.wokeAt.delete(id); this.idleStopped.delete(id)
  }

  private dir(row: { folder_name: string }) {
    return path.join(MC_CONFIG.serversDir, row.folder_name)
  }

  private async row(id: number): Promise<Row | null> {
    const { rows } = await this.db.query<Row>(
      `SELECT i.*, EXISTS (SELECT 1 FROM minecraft_events e WHERE e.instance_id = i.id AND e.active_until > NOW()) AS event_active
       FROM minecraft_instances i WHERE i.id = $1`, [id])
    return rows[0] ?? null
  }

  // ── Enganche a cada instancia ─────────────────────────
  private attach(id: number, inst: MinecraftInstance) {
    inst.on('status', (s: string) => {
      if (s === 'online') void this.onOnline(id).catch((e) => this.log.error(`Estabilidad #${id}: ${(e as Error).message}`))
      if (s === 'starting') this.emptySince.delete(id)
    })
    inst.on('exited', (info: { code: number | null; signal: string | null; requested: boolean; reachedOnline: boolean; startedAt: number }) => {
      const crashed = !info.requested && (info.code !== 0 || !info.reachedOnline)
      this.emptySince.delete(id)
      if (crashed) {
        const p = this.onCrash(id, inst, info).catch((e) => {
          this.log.error(`Detector de crasheos #${id}: ${(e as Error).message}`)
          return false
        })
        this.pending.set(id, p)
        void p.finally(() => { if (this.pending.get(id) === p) this.pending.delete(id) })
      }
      // Vuelve a escuchar el puerto (si "encender al entrar" está activo)
      setTimeout(() => { void this.tick() }, 2500).unref()
    })
  }

  // Encendió bien: se olvidan las caídas y se anota qué mods/plugins había
  private async onOnline(id: number) {
    this.fails.delete(id)
    this.idleStopped.delete(id)
    const row = await this.row(id)
    if (!row) return
    const jars = listAddonJars(this.dir(row)).map((j) => `${j.folder}/${j.file}`)
    await this.db.query('UPDATE minecraft_instances SET last_good_addons = $2 WHERE id = $1', [id, JSON.stringify(jars)])
    if (row.safe_mode && !row.safe_mode.worked) {
      const names = row.safe_mode.disabled.map((d) => prettyName(d.file)).join(', ')
      await this.db.query('UPDATE minecraft_instances SET safe_mode = $2 WHERE id = $1', [id, JSON.stringify({ ...row.safe_mode, worked: true })])
      this.mc.getInstance_mem(id).log(`[Panel] Arranque seguro: encendió sin ${names}. Uno de ellos hacía que se cayera; míralo en la pestaña Estabilidad.`, 'WARN')
    }
  }

  // ── Detector de crasheos + arranque seguro ────────────
  private async onCrash(id: number, inst: MinecraftInstance,
    info: { code: number | null; signal: string | null; reachedOnline: boolean; startedAt: number }): Promise<boolean> {
    const row = await this.row(id)
    if (!row) return false
    const dir = this.dir(row)
    const report = latestCrashReport(dir, info.startedAt - 1000)
    const jars = listAddonJars(dir).map((j) => j.file)
    const a = analyzeCrash({
      // Solo lo de este arranque (la consola en memoria junta varios)
      lines: inst.consoleLog.filter((m) => Date.parse(m.timestamp) >= info.startedAt - 1000).slice(-400).map((m) => m.raw),
      crashReport: report?.text, crashReportName: report?.name,
      jars, ramMb: row.ram_mb, signal: info.signal,
    })
    await this.record(id, a, info.code ?? info.signal, !info.reachedOnline)
    inst.log(`[Panel] Detector de crasheos: ${a.title}. ${a.explanation}`, 'ERROR')
    for (const tip of a.advice.slice(0, 3)) inst.log(`[Panel]   → ${tip}`, 'WARN')

    if (info.reachedOnline) return false
    const fails = (this.fails.get(id) ?? 0) + 1
    this.fails.set(id, fails)
    if (fails < SAFE_START_AFTER || !row.safe_start || row.safe_mode) return false
    return this.safeStart(row, inst, a)
  }

  private async record(id: number, a: CrashAnalysis, code: number | string | null, duringStart: boolean) {
    await this.db.query(
      `INSERT INTO minecraft_crashes (instance_id, exit_code, during_start, kind, title, explanation, advice, culprit, culprit_file, excerpt, crash_report)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [id, code === null ? null : String(code).slice(0, 20), duringStart, a.kind, a.title, a.explanation, a.advice,
        a.culprit, a.culpritFile, a.excerpt.slice(0, 20), a.crashReport],
    )
    // Se guardan solo las 30 más nuevas por servidor
    await this.db.query(
      `DELETE FROM minecraft_crashes WHERE instance_id = $1 AND id NOT IN
       (SELECT id FROM minecraft_crashes WHERE instance_id = $1 ORDER BY created_at DESC LIMIT 30)`, [id])
  }

  // Qué se desactivaría: el culpable si se sabe, o lo nuevo desde que funcionó
  suspects(row: Pick<Row, 'folder_name' | 'last_good_addons'>, culpritFile: string | null) {
    const current = listAddonJars(this.dir(row))
    if (culpritFile) {
      const hit = current.find((j) => j.file === culpritFile)
      if (hit) return [hit]
    }
    if (!row.last_good_addons) return []
    const good = new Set(row.last_good_addons)
    return current.filter((j) => !good.has(`${j.folder}/${j.file}`))
  }

  private async safeStart(row: Row, inst: MinecraftInstance, a: CrashAnalysis): Promise<boolean> {
    const suspects = this.suspects(row, a.culpritFile)
    if (!suspects.length) {
      inst.log(`[Panel] No encendió ${SAFE_START_AFTER} veces seguidas. No hay mods ni plugins nuevos desde la última vez que funcionó, así que el arranque seguro no puede ayudar: revisa la pestaña Estabilidad.`, 'ERROR')
      return false
    }
    const disabled = this.disable(row, suspects)
    const mode: SafeMode = { at: new Date().toISOString(), reason: a.title, disabled }
    await this.db.query('UPDATE minecraft_instances SET safe_mode = $2 WHERE id = $1', [row.id, JSON.stringify(mode)])
    this.fails.delete(row.id)
    const names = disabled.map((d) => prettyName(d.file))
    inst.log(`[Panel] No encendió ${SAFE_START_AFTER} veces seguidas: arranque seguro sin ${names.join(', ')} (quedan desactivados, no borrados).`, 'WARN')
    this.onSafeStart(row.id, row.name, names)
    setTimeout(() => {
      this.mc.startInstance(row.id, { auto: true }).catch((err) =>
        inst.log(`[Panel] El arranque seguro no pudo encender: ${(err as Error).message}`, 'ERROR'))
    }, 3000).unref()
    return true
  }

  private disable(row: Row, list: Array<{ folder: 'mods' | 'plugins'; file: string }>) {
    const out: SafeMode['disabled'] = []
    for (const j of list) {
      const from = path.join(this.dir(row), j.folder, j.file)
      let to = `${from}.disabled`
      for (let n = 2; fs.existsSync(to); n++) to = `${from}.${n}.disabled`
      try { fs.renameSync(from, to); out.push({ folder: j.folder, file: path.basename(to) }) } catch { /* ya no está */ }
    }
    return out
  }

  // Vuelve a activar (o borra) lo que desactivó el arranque seguro
  async resolveSafeMode(id: number, action: 'enable' | 'delete' | 'keep', files?: string[]): Promise<SafeMode | null> {
    const row = await this.row(id)
    if (!row) throw new StabilityError('Servidor no encontrado', 404)
    const mode = row.safe_mode
    if (!mode) return null
    const pickAll = !files?.length
    const rest: SafeMode['disabled'] = []
    for (const d of mode.disabled) {
      if (!pickAll && !files!.includes(d.file)) { rest.push(d); continue }
      const p = path.join(this.dir(row), d.folder, path.basename(d.file))
      if (action === 'enable') {
        const target = p.replace(/(\.\d+)?\.disabled$/, '')
        if (fs.existsSync(target)) throw new StabilityError(`Ya existe ${path.basename(target)}: bórralo primero o borra la copia desactivada`, 409)
        try { fs.renameSync(p, target) } catch { /* ya no está */ }
      } else if (action === 'delete') {
        fs.rmSync(p, { force: true })
      }
    }
    const next = rest.length && action !== 'keep' ? { ...mode, disabled: rest } : null
    await this.db.query('UPDATE minecraft_instances SET safe_mode = $2 WHERE id = $1', [id, next ? JSON.stringify(next) : null])
    return next
  }

  // Arranque seguro a mano: sin lo nuevo desde la última vez que funcionó
  async manualSafeStart(id: number): Promise<string[]> {
    const row = await this.row(id)
    if (!row) throw new StabilityError('Servidor no encontrado', 404)
    if (row.safe_mode) throw new StabilityError('Ya hay cosas desactivadas por el arranque seguro: reactívalas o déjalas así primero', 409)
    const suspects = this.suspects(row, null)
    if (!suspects.length) throw new StabilityError(row.last_good_addons
      ? 'No hay mods ni plugins nuevos desde la última vez que encendió bien'
      : 'Todavía no se sabe con qué mods/plugins encendía bien (enciende al menos una vez)', 409)
    const disabled = this.disable(row, suspects)
    await this.db.query('UPDATE minecraft_instances SET safe_mode = $2 WHERE id = $1',
      [id, JSON.stringify({ at: new Date().toISOString(), reason: 'Arranque seguro a mano', disabled } satisfies SafeMode)])
    this.fails.delete(id)
    await this.mc.startInstance(id)
    return disabled.map((d) => prettyName(d.file))
  }

  // ── Historial de la consola ───────────────────────────
  private historyWrites = 0
  async recordCommand(id: number, user: { id?: number; username?: string } | null | undefined, command: string) {
    const cmd = command.trim().slice(0, 500)
    if (!cmd) return
    await this.db.query('INSERT INTO minecraft_console_history (instance_id, user_id, username, command) VALUES ($1, $2, $3, $4)',
      [id, user?.id ?? null, user?.username ?? null, cmd])
    if (++this.historyWrites % 50 === 0) {
      await this.db.query(`DELETE FROM minecraft_console_history h WHERE h.id < (
        SELECT id FROM minecraft_console_history WHERE instance_id = h.instance_id ORDER BY id DESC OFFSET 500 LIMIT 1)`)
    }
  }

  async history(id: number, q: string, limit: number) {
    const { rows } = await this.db.query(
      `SELECT id, username, command, created_at FROM minecraft_console_history
       WHERE instance_id = $1 AND ($2 = '' OR command ILIKE '%' || $2 || '%')
       ORDER BY id DESC LIMIT $3`, [id, q.slice(0, 100).replace(/[%_\\]/g, (c) => '\\' + c), limit])
    return rows
  }

  // ── Backup antes de cambios (opcional) ────────────────
  async preChange(id: number, scope: McBackupScope, note: string, force?: boolean): Promise<BackupRow | null> {
    if (force === false) return null
    if (force === undefined) {
      const { rows } = await this.db.query<{ backup_before_changes: boolean }>('SELECT backup_before_changes FROM minecraft_instances WHERE id = $1', [id])
      if (!rows[0]?.backup_before_changes) return null
    }
    let b: BackupRow
    try {
      b = await this.backups.create(id, { scope, kind: 'pre-change', note: note.slice(0, 200) })
    } catch (err) {
      // Nada que respaldar todavía (sin mundo / sin mods): se sigue
      if (/No existe el mundo|todavía no tiene/.test((err as Error).message)) return null
      throw err
    }
    const { rows: old } = await this.db.query<{ id: number }>(
      `SELECT id FROM minecraft_backups WHERE instance_id = $1 AND kind = 'pre-change' ORDER BY created_at DESC OFFSET $2`, [id, KEEP_PRE_CHANGE])
    for (const o of old) await this.backups.remove(o.id).catch(() => {})
    return b
  }

  // ── Ajustes ───────────────────────────────────────────
  async settings(id: number): Promise<StabilitySettings> {
    const row = await this.row(id)
    if (!row) throw new StabilityError('Servidor no encontrado', 404)
    return { idle_shutdown_minutes: row.idle_shutdown_minutes, wake_on_join: row.wake_on_join, safe_start: row.safe_start, backup_before_changes: row.backup_before_changes }
  }

  async update(id: number, patch: Partial<StabilitySettings>): Promise<StabilitySettings> {
    const cur = await this.settings(id)
    const next = { ...cur }
    if (patch.idle_shutdown_minutes !== undefined) {
      const m = Math.round(Number(patch.idle_shutdown_minutes))
      if (!Number.isFinite(m) || m < 0 || m > 24 * 60) throw new StabilityError('Los minutos deben ir entre 0 (apagado) y 1440')
      next.idle_shutdown_minutes = m
    }
    for (const k of ['wake_on_join', 'safe_start', 'backup_before_changes'] as const) {
      if (patch[k] !== undefined) next[k] = patch[k] === true
    }
    if (next.wake_on_join) {
      const row = await this.row(id)
      if (row && row.edition !== 'java') throw new StabilityError('Encender al entrar solo funciona en servidores Java')
    }
    await this.db.query(
      `UPDATE minecraft_instances SET idle_shutdown_minutes = $2, wake_on_join = $3, safe_start = $4, backup_before_changes = $5 WHERE id = $1`,
      [id, next.idle_shutdown_minutes, next.wake_on_join, next.safe_start, next.backup_before_changes])
    this.emptySince.delete(id)
    void this.tick()
    return next
  }

  async crashes(id: number, limit = 10) {
    const { rows } = await this.db.query(
      'SELECT * FROM minecraft_crashes WHERE instance_id = $1 ORDER BY created_at DESC LIMIT $2', [id, limit])
    return rows
  }

  async markSeen(id: number) {
    await this.db.query('UPDATE minecraft_crashes SET seen = TRUE WHERE instance_id = $1 AND NOT seen', [id])
  }

  async clearCrashes(id: number) {
    await this.db.query('DELETE FROM minecraft_crashes WHERE instance_id = $1', [id])
  }

  // Estado en vivo para la pestaña Estabilidad
  live(id: number) {
    const inst = this.mc.getInstance_mem(id)
    const since = this.emptySince.get(id)
    const w = this.wakers.get(id)
    return {
      status: inst.status,
      players: inst.playerCount,
      emptySince: since ? new Date(since).toISOString() : null,
      emptyMinutes: since ? Math.floor((Date.now() - since) / 60_000) : null,
      sleeping: inst.status === 'offline' && !!w,
      wakePort: w?.port ?? null,
      wakeError: this.wakeErrors.get(id) ?? null,
      idleStopped: this.idleStopped.has(id),
      failedStarts: this.fails.get(id) ?? 0,
    }
  }

  // Algo en curso que no se debe cortar (medir lag…): no se apaga por inactividad
  private holds = new Map<number, number>()
  hold(id: number) { this.holds.set(id, (this.holds.get(id) ?? 0) + 1) }
  unhold(id: number) {
    const n = (this.holds.get(id) ?? 1) - 1
    if (n > 0) this.holds.set(id, n); else this.holds.delete(id)
  }

  // ── Bucle: apagado por inactividad y puertos escuchando ──
  async tick(): Promise<void> {
    if (this.ticking) return
    this.ticking = true
    try {
      const { rows } = await this.db.query<Row>(
        `SELECT i.*, EXISTS (SELECT 1 FROM minecraft_events e WHERE e.instance_id = i.id AND e.active_until > NOW()) AS event_active
         FROM minecraft_instances i`)
      const seen = new Set<number>()
      for (const row of rows) {
        seen.add(row.id)
        let inst: MinecraftInstance
        try { inst = this.mc.getInstance_mem(row.id) } catch { continue }
        await this.idleCheck(row, inst)
        await this.wakeCheck(row, inst)
      }
      for (const id of [...this.wakers.keys()]) if (!seen.has(id)) await this.release(id)
    } catch (err) {
      this.log.error(`Estabilidad: ${(err as Error).message}`)
    } finally {
      this.ticking = false
    }
  }

  private async idleCheck(row: Row, inst: MinecraftInstance) {
    if (!row.idle_shutdown_minutes || inst.status !== 'online') { this.emptySince.delete(row.id); return }
    const busy = inst.playerCount > 0 || row.event_active || this.backups.isBusy(row.id) || this.holds.has(row.id)
      || pregenStates(row.id).some((p) => p.state === 'running')
    if (busy) { this.emptySince.delete(row.id); return }
    const since = this.emptySince.get(row.id)
    if (!since) { this.emptySince.set(row.id, Date.now()); return }
    if (Date.now() - since < row.idle_shutdown_minutes * 60_000) return
    this.emptySince.delete(row.id)
    this.idleStopped.add(row.id)
    inst.log(`[Panel] Nadie conectado por ${row.idle_shutdown_minutes} min: se apaga para ahorrar recursos.${row.wake_on_join ? ' Se enciende solo cuando alguien intente entrar.' : ''}`)
    this.log.info(`💤 Minecraft "${row.name}" apagado por inactividad`)
    await this.mc.stopInstance(row.id).catch((e) => inst.log(`[Panel] No se pudo apagar: ${(e as Error).message}`, 'ERROR'))
  }

  private bindOf(row: Row): { port: number; host: string } {
    const port = this.mc.configuredPort(row as never)
    let host = ''
    try {
      const props = fs.readFileSync(path.join(this.dir(row), 'server.properties'), 'utf8')
      host = props.match(/^server-ip[ \t]*=[ \t]*(\S*)[ \t]*$/m)?.[1] ?? ''
    } catch { /* sin archivo */ }
    return { port, host }
  }

  private async wakeCheck(row: Row, inst: MinecraftInstance) {
    const want = row.wake_on_join && row.edition === 'java' && inst.status === 'offline' && !this.pending.has(row.id)
      && (this.fails.get(row.id) ?? 0) < SAFE_START_AFTER
    const cur = this.wakers.get(row.id)
    if (!want) { if (cur) await this.release(row.id); return }
    const bind = this.bindOf(row)
    if (cur && cur.port === bind.port && cur.host === bind.host) return
    if (cur) await this.release(row.id)
    if (this.mc.routerPort === bind.port) return
    const listener = new WakeListener({
      motd: () => ({
        text: `§7[Dormido] §f${row.name.slice(0, 40)}\n§aEntra para encenderlo`,
        version: isProxy(row.software) ? 'Velocity' : row.version,
        favicon: this.favicon(row),
      }),
      onLogin: (name, ip) => this.wakeFromJoin(row, name, ip),
    })
    try {
      await listener.listen(bind.port, bind.host)
      this.wakers.set(row.id, { listener, ...bind })
      this.wakeErrors.delete(row.id)
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      const msg = code === 'EADDRINUSE' ? `El puerto ${bind.port} lo está usando otro programa` : (err as Error).message
      if (this.wakeErrors.get(row.id) !== msg) inst.log(`[Panel] Encender al entrar: no se pudo escuchar el puerto (${msg}).`, 'WARN')
      this.wakeErrors.set(row.id, msg)
    }
  }

  private favicon(row: Row): string | null {
    try {
      const b = fs.readFileSync(path.join(this.dir(row), 'server-icon.png'))
      return b.length < 64 * 1024 ? `data:image/png;base64,${b.toString('base64')}` : null
    } catch { return null }
  }

  // Lista blanca activa → solo esos jugadores despiertan el servidor
  private whitelisted(row: Row, name: string): boolean | null {
    try {
      const props = fs.readFileSync(path.join(this.dir(row), 'server.properties'), 'utf8')
      if (!/^white-list\s*=\s*true\s*$/m.test(props)) return null
      const list = JSON.parse(fs.readFileSync(path.join(this.dir(row), 'whitelist.json'), 'utf8')) as Array<{ name?: string }>
      return list.some((e) => e.name?.toLowerCase() === name.toLowerCase())
    } catch { return null }
  }

  private wakeFromJoin(row: Row, name: string, ip: string | null): string {
    const inst = this.mc.getInstance_mem(row.id)
    if (!name) return 'No se pudo leer tu nombre de jugador.'
    if (this.whitelisted(row, name) === false) return 'Este servidor está dormido y no estás en su lista blanca.'
    const last = this.wokeAt.get(row.id) ?? 0
    if (Date.now() - last < 90_000) return 'El servidor se está encendiendo: vuelve a entrar en unos segundos.'
    this.wokeAt.set(row.id, Date.now())
    inst.log(`[Panel] ${name}${ip ? ` (${ip})` : ''} quiso entrar: se enciende el servidor.`)
    this.log.info(`⏰ Minecraft "${row.name}" despertado por ${name}`)
    // Se espera a que el mensaje llegue antes de soltar el puerto
    setTimeout(() => {
      this.mc.startInstance(row.id).catch((err) => {
        this.wokeAt.delete(row.id)
        inst.log(`[Panel] No se pudo encender al entrar ${name}: ${(err as Error).message}`, 'ERROR')
        void this.tick()
      })
    }, 400).unref()
    return 'Encendiendo el servidor... vuelve a entrar en unos 30 segundos.'
  }

  async release(id: number): Promise<void> {
    const w = this.wakers.get(id)
    if (!w) return
    this.wakers.delete(id)
    await w.listener.close()
  }
}
