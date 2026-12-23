// =========================================================
// TAREAS PROGRAMADAS (Minecraft, Terraria, TeamSpeak y bots)
// ---------------------------------------------------------
// Cada fila de <juego>_schedules es un cron (min hora díaMes
// mes díaSemana) en la zona horaria MC_TIMEZONE que ejecuta:
//   backup   → backup programado + retención (conserva los N últimos)
//   restart  → avisa en el chat, apaga y vuelve a encender
//   stop     → avisa en el chat y apaga
//   start    → enciende si está apagado
//   command  → envía un comando a la consola
// =========================================================

import { inMaintenance } from '../utils/maintenance'
import { Cron } from 'croner'
import type { Pool } from 'pg'
import { MC_CONFIG } from '../config/minecraft'

export type ScheduleAction = 'backup' | 'restart' | 'stop' | 'start' | 'command'
export const SCHEDULE_ACTIONS: ScheduleAction[] = ['backup', 'restart', 'stop', 'start', 'command']

export interface ScheduleRow {
  id: number
  instance_id: number
  name: string
  cron: string
  action: ScheduleAction
  command: string | null
  scope: 'world' | 'full'
  keep: number
  warn_minutes: number
  only_if_online: boolean
  enabled: boolean
  last_run_at: string | null
  last_status: 'ok' | 'error' | 'skipped' | null
  last_message: string | null
  created_at: string
}

// Lo que el programador necesita de cada juego
export interface ScheduleTarget {
  table: 'minecraft_schedules' | 'terraria_schedules' | 'teamspeak_schedules' | 'bot_schedules'
  label: string
  // Acciones permitidas (TeamSpeak no tiene consola de comandos)
  actions?: ScheduleAction[]
  // Sin chat donde avisar (bots): reinicia/apaga sin cuenta regresiva
  noWarnings?: boolean
  inst(id: number): { status: string; isRunning: boolean; sendCommand(cmd: string): void }
  start(id: number): Promise<void>
  stop(id: number): Promise<void>
  restart(id: number): Promise<void>
}

export interface ScheduleBackups {
  create(id: number, opts: { scope: 'world' | 'full'; kind: 'scheduled'; scheduleId: number }): Promise<{ size_bytes: string }>
  prune(scheduleId: number, keep: number): Promise<number>
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// Valida una expresión cron; devuelve la próxima ejecución o lanza error
export function nextRunOf(expr: string): Date | null {
  const c = new Cron(expr, { timezone: MC_CONFIG.timezone, paused: true })
  const next = c.nextRun()
  c.stop()
  return next
}

export class ScheduleService {
  private jobs = new Map<number, Cron>()
  private running = new Set<number>()

  constructor(
    private db: Pool,
    private target: ScheduleTarget,
    private backups: ScheduleBackups,
    private logger: { info: (m: string) => void; error: (m: string) => void },
  ) {}

  async init(): Promise<void> {
    const { rows } = await this.db.query<ScheduleRow>(`SELECT * FROM ${this.target.table}`)
    for (const r of rows) this.arm(r)
    this.logger.info(`⏰ Tareas programadas de ${this.target.label}: ${this.jobs.size} activas (${MC_CONFIG.timezone})`)
  }

  stopAll(): void {
    for (const j of this.jobs.values()) j.stop()
    this.jobs.clear()
  }

  async list(instanceId: number): Promise<(ScheduleRow & { next_run: string | null })[]> {
    const { rows } = await this.db.query<ScheduleRow>(
      `SELECT * FROM ${this.target.table} WHERE instance_id = $1 ORDER BY id`, [instanceId],
    )
    return rows.map((r) => ({ ...r, next_run: this.jobs.get(r.id)?.nextRun()?.toISOString() ?? null }))
  }

  async get(id: number): Promise<ScheduleRow | null> {
    const { rows } = await this.db.query<ScheduleRow>(`SELECT * FROM ${this.target.table} WHERE id = $1`, [id])
    return rows[0] ?? null
  }

