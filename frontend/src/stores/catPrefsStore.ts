// Gustos del Quesi-Cat de cada persona (se guardan en el panel)
import { create } from 'zustand'
import { getPref, setPref } from '../services/fleet'
import type { Wear } from '../utils/catMood'

export interface CatPrefs {
  /** 'auto' = el accesorio de cada sección */
  wear: Wear | 'auto'
  /** Ropa de temporada (Navidad, Halloween…) */
  seasonal: boolean
  sounds: boolean
  tourDone: boolean
}
export const DEFAULT_CAT: CatPrefs = { wear: 'auto', seasonal: true, sounds: false, tourDone: false }

interface Store {
  prefs: CatPrefs
  loaded: boolean
  /** Fiesta del código Konami (hasta esta hora) */
  partyUntil: number
  /** Reacción corta (al hacerle clic, al recuperarse…) */
  flash: { title: string; text: string; mood: 'happy' | 'calm'; until: number } | null
  tourOpen: boolean
  load: () => Promise<void>
  save: (p: Partial<CatPrefs>) => Promise<void>
  party: () => void
  say: (title: string, text: string, ms?: number) => void
  openTour: (open: boolean) => void
}

export const useCatPrefs = create<Store>((set, get) => ({
  prefs: DEFAULT_CAT,
  loaded: false,
  partyUntil: 0,
  flash: null,
  tourOpen: false,
  load: async () => {
    if (get().loaded) return
    try {
      const v = await getPref<Partial<CatPrefs>>('quesicat')
      set({ prefs: { ...DEFAULT_CAT, ...(v ?? {}) }, loaded: true })
    } catch { set({ loaded: true }) }
  },
  save: async (p) => {
    const prefs = { ...get().prefs, ...p }
    set({ prefs })
    try { await setPref('quesicat', prefs) } catch { /* se guarda la próxima vez */ }
  },
  party: () => set({ partyUntil: Date.now() + 10_000 }),
  say: (title, text, ms = 4000) => set({ flash: { title, text, mood: 'happy', until: Date.now() + ms } }),
  openTour: (tourOpen) => set({ tourOpen }),
}))
