// =========================================================
// MODOS Y HORARIOS
//   · Mantenimiento: silencia avisos, pausa tareas y
//     auto-reinicios, y muestra un cartel a todos.
//   · Ahorro nocturno: en un horario apaga los servidores de
//     juegos vacíos (y si quieres los vuelve a prender en la
//     mañana); opcional: CPU en modo ahorro.
//   · Encendido por horario: apaga el equipo a una hora y lo
//     despierta solo a otra (reloj de la placa, rtcwake).
//   · Temperatura día/noche: de noche avisa antes.
// =========================================================

import { anyEventActive } from '../minecraft/eventMode'
import { MC_CONFIG } from '../config/minecraft'
import fs from 'fs'
import type { Pool } from 'pg'
import { maintenanceState, setMaintenance, type MaintenanceState } from '../utils/maintenance'

const KEY = 'modes_settings'
const STATE_KEY = 'modes_state'

export interface NightSaver { enabled: boolean; from: string; to: string; emptyMin: number; games: string[]; restartMorning: boolean; powersave: boolean }
export interface PowerSchedule { enabled: boolean; offAt: string; onAt: string; days: number[]; onlyIfEmpty: boolean }
export interface TempNight { enabled: boolean; from: string; to: string; nightC: number }
export interface ModesSettings { nightSaver: NightSaver; power: PowerSchedule; temp: TempNight }

export const DEFAULT_MODES: ModesSettings = {
  nightSaver: { enabled: false, from: '01:00', to: '08:00', emptyMin: 20, games: ['minecraft', 'terraria'], restartMorning: true, powersave: false },
  power: { enabled: false, offAt: '02:00', onAt: '08:00', days: [0, 1, 2, 3, 4, 5, 6], onlyIfEmpty: true },
  temp: { enabled: false, from: '23:00', to: '08:00', nightC: 75 },
}

// ── Utilidades de horario (puras, con tests) ──────────────

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/
export const isHHMM = (s: unknown): s is string => typeof s === 'string' && HHMM.test(s)
const mins = (s: string) => { const [h, m] = s.split(':').map(Number); return h * 60 + m }

/** ¿`now` cae dentro de [from, to)? Sirve para horarios que cruzan la medianoche */
export function inWindow(now: Date, from: string, to: string): boolean {
  const t = now.getHours() * 60 + now.getMinutes()
  const a = mins(from); const b = mins(to)
  if (a === b) return false
  return a < b ? t >= a && t < b : t >= a || t < b
}

/** Próxima vez (estrictamente después de `now`) que el reloj marque `hhmm` en uno de `days` (0 = domingo) */
export function nextAt(now: Date, hhmm: string, days: number[] = [0, 1, 2, 3, 4, 5, 6]): Date | null {
  if (!days.length) return null
  const [h, m] = hhmm.split(':').map(Number)
  for (let i = 0; i <= 7; i++) {
    const d = new Date(now); d.setDate(d.getDate() + i); d.setHours(h, m, 0, 0)
    if (d.getTime() > now.getTime() && days.includes(d.getDay())) return d
  }
  return null
}

/** Hora de encendido que sigue a un apagado hecho en `off` (siempre después, sin filtrar días) */
export function wakeAfter(off: Date, onAt: string): Date {
  return nextAt(off, onAt) as Date
}

// ── Servicio ──────────────────────────────────────────────

export interface ModesDeps {
  fleet: () => Promise<{ kind: string; id: number; name: string; status: string; players: number | null }[]>
  stop: (kind: string, id: number) => Promise<unknown>
  start: (kind: string, id: number) => Promise<unknown>
  helper: (args: string[]) => Promise<string>
  powerOff: () => Promise<string>
  alert: (kind: string, level: 'alert' | 'info', message: string, meta: { title: string; link: string }) => unknown
  log: (m: string) => void
}

interface ModesRuntime { nightStopped: { kind: string; id: number; name: string }[]; governorBefore: string | null; lastPowerOff: number }

export class ModesService {
  settings: ModesSettings = structuredClone(DEFAULT_MODES)
  private rt: ModesRuntime = { nightStopped: [], governorBefore: null, lastPowerOff: 0 }
  private emptySince = new Map<string, number>()
  private nightWasOn = false
  private warnedOff: number | null = null
  private timer: NodeJS.Timeout | null = null
  now: () => Date = () => new Date()

  constructor(private db: Pool, private deps: ModesDeps) {}

  async init() {
    const read = async (k: string) => {
      const { rows } = await this.db.query<{ value: string }>('SELECT value FROM panel_state WHERE key = $1', [k]).catch(() => ({ rows: [] as { value: string }[] }))
      try { return rows[0] ? JSON.parse(rows[0].value) : null } catch { return null }
    }
    const s = await read(KEY)
    if (s) this.settings = this.clean(s)
    const st = await read(STATE_KEY)
    if (st?.maintenance) setMaintenance(st.maintenance as MaintenanceState)
    if (st?.runtime) this.rt = { ...this.rt, ...st.runtime }
    this.nightWasOn = this.settings.nightSaver.enabled && inWindow(this.now(), this.settings.nightSaver.from, this.settings.nightSaver.to)
  }

