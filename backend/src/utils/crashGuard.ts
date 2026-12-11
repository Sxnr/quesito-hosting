// =========================================================
// CRASH GUARD — Reinicio automático con límite de intentos
// ---------------------------------------------------------
// Si un servidor se cae solo, se vuelve a encender tras una pausa.
// Si se cae más de `max` veces dentro de `windowMs` se deja apagado
// (probablemente hay un error que reiniciar no arregla).
// Un encendido o apagado hecho a mano cancela el reinicio pendiente.
// =========================================================

export interface CrashGuardOptions {
  max: number
  windowMs: number
  delayMs: number
}

export type CrashDecision =
  | { action: 'restart'; attempt: number; max: number; delayMs: number }
  | { action: 'give_up'; crashes: number; windowMin: number }

export class CrashGuard {
  private history = new Map<number, number[]>()
  private pending = new Map<number, NodeJS.Timeout>()

  constructor(private opts: CrashGuardOptions = {
    max: Number(process.env.AUTO_RESTART_MAX || 3),
    windowMs: Number(process.env.AUTO_RESTART_WINDOW_MIN || 10) * 60_000,
    delayMs: Number(process.env.AUTO_RESTART_DELAY_SEC || 10) * 1000,
  }) {}

  // Registra una caída y decide qué hacer
  crashed(id: number): CrashDecision {
    const now = Date.now()
    const recent = (this.history.get(id) ?? []).filter((t) => now - t < this.opts.windowMs)
    recent.push(now)
    this.history.set(id, recent)
    if (recent.length > this.opts.max) {
      return { action: 'give_up', crashes: recent.length, windowMin: Math.round(this.opts.windowMs / 60_000) }
    }
    return { action: 'restart', attempt: recent.length, max: this.opts.max, delayMs: this.opts.delayMs }
  }

  schedule(id: number, delayMs: number, fn: () => void) {
    this.cancel(id)
    this.pending.set(id, setTimeout(() => {
      this.pending.delete(id)
      fn()
    }, delayMs))
  }

  cancel(id: number) {
    const t = this.pending.get(id)
    if (t) clearTimeout(t)
    this.pending.delete(id)
  }

  isPending(id: number) {
    return this.pending.has(id)
  }

  // Al encender o apagar a mano se olvida el historial de caídas
  reset(id: number) {
    this.cancel(id)
    this.history.delete(id)
  }

  stopAll() {
    for (const t of this.pending.values()) clearTimeout(t)
    this.pending.clear()
  }
}
