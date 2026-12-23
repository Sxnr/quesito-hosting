// Estado del modo mantenimiento (para el cartel de arriba)
import { create } from 'zustand'
import { api } from '../services/api'

export interface MaintenanceInfo { on: boolean; until: number | null; message: string }

interface MaintenanceStore {
  info: MaintenanceInfo | null
  loadedAt: number
  refresh: () => Promise<void>
  set: (m: MaintenanceInfo) => void
}

export const useMaintenanceStore = create<MaintenanceStore>((set) => ({
  info: null,
  loadedAt: 0,
  refresh: async () => {
    try {
      const { data } = await api.get<{ maintenance: MaintenanceInfo }>('/api/modes/status')
      set({ info: data.maintenance, loadedAt: Date.now() })
    } catch { /* sin conexión: se deja como estaba */ }
  },
  set: (m) => set({ info: m, loadedAt: Date.now() }),
}))