  start() {
    this.timer = setInterval(() => { void this.tick().catch((e) => this.deps.log(`Modos: ${(e as Error).message}`)) }, 60_000)
    this.timer.unref()
  }
  stop() { if (this.timer) clearInterval(this.timer) }

  private async save(key: string, value: unknown) {
    await this.db.query(
      `INSERT INTO panel_state (key, value) VALUES ($1, $2)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`, [key, JSON.stringify(value)])
  }
  private saveState() { return this.save(STATE_KEY, { maintenance: maintenanceState(), runtime: this.rt }) }

  /** Valida y completa lo que llega del formulario */
  clean(p: Partial<ModesSettings> & Record<string, unknown>): ModesSettings {
    const cur = this.settings
    const ns = { ...cur.nightSaver, ...(p.nightSaver ?? {}) }
    const pw = { ...cur.power, ...(p.power ?? {}) }
    const tp = { ...cur.temp, ...(p.temp ?? {}) }
    const hh = (v: unknown, d: string) => (isHHMM(v) ? v : d)
    const int = (v: unknown, lo: number, hi: number, d: number) => { const n = Number(v); return Number.isInteger(n) && n >= lo && n <= hi ? n : d }
    return {
      nightSaver: {
        enabled: !!ns.enabled, from: hh(ns.from, cur.nightSaver.from), to: hh(ns.to, cur.nightSaver.to),
        emptyMin: int(ns.emptyMin, 5, 240, cur.nightSaver.emptyMin),
        games: Array.isArray(ns.games) ? ns.games.filter((g): g is string => ['minecraft', 'terraria', 'teamspeak'].includes(String(g))) : cur.nightSaver.games,
        restartMorning: !!ns.restartMorning, powersave: !!ns.powersave,
      },
      power: {
        enabled: !!pw.enabled, offAt: hh(pw.offAt, cur.power.offAt), onAt: hh(pw.onAt, cur.power.onAt),
        days: Array.isArray(pw.days) ? [...new Set(pw.days.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort() : cur.power.days,
        onlyIfEmpty: !!pw.onlyIfEmpty,
      },
      temp: { enabled: !!tp.enabled, from: hh(tp.from, cur.temp.from), to: hh(tp.to, cur.temp.to), nightC: int(tp.nightC, 40, 110, cur.temp.nightC) },
    }
  }

  async saveSettings(p: Partial<ModesSettings>): Promise<ModesSettings> {
    const next = this.clean(p as Partial<ModesSettings> & Record<string, unknown>)
    if (next.power.enabled && next.power.offAt === next.power.onAt) throw Object.assign(new Error('La hora de apagar y de encender no pueden ser iguales'), { statusCode: 400 })
    if (next.power.enabled && !next.power.days.length) throw Object.assign(new Error('Elige al menos un día'), { statusCode: 400 })
    this.settings = next
    await this.save(KEY, next)
    return next
  }

  // ── Mantenimiento ──
  async setMaintenance(on: boolean, minutes: number | null, message: string) {
    const m = on
      ? { on: true, since: Date.now(), until: minutes ? Date.now() + minutes * 60_000 : null, message: message.trim().slice(0, 200) }
      : { on: false, since: null, until: null, message: '' }
    setMaintenance(m)
    await this.saveState()
    this.deps.log(on ? `🛠️ Modo mantenimiento activado${minutes ? ` por ${minutes} min` : ''}` : '🛠️ Modo mantenimiento desactivado')
    return maintenanceState()
  }

  /** Temperatura que dispara el aviso ahora mismo (null = la normal del monitoreo) */
  tempLimit(): number | null {
    const t = this.settings.temp
    return t.enabled && inWindow(this.now(), t.from, t.to) ? t.nightC : null
  }

  status() {
    const now = this.now()
    const ns = this.settings.nightSaver
    const pw = this.settings.power
    const off = pw.enabled ? nextAt(now, pw.offAt, pw.days) : null
    return {
      maintenance: maintenanceState(),
      settings: this.settings,
      night: { active: ns.enabled && inWindow(now, ns.from, ns.to), stopped: this.rt.nightStopped },
      power: { nextOff: off?.toISOString() ?? null, nextOn: off ? wakeAfter(off, pw.onAt).toISOString() : null },
      tempLimit: this.tempLimit(),
    }
  }

  // ── Cada minuto ──
  async tick() {
    if (maintenanceState().on) { this.emptySince.clear(); return }
    await this.tickNight()
    await this.tickPower()
  }

  private async tickNight() {
    const ns = this.settings.nightSaver
    const now = this.now()
    const active = ns.enabled && inWindow(now, ns.from, ns.to)

    if (active && !this.nightWasOn) {
      this.nightWasOn = true
      // Con un evento de Minecraft en curso la CPU no se pone en ahorro
      if (ns.powersave && !anyEventActive(MC_CONFIG.serversDir)) {
        try {
          let before = 'schedutil'
          try { before = fs.readFileSync('/sys/devices/system/cpu/cpu0/cpufreq/scaling_governor', 'utf8').trim() || before } catch { /* sin cpufreq */ }
          await this.deps.helper(['cpu-governor', 'powersave'])
          this.rt.governorBefore = before === 'powersave' ? null : before
          this.deps.log('🌙 Ahorro nocturno: CPU en modo ahorro')
        } catch (e) { this.deps.log(`🌙 No se pudo poner la CPU en ahorro: ${(e as Error).message}`) }
      }
      await this.saveState()
    }

    if (!active && this.nightWasOn) {
      this.nightWasOn = false
      this.emptySince.clear()
      if (this.rt.governorBefore) {
        await this.deps.helper(['cpu-governor', this.rt.governorBefore]).catch(() => this.deps.helper(['cpu-governor', 'performance']).catch(() => {}))
        this.rt.governorBefore = null
      }
      const back = this.rt.nightStopped
      this.rt.nightStopped = []
      await this.saveState()
      if (ns.restartMorning && back.length) {
        for (const s of back) await this.deps.start(s.kind, s.id).catch((e) => this.deps.log(`☀️ No se pudo prender ${s.name}: ${(e as Error).message}`))
        void this.deps.alert('night_saver', 'info', `Buenos días: se volvieron a prender ${back.map((s) => `**${s.name}**`).join(', ')}.`, { title: 'Fin del ahorro nocturno', link: '/modos' })
      }
      return
    }

    if (!active) return
    const fleet = await this.deps.fleet()
    const t = now.getTime()
    for (const s of fleet) {
      if (!ns.games.includes(s.kind)) continue
      const key = `${s.kind}:${s.id}`
      if (s.status !== 'online' || s.players === null || s.players > 0) { this.emptySince.delete(key); continue }
      const since = this.emptySince.get(key) ?? t
      this.emptySince.set(key, since)
      if (t - since < ns.emptyMin * 60_000) continue
      this.emptySince.delete(key)
      try {
        await this.deps.stop(s.kind, s.id)
        this.rt.nightStopped.push({ kind: s.kind, id: s.id, name: s.name })
        await this.saveState()
        this.deps.log(`🌙 Ahorro nocturno: se apagó ${s.name} (vacío ${ns.emptyMin} min)`)
      } catch (e) { this.deps.log(`🌙 No se pudo apagar ${s.name}: ${(e as Error).message}`) }
    }
  }

  private async tickPower() {
    const pw = this.settings.power
    if (!pw.enabled) { this.warnedOff = null; return }
    const now = this.now()
    const off = nextAt(new Date(now.getTime() - 60_000), pw.offAt, pw.days)
    if (!off) return
    const diff = off.getTime() - now.getTime()
    // Aviso 10 minutos antes
    if (diff > 0 && diff <= 10 * 60_000 && this.warnedOff !== off.getTime()) {
      this.warnedOff = off.getTime()
      void this.deps.alert('power_schedule', 'info', `El equipo se apagará a las **${pw.offAt}** y se encenderá solo a las **${pw.onAt}**.`, { title: 'Apagado programado', link: '/modos' })
    }
    if (diff > 0 || diff < -60_000) return
    if (now.getTime() - this.rt.lastPowerOff < 30 * 60_000) return
    if (pw.onlyIfEmpty) {
      const busy = (await this.deps.fleet()).filter((s) => (s.players ?? 0) > 0)
      if (busy.length) {
        this.deps.log(`⏻ Apagado programado saltado: hay gente jugando en ${busy.map((s) => s.name).join(', ')}`)
        void this.deps.alert('power_schedule', 'info', `No se apagó el equipo porque hay gente jugando en ${busy.map((s) => `**${s.name}**`).join(', ')}.`, { title: 'Apagado programado saltado', link: '/modos' })
        this.rt.lastPowerOff = now.getTime()
        return
      }
    }
    const wake = wakeAfter(now, pw.onAt)
    try {
      await this.deps.helper(['wake', 'set', String(Math.floor(wake.getTime() / 1000))])
    } catch (e) {
      // Sin despertador no se apaga: el equipo quedaría apagado hasta que alguien lo prenda
      this.deps.log(`⏻ No se pudo programar el encendido: ${(e as Error).message}`)
      void this.deps.alert('power_schedule', 'alert', `No se apagó el equipo porque no se pudo programar el encendido de las ${pw.onAt}: ${(e as Error).message}`, { title: 'Apagado programado falló', link: '/modos' })
      this.rt.lastPowerOff = now.getTime()
      return
    }
    this.rt.lastPowerOff = now.getTime()
    await this.saveState()
    this.deps.log(`⏻ Apagado programado: se enciende de nuevo ${wake.toLocaleString('es')}`)
    await this.deps.powerOff()
  }
}
