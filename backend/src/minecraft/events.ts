// =========================================================
// EVENTOS PROGRAMADOS de Minecraft
// ---------------------------------------------------------
// "Todos los viernes a las 21:00, una hora de lluvia de diamantes".
//   remind  → N minutos antes: aviso en el chat (y enciende el
//             servidor si estaba apagado y el evento lo pide)
//   start   → título en pantalla + comandos de inicio + Discord
//   end     → comandos de cierre + aviso (+ apagar si lo encendió)
// Los nombres de gamerule se traducen a la versión del servidor.
// El ícono (emoji) solo va a Discord y al panel: la fuente de
// Minecraft no tiene emojis y saldrían como cuadraditos.
// Si el panel se reinicia con un evento en curso, active_until
// permite cerrar el evento igual (o enseguida si ya pasó su hora).
// =========================================================

import { inMaintenance } from '../utils/maintenance'
import { Cron } from 'croner'
import type { Pool } from 'pg'
import { MC_CONFIG } from '../config/minecraft'
import { translateGamerule } from './world'

export interface EventRow {
  id: number
  instance_id: number
  name: string
  description: string
  icon: string
  cron: string
  duration_minutes: number
  remind_minutes: number
  start_commands: string[]
  end_commands: string[]
  start_server: boolean
  stop_after: boolean
  discord: boolean
  enabled: boolean
  active_until: string | null
  started_server: boolean
  last_run_at: string | null
  last_status: 'ok' | 'error' | 'skipped' | null
  last_message: string | null
  created_at: string
}

export interface EventInstance {
  status: string
  isRunning: boolean
  sendCommand(cmd: string): void
}

export interface EventTarget {
  inst(id: number): EventInstance
  version(id: number): Promise<string | null>
  start(id: number): Promise<void>
  stop(id: number): Promise<void>
  announce(embed: { title: string; description?: string; color?: number }): Promise<boolean>
}