  async create(instanceId: number, data: Partial<ScheduleRow>): Promise<ScheduleRow> {
    const v = this.validate(data)
    const { rows } = await this.db.query<ScheduleRow>(
      `INSERT INTO ${this.target.table}
         (instance_id, name, cron, action, command, scope, keep, warn_minutes, only_if_online, enabled)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [instanceId, v.name, v.cron, v.action, v.command, v.scope, v.keep, v.warn_minutes, v.only_if_online, v.enabled],
    )
    this.arm(rows[0])
    return rows[0]
  }

  async update(id: number, data: Partial<ScheduleRow>): Promise<ScheduleRow> {
    const current = await this.get(id)
    if (!current) throw Object.assign(new Error('Tarea no encontrada'), { statusCode: 404 })
    const v = this.validate({ ...current, ...data })
    const { rows } = await this.db.query<ScheduleRow>(
      `UPDATE ${this.target.table} SET name=$1, cron=$2, action=$3, command=$4, scope=$5, keep=$6,
         warn_minutes=$7, only_if_online=$8, enabled=$9 WHERE id=$10 RETURNING *`,
      [v.name, v.cron, v.action, v.command, v.scope, v.keep, v.warn_minutes, v.only_if_online, v.enabled, id],
    )
    this.arm(rows[0])
    return rows[0]
  }

  async remove(id: number): Promise<void> {
    this.jobs.get(id)?.stop()
    this.jobs.delete(id)
    await this.db.query(`DELETE FROM ${this.target.table} WHERE id = $1`, [id])
  }

  // Ejecuta una tarea ya (botón "Ejecutar ahora")
  async runNow(id: number): Promise<void> {
    const row = await this.get(id)
    if (!row) throw Object.assign(new Error('Tarea no encontrada'), { statusCode: 404 })
    void this.execute(row)
  }

  private validate(d: Partial<ScheduleRow>) {
    const bad = (m: string) => Object.assign(new Error(m), { statusCode: 400 })
    const name = String(d.name ?? '').trim().slice(0, 100)
    if (!name) throw bad('Falta el nombre')
    const cron = String(d.cron ?? '').trim()
    if (cron.split(/\s+/).length !== 5) throw bad('El horario debe tener 5 campos: min hora díaMes mes díaSemana')
    try { nextRunOf(cron) } catch { throw bad(`Horario no válido: ${cron}`) }
    const action = d.action as ScheduleAction
    if (!(this.target.actions ?? SCHEDULE_ACTIONS).includes(action)) throw bad('Acción no válida')
    const command = action === 'command' ? String(d.command ?? '').trim().replace(/^\//, '') : null
    if (action === 'command' && !command) throw bad('Falta el comando')
    if (command && /[\r\n]/.test(command)) throw bad('El comando no puede tener saltos de línea')
    const keep = Math.min(100, Math.max(1, Number(d.keep ?? 7) || 7))
    const warn = Math.min(30, Math.max(0, Number(d.warn_minutes ?? 5) || 0))
    return {
      name, cron, action, command,
      scope: d.scope === 'full' ? 'full' : 'world',
      keep, warn_minutes: warn,
      only_if_online: !!d.only_if_online,
      enabled: d.enabled !== false,
    }
  }

  private arm(row: ScheduleRow): void {
    this.jobs.get(row.id)?.stop()
    this.jobs.delete(row.id)
    if (!row.enabled) return
    try {
      const job = new Cron(row.cron, { timezone: MC_CONFIG.timezone, protect: true }, async () => {
        const fresh = await this.get(row.id)
        // La instancia (y sus tareas, en cascada) pudo borrarse
        if (!fresh) { this.jobs.get(row.id)?.stop(); this.jobs.delete(row.id); return }
        if (fresh.enabled) await this.execute(fresh)
      })
      this.jobs.set(row.id, job)
    } catch (err) {
      this.logger.error(`Tarea #${row.id} con horario inválido "${row.cron}": ${(err as Error).message}`)
    }
  }

  private async finish(id: number, status: 'ok' | 'error' | 'skipped', message: string) {
    await this.db.query(
      `UPDATE ${this.target.table} SET last_run_at = NOW(), last_status = $1, last_message = $2 WHERE id = $3`,
      [status, message.slice(0, 500), id],
    ).catch(() => {})
  }

  // Avisos en el chat antes de reiniciar/apagar: a los N min, 1 min y 10 s
  private async countdown(instanceId: number, minutes: number, verb: string): Promise<void> {
    const inst = this.target.inst(instanceId)
    if (this.target.noWarnings || minutes <= 0 || inst.status !== 'online') return
    const say = (t: string) => inst.sendCommand(`say ${t}`)
    say(`El servidor se ${verb} en ${minutes} minuto${minutes === 1 ? '' : 's'}`)
    if (minutes > 1) {
      await sleep((minutes - 1) * 60_000)
      say(`El servidor se ${verb} en 1 minuto`)
    }
    await sleep(50_000)
    say(`El servidor se ${verb} en 10 segundos`)
    await sleep(10_000)
  }

  private async execute(row: ScheduleRow): Promise<void> {
    if (this.running.has(row.id)) return
    if (inMaintenance()) return await this.finish(row.id, 'skipped', 'Modo mantenimiento: tarea en pausa')
    this.running.add(row.id)
    try {
      const inst = this.target.inst(row.instance_id)
      const online = inst.status === 'online'

      switch (row.action) {
        case 'backup': {
          if (row.only_if_online && !online) return await this.finish(row.id, 'skipped', 'El servidor estaba apagado')
          const b = await this.backups.create(row.instance_id, { scope: row.scope, kind: 'scheduled', scheduleId: row.id })
          const pruned = await this.backups.prune(row.id, row.keep)
          const mb = (Number(b.size_bytes) / 1024 / 1024).toFixed(1)
          return await this.finish(row.id, 'ok', `Backup de ${mb} MB${pruned ? ` · ${pruned} antiguo(s) borrado(s)` : ''}`)
        }
        case 'restart': {
          if (!online) return await this.finish(row.id, 'skipped', 'El servidor estaba apagado')
          await this.countdown(row.instance_id, row.warn_minutes, 'reiniciará')
          await this.target.restart(row.instance_id)
          return await this.finish(row.id, 'ok', 'Reiniciado')
        }
        case 'stop': {
          if (!inst.isRunning) return await this.finish(row.id, 'skipped', 'Ya estaba apagado')
          await this.countdown(row.instance_id, row.warn_minutes, 'apagará')
          await this.target.stop(row.instance_id)
          return await this.finish(row.id, 'ok', 'Apagado')
        }
        case 'start': {
          if (inst.isRunning) return await this.finish(row.id, 'skipped', 'Ya estaba encendido')
          await this.target.start(row.instance_id)
          return await this.finish(row.id, 'ok', 'Encendido')
        }
        case 'command': {
          if (!online) return await this.finish(row.id, 'skipped', 'El servidor estaba apagado')
          inst.sendCommand(row.command ?? '')
          return await this.finish(row.id, 'ok', `/${row.command}`)
        }
      }
    } catch (err) {
      const msg = (err as Error).message
      this.logger.error(`Tarea de ${this.target.label} "${row.name}" (#${row.id}) falló: ${msg}`)
      await this.finish(row.id, 'error', msg)
    } finally {
      this.running.delete(row.id)
    }
  }
}
