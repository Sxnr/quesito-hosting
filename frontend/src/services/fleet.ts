// Todos los servidores en una lista + acciones en grupo + preferencias
import { api } from './api'

export type FleetKind = 'minecraft' | 'terraria' | 'teamspeak' | 'bot'
export type FleetAction = 'start' | 'stop' | 'restart' | 'backup'

export interface FleetItem {
  kind: FleetKind; id: number; name: string; status: string
  players: number | null; access: string; path: string
}
export interface FleetResult { kind: FleetKind; id: number; name: string; ok: boolean; message: string }

export const KIND_LABEL: Record<FleetKind, string> = {
  minecraft: 'Minecraft', terraria: 'Terraria', teamspeak: 'TeamSpeak', bot: 'Bot',
}

export const ACTION_LABEL: Record<FleetAction, string> = {
  start: 'Encender', stop: 'Apagar', restart: 'Reiniciar', backup: 'Respaldar',
}

const RANK: Record<string, number> = { view: 0, files: 1, operate: 2, manage: 3, admin: 4 }
export const canDo = (access: string, action: FleetAction) =>
  (RANK[access] ?? 0) >= (action === 'backup' ? RANK.manage : RANK.operate)

export const isOnline = (s: Pick<FleetItem, 'status'>) => s.status === 'online' || s.status === 'running'
export const isBusy = (s: Pick<FleetItem, 'status'>) => s.status === 'starting' || s.status === 'stopping' || s.status === 'installing'

export const getFleet = () => api.get<{ servers: FleetItem[] }>('/api/fleet').then((r) => r.data.servers)

export const fleetBulk = (action: FleetAction, targets: { kind: FleetKind; id: number }[]) =>
  api.post<{ ok: number; failed: number; results: FleetResult[] }>('/api/fleet/bulk', { action, targets }, { timeout: 0 })
    .then((r) => r.data)

export const getPref = <T,>(key: string) =>
  api.get<{ value: T | null }>(`/api/me/prefs/${key}`).then((r) => r.data.value)

export const setPref = (key: string, value: unknown) => api.put(`/api/me/prefs/${key}`, { value })