export class EventError extends Error {
  constructor(message: string, public statusCode = 400) { super(message) }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const MAX_COMMANDS = 20

// Limpia y valida los datos de un evento
export function validateEvent(d: Partial<EventRow>) {
  const name = String(d.name ?? '').trim().slice(0, 100)
  if (!name) throw new EventError('Falta el nombre del evento')
  const cron = String(d.cron ?? '').trim()
  if (cron.split(/\s+/).length !== 5) throw new EventError('El horario debe tener 5 campos: min hora díaMes mes díaSemana')
  try {
    const c = new Cron(cron, { timezone: MC_CONFIG.timezone, paused: true })
    c.stop()
  } catch {
    throw new EventError(`Horario no válido: ${cron}`)
  }
  const cmds = (v: unknown): string[] => {
    const list = (Array.isArray(v) ? v : String(v ?? '').split('\n'))
      .map((c) => String(c).trim().replace(/^\//, ''))
      .filter(Boolean)
    if (list.length > MAX_COMMANDS) throw new EventError(`Máximo ${MAX_COMMANDS} comandos por lista`)
    for (const c of list) {
      if (c.length > 500) throw new EventError('Un comando es demasiado largo')
      if (/[\r\n\0]/.test(c)) throw new EventError('Un comando no puede tener saltos de línea')
      if (/^(stop|end|restart|op|deop)\b/i.test(c)) throw new EventError(`"/${c.split(' ')[0]}" no se permite en un evento: usa las opciones del evento`)
    }
    return list
  }
  const duration = Math.round(Number(d.duration_minutes ?? 60))
  if (!Number.isFinite(duration) || duration < 1 || duration > 24 * 60) throw new EventError('La duración va de 1 minuto a 24 horas')
  const remind = Math.round(Number(d.remind_minutes ?? 10))
  if (!Number.isFinite(remind) || remind < 0 || remind > 120) throw new EventError('El aviso previo va de 0 a 120 minutos')
  const icon = String(d.icon ?? '🎉').trim().slice(0, 16) || '🎉'
  return {
    name,
    description: String(d.description ?? '').trim().slice(0, 500),
    icon,
    cron,
    duration_minutes: duration,
    remind_minutes: remind,
    start_commands: cmds(d.start_commands),
    end_commands: cmds(d.end_commands),
    start_server: !!d.start_server,
    stop_after: !!d.start_server && !!d.stop_after,
    discord: !!d.discord,
    enabled: d.enabled !== false,
  }
}

// Texto JSON seguro para /title y /tellraw
const jtext = (text: string, color: string, bold = false) => JSON.stringify({ text, color, bold })

export function fmtDuration(min: number): string {
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60), m = min % 60
  return m ? `${h} h ${m} min` : `${h} h`
}

export class EventService {
  private jobs = new Map<number, { start: Cron; remind: NodeJS.Timeout | null; end: NodeJS.Timeout | null }>()
  private busy = new Set<number>()

  constructor(
    private db: Pool,
    private target: EventTarget,
    private logger: { info: (m: string) => void; error: (m: string) => void },
  ) {}

  async init(): Promise<void> {
    const { rows } = await this.db.query<EventRow>('SELECT * FROM minecraft_events')
    for (const r of rows) {
      this.arm(r)
      // Eventos que quedaron en curso cuando el panel se apagó
      if (r.active_until) this.scheduleEnd(r.id, new Date(r.active_until))
    }
    if (rows.length) this.logger.info(`🎉 Eventos de Minecraft: ${rows.filter((r) => r.enabled).length} activos`)
  }

  stopAll(): void {
    for (const id of [...this.jobs.keys()]) this.disarm(id)
  }

  async list(instanceId: number): Promise<(EventRow & { next_run: string | null })[]> {
    const { rows } = await this.db.query<EventRow>('SELECT * FROM minecraft_events WHERE instance_id = $1 ORDER BY id', [instanceId])
    return rows.map((r) => ({ ...r, next_run: this.jobs.get(r.id)?.start.nextRun()?.toISOString() ?? null }))
  }

  async get(id: number): Promise<EventRow | null> {
    const { rows } = await this.db.query<EventRow>('SELECT * FROM minecraft_events WHERE id = $1', [id])
    return rows[0] ?? null
  }

  async create(instanceId: number, data: Partial<EventRow>): Promise<EventRow> {
    const v = validateEvent(data)
    const { rows: [count] } = await this.db.query<{ n: number }>('SELECT COUNT(*)::int AS n FROM minecraft_events WHERE instance_id = $1', [instanceId])
    if (count.n >= 30) throw new EventError('Máximo 30 eventos por servidor')
    const { rows } = await this.db.query<EventRow>(
      `INSERT INTO minecraft_events (instance_id, name, description, icon, cron, duration_minutes, remind_minutes,
         start_commands, end_commands, start_server, stop_after, discord, enabled)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
      [instanceId, v.name, v.description, v.icon, v.cron, v.duration_minutes, v.remind_minutes,
        v.start_commands, v.end_commands, v.start_server, v.stop_after, v.discord, v.enabled],
    )
    this.arm(rows[0])
    return rows[0]
  }

  async update(id: number, data: Partial<EventRow>): Promise<EventRow> {
    const current = await this.get(id)
    if (!current) throw new EventError('Evento no encontrado', 404)
    const v = validateEvent({ ...current, ...data })
    const { rows } = await this.db.query<EventRow>(
      `UPDATE minecraft_events SET name=$1, description=$2, icon=$3, cron=$4, duration_minutes=$5, remind_minutes=$6,
         start_commands=$7, end_commands=$8, start_server=$9, stop_after=$10, discord=$11, enabled=$12
       WHERE id=$13 RETURNING *`,
      [v.name, v.description, v.icon, v.cron, v.duration_minutes, v.remind_minutes,
        v.start_commands, v.end_commands, v.start_server, v.stop_after, v.discord, v.enabled, id],
    )
    this.arm(rows[0])
    if (rows[0].active_until) this.scheduleEnd(id, new Date(rows[0].active_until))
    return rows[0]
  }

  async remove(id: number): Promise<void> {
    const ev = await this.get(id)
    // Si estaba en curso, se cierra (para no dejar el mundo en "modo evento")
    if (ev?.active_until) await this.finishEvent(ev).catch(() => {})
    this.disarm(id)
    await this.db.query('DELETE FROM minecraft_events WHERE id = $1', [id])
  }

  // Empezar ya (botón) o terminar ya un evento en curso
  async runNow(id: number): Promise<void> {
    const ev = await this.get(id)
    if (!ev) throw new EventError('Evento no encontrado', 404)
    if (ev.active_until) throw new EventError('El evento ya está en curso')
    void this.begin(ev, { now: true })
  }

  async endNow(id: number): Promise<void> {
    const ev = await this.get(id)
    if (!ev) throw new EventError('Evento no encontrado', 404)
    if (!ev.active_until) throw new EventError('El evento no está en curso')
    await this.finishEvent(ev)
  }

  // ── Programación ─────────────────────────────────────

  private disarm(id: number) {
    const j = this.jobs.get(id)
    if (!j) return
    j.start.stop()
    if (j.remind) clearTimeout(j.remind)
    if (j.end) clearTimeout(j.end)
    this.jobs.delete(id)
  }

  private arm(row: EventRow): void {
    const prevEnd = this.jobs.get(row.id)?.end ?? null
    const j = this.jobs.get(row.id)
    if (j) { j.start.stop(); if (j.remind) clearTimeout(j.remind) }
    this.jobs.delete(row.id)
    if (!row.enabled) {
      if (prevEnd) this.jobs.set(row.id, { start: new Cron('0 0 1 1 *', { paused: true }), remind: null, end: prevEnd })
      return
    }
    try {
      const start = new Cron(row.cron, { timezone: MC_CONFIG.timezone, protect: true }, async () => {
        const fresh = await this.get(row.id)
        if (!fresh) { this.disarm(row.id); return }
        if (fresh.enabled && !fresh.active_until && !inMaintenance()) await this.begin(fresh, {})
        this.armReminder(row.id)
      })
      this.jobs.set(row.id, { start, remind: null, end: prevEnd })
      this.armReminder(row.id, row)
    } catch (err) {
      this.logger.error(`Evento #${row.id} con horario inválido "${row.cron}": ${(err as Error).message}`)
    }
  }

  // Programa el aviso previo de la próxima vez que empiece
  private armReminder(id: number, row?: EventRow) {
    const j = this.jobs.get(id)
    if (!j) return
    if (j.remind) clearTimeout(j.remind)
    j.remind = null
    void (async () => {
      const ev = row ?? await this.get(id)
      if (!ev || !ev.enabled || ev.remind_minutes <= 0) return
      const next = j.start.nextRun()
      if (!next) return
      const at = next.getTime() - ev.remind_minutes * 60_000
      const wait = at - Date.now()
      // setTimeout no acepta más de ~24 días: se reprograma al empezar
      if (wait < 0 || wait > 2 ** 31 - 1) return
      j.remind = setTimeout(() => void this.remind(id), wait)
    })()
  }

  private scheduleEnd(id: number, at: Date) {
    let j = this.jobs.get(id)
    if (!j) {
      j = { start: new Cron('0 0 1 1 *', { paused: true }), remind: null, end: null }
      this.jobs.set(id, j)
    }
    if (j.end) clearTimeout(j.end)
    const wait = Math.max(1000, at.getTime() - Date.now())
    j.end = setTimeout(() => {
      void (async () => {
        const ev = await this.get(id)
        if (ev?.active_until) await this.finishEvent(ev)
      })()
    }, Math.min(wait, 2 ** 31 - 1))
  }

  // ── Ejecución ────────────────────────────────────────

  private async finish(id: number, status: 'ok' | 'error' | 'skipped', message: string) {
    await this.db.query(
      'UPDATE minecraft_events SET last_run_at = NOW(), last_status = $1, last_message = $2 WHERE id = $3',
      [status, message.slice(0, 500), id],
    ).catch(() => {})
  }

  private say(inst: EventInstance, text: string, color = 'gold') {
    inst.sendCommand(`tellraw @a ${JSON.stringify(['', { text: '[Evento] ', color: 'light_purple', bold: true }, { text, color }])}`)
  }

  private async ensureOnline(ev: EventRow): Promise<boolean> {
    const inst = this.target.inst(ev.instance_id)
    if (inst.status === 'online') return true
    if (!ev.start_server) return false
    if (!inst.isRunning) {
      await this.target.start(ev.instance_id)
      await this.db.query('UPDATE minecraft_events SET started_server = TRUE WHERE id = $1', [ev.id])
      ev.started_server = true
    }
    // Esperar a que termine de arrancar (máx. 5 min)
    for (let i = 0; i < 150; i++) {
      if (this.target.inst(ev.instance_id).status === 'online') return true
      await sleep(2000)
    }
    return false
  }

  private async remind(id: number): Promise<void> {
    const ev = await this.get(id)
    if (!ev || !ev.enabled || ev.active_until) return
    try {
      if (ev.start_server) await this.ensureOnline(ev)
      const inst = this.target.inst(ev.instance_id)
      if (inst.status === 'online') {
        this.say(inst, `"${ev.name}" empieza en ${fmtDuration(ev.remind_minutes)}${ev.description ? `: ${ev.description}` : ''}`)
      }
      if (ev.discord) {
        await this.target.announce({
          title: `${ev.icon} ${ev.name} empieza en ${fmtDuration(ev.remind_minutes)}`,
          description: ev.description || undefined,
        }).catch(() => false)
      }
    } catch (err) {
      this.logger.error(`Aviso del evento "${ev.name}" falló: ${(err as Error).message}`)
    }
  }

  private async run(ev: EventRow, commands: string[]): Promise<string[]> {
    const inst = this.target.inst(ev.instance_id)
    const version = (await this.target.version(ev.instance_id)) ?? ''
    const skipped: string[] = []
    for (const raw of commands) {
      const cmd = translateGamerule(raw, version)
      if (cmd === null) { skipped.push(raw); continue }
      inst.sendCommand(cmd)
      await sleep(150)
    }
    return skipped
  }

  private async begin(ev: EventRow, opts: { now?: boolean }): Promise<void> {
    if (this.busy.has(ev.id)) return
    this.busy.add(ev.id)
    try {
      const online = await this.ensureOnline(ev)
      if (!online) {
        return await this.finish(ev.id, 'skipped', ev.start_server ? 'El servidor no alcanzó a encender' : 'El servidor estaba apagado')
      }
      const until = new Date(Date.now() + ev.duration_minutes * 60_000)
      await this.db.query('UPDATE minecraft_events SET active_until = $1 WHERE id = $2', [until, ev.id])
      const inst = this.target.inst(ev.instance_id)
      inst.sendCommand(`title @a title ${jtext(`★ ${ev.name} ★`, 'gold', true)}`)
      inst.sendCommand(`title @a subtitle ${jtext(`¡Empieza! Dura ${fmtDuration(ev.duration_minutes)}`, 'yellow')}`)
      if (ev.description) this.say(inst, ev.description, 'yellow')
      const skipped = await this.run(ev, ev.start_commands)
      this.scheduleEnd(ev.id, until)
      if (ev.discord) {
        await this.target.announce({
          title: `${ev.icon} ¡Empezó ${ev.name}!`,
          description: [ev.description, `Dura ${fmtDuration(ev.duration_minutes)}.`].filter(Boolean).join('\n'),
          color: 0x22c55e,
        }).catch(() => false)
      }
      const note = skipped.length ? ` · ${skipped.length} comando(s) no existen en esta versión` : ''
      await this.finish(ev.id, 'ok', `${opts.now ? 'Iniciado a mano' : 'Empezó'}${note}`)
      this.logger.info(`🎉 Evento "${ev.name}" empezó en el servidor #${ev.instance_id}`)
    } catch (err) {
      const msg = (err as Error).message
      this.logger.error(`Evento "${ev.name}" (#${ev.id}) falló: ${msg}`)
      await this.finish(ev.id, 'error', msg)
    } finally {
      this.busy.delete(ev.id)
    }
  }

  private async finishEvent(ev: EventRow): Promise<void> {
    const j = this.jobs.get(ev.id)
    if (j?.end) { clearTimeout(j.end); j.end = null }
    await this.db.query('UPDATE minecraft_events SET active_until = NULL, started_server = FALSE WHERE id = $1', [ev.id])
    const inst = this.target.inst(ev.instance_id)
    try {
      if (inst.status === 'online') {
        await this.run(ev, ev.end_commands)
        this.say(inst, `"${ev.name}" terminó. ¡Gracias por jugar!`)
        if (ev.stop_after && ev.started_server) {
          this.say(inst, 'El servidor se apagará en 1 minuto', 'red')
          await sleep(60_000)
          await this.target.stop(ev.instance_id)
        }
      }
      if (ev.discord) await this.target.announce({ title: `${ev.icon} Terminó ${ev.name}`, color: 0x64748b }).catch(() => false)
      if (inst.status !== 'online' && ev.end_commands.length) {
        await this.finish(ev.id, 'skipped', 'Terminó con el servidor apagado: los comandos de cierre no se ejecutaron')
      } else {
        await this.finish(ev.id, 'ok', 'Terminó')
      }
    } catch (err) {
      await this.finish(ev.id, 'error', `Al terminar: ${(err as Error).message}`)
    }
  }
}
