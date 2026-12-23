// Widgets del Overview: cuáles se ven y en qué orden.
// Se guardan en la cuenta del usuario (y en este navegador, para
// que la página no "salte" mientras llega la versión del servidor).
import { useCallback, useEffect, useRef, useState } from 'react'
import { getPref, setPref } from '../services/fleet'

export type WidgetId = 'info' | 'servers' | 'metrics' | 'charts' | 'disks'
export interface WidgetPref { id: WidgetId; on: boolean }

export const WIDGET_INFO: Record<WidgetId, { label: string; hint: string }> = {
  info:    { label: 'Datos del servidor', hint: 'sistema, IP local, núcleos' },
  servers: { label: 'Mis servidores',     hint: 'juegos y bots, con acciones en grupo' },
  metrics: { label: 'Uso ahora',          hint: 'CPU, RAM, disco y red' },
  charts:  { label: 'Gráficos',           hint: 'últimos 2 minutos' },
  disks:   { label: 'Discos',             hint: 'espacio de cada disco' },
}

const DEFAULT: WidgetPref[] = [
  { id: 'info', on: true }, { id: 'servers', on: true }, { id: 'metrics', on: true },
  { id: 'charts', on: true }, { id: 'disks', on: true },
]
const LS_KEY = 'qh.dashboard'
const PREF_KEY = 'dashboard'

/** Limpia lo guardado: ignora ids viejos y agrega los widgets nuevos al final */
function sanitize(v: unknown): WidgetPref[] {
  if (!Array.isArray(v)) return DEFAULT
  const seen = new Set<WidgetId>()
  const out: WidgetPref[] = []
  for (const w of v) {
    const id = (w as WidgetPref)?.id
    if (id in WIDGET_INFO && !seen.has(id)) { seen.add(id); out.push({ id, on: (w as WidgetPref).on !== false }) }
  }
  for (const d of DEFAULT) if (!seen.has(d.id)) out.push(d)
  return out
}

function fromLocal(): WidgetPref[] {
  try { return sanitize(JSON.parse(localStorage.getItem(LS_KEY) ?? 'null')) } catch { return DEFAULT }
}

export function useDashboardWidgets() {
  const [widgets, setWidgets] = useState<WidgetPref[]>(fromLocal)
  const touched = useRef(false)

  useEffect(() => {
    getPref<WidgetPref[]>(PREF_KEY).then((v) => {
      if (v && !touched.current) {
        const s = sanitize(v)
        setWidgets(s)
        try { localStorage.setItem(LS_KEY, JSON.stringify(s)) } catch { /* sin almacenamiento */ }
      }
    }).catch(() => { /* sin conexión: queda lo local */ })
  }, [])

  const save = useCallback((next: WidgetPref[]) => {
    touched.current = true
    setWidgets(next)
    try { localStorage.setItem(LS_KEY, JSON.stringify(next)) } catch { /* sin almacenamiento */ }
    setPref(PREF_KEY, next).catch(() => { /* se reintenta en el próximo cambio */ })
  }, [])

  const toggle = (id: WidgetId) => save(widgets.map((w) => (w.id === id ? { ...w, on: !w.on } : w)))
  const move = (id: WidgetId, dir: -1 | 1) => {
    const i = widgets.findIndex((w) => w.id === id)
    const j = i + dir
    if (i < 0 || j < 0 || j >= widgets.length) return
    const next = [...widgets]
    ;[next[i], next[j]] = [next[j], next[i]]
    save(next)
  }
  const reset = () => save(DEFAULT)

  return { widgets, toggle, move, reset }
}
