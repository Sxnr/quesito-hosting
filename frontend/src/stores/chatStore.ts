// Mensajes del chat sin leer (para el contador del menú)
import { create } from 'zustand'
import { api } from '../services/api'

interface ChatStore { unread: number; loadedAt: number; refresh: () => Promise<void>; clear: () => void }

export const useChatStore = create<ChatStore>((set) => ({
  unread: 0,
  loadedAt: 0,
  refresh: async () => {
    try { const { data } = await api.get<{ unread: number }>('/api/chat/unread'); set({ unread: data.unread, loadedAt: Date.now() }) }
    catch { /* sin conexión */ }
  },
  clear: () => set({ unread: 0, loadedAt: Date.now() }),
}))
