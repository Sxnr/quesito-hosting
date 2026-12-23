// =========================================================
// MODO MANTENIMIENTO — estado global en memoria.
// Lo prende/apaga el servicio de modos; lo consultan los
// avisos, los auto-reinicios y las tareas programadas.
// =========================================================

export interface MaintenanceState { on: boolean; until: number | null; message: string; since: number | null }

let state: MaintenanceState = { on: false, until: null, message: '', since: null }

export function maintenanceState(): MaintenanceState {
  if (state.on && state.until && Date.now() >= state.until) state = { on: false, until: null, message: '', since: null }
  return { ...state }
}

/** true mientras el panel esté en mantenimiento (se apaga solo al llegar a `until`) */
export function inMaintenance(): boolean { return maintenanceState().on }

export function setMaintenance(next: MaintenanceState): void { state = { ...next } }
