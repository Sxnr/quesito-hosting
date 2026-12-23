// =========================================================
// PALETA DE COMANDOS (Ctrl+K) — Buscar y hacer cualquier cosa
// sin usar el mouse: ir a una sección, abrir un servidor,
// encenderlo/apagarlo, cambiar el tema o cerrar sesión.
// =========================================================

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { getFleet, fleetBulk, canDo, isOnline, KIND_LABEL, type FleetItem, type FleetAction } from '../services/fleet'
import { useThemeStore } from '../stores/themeStore'
import { getApiError } from '../services/api'
import { toast } from './Toast'

export interface PaletteNav { label: string; path: string; keywords?: string; adminOnly?: boolean }

interface Cmd {
  id: string
  group: 'Ir a' | 'Servidores' | 'Acciones' | 'Panel'
  label: string
  hint?: string
  keywords: string
  run: () => void | Promise<void>
}

/** Quita tildes y pasa a minúsculas, para buscar "energia" y encontrar "Energía" */
const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

/** Puntaje simple: todas las palabras tienen que aparecer; más alto si empieza igual */
function score(q: string, c: Cmd): number {
  if (!q) return 1
  const hay = norm(`${c.label} ${c.keywords}`)
  const label = norm(c.label)
  let s = 0
  for (const w of q.split(/\s+/).filter(Boolean)) {
    const i = hay.indexOf(w)
    if (i < 0) return 0
    s += label.startsWith(w) ? 4 : label.includes(w) ? 2 : 1
  }
  return s
}

export default function CommandPalette({ onClose, nav, isAdmin, onLogout, onShortcuts }: {
  onClose: () => void; nav: PaletteNav[]; isAdmin: boolean
  onLogout: () => void; onShortcuts: () => void
}) {
  const navigate = useNavigate()
  const toggleTheme = useThemeStore((s) => s.toggle)
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  const [fleet, setFleet] = useState<FleetItem[]>([])
  const listRef = useRef<HTMLUListElement>(null)

  useEffect(() => {
    getFleet().then(setFleet).catch(() => setFleet([]))
  }, [])

  const act = useCallback(async (s: FleetItem, action: FleetAction) => {
    try {
      const r = await fleetBulk(action, [{ kind: s.kind, id: s.id }])
      const res = r.results[0]
      if (res?.ok) toast.success(`${s.name}: ${res.message}`)
      else toast.error(`${s.name}: ${res?.message ?? 'no se pudo'}`)
    } catch (e) { toast.error(getApiError(e, 'No se pudo')) }
  }, [])

  const cmds = useMemo<Cmd[]>(() => {
    const go = (path: string) => () => navigate(path)
    const out: Cmd[] = nav
      .filter((n) => !n.adminOnly || isAdmin)
      .map((n) => ({ id: `nav:${n.path}`, group: 'Ir a' as const, label: n.label, hint: 'Sección', keywords: `ir ${n.keywords ?? ''}`, run: go(n.path) }))
    for (const s of fleet) {
      const kind = KIND_LABEL[s.kind]
      out.push({ id: `open:${s.kind}:${s.id}`, group: 'Servidores', label: s.name, hint: `${kind} · ${isOnline(s) ? 'encendido' : 'apagado'}`, keywords: `abrir ${kind} servidor`, run: go(s.path) })
      const acts: FleetAction[] = isOnline(s) ? ['restart', 'stop'] : ['start']
      for (const a of acts) {
        if (!canDo(s.access, a)) continue
        const verb = a === 'start' ? 'Encender' : a === 'stop' ? 'Apagar' : 'Reiniciar'
        out.push({ id: `${a}:${s.kind}:${s.id}`, group: 'Acciones', label: `${verb} ${s.name}`, hint: kind, keywords: `${verb} ${kind} ${a === 'start' ? 'prender iniciar' : a === 'stop' ? 'detener parar' : 'reboot'}`, run: () => act(s, a) })
      }
      if (canDo(s.access, 'backup')) {
        out.push({ id: `backup:${s.kind}:${s.id}`, group: 'Acciones', label: `Respaldar ${s.name}`, hint: kind, keywords: `backup respaldo copia ${kind}`, run: () => act(s, 'backup') })
      }
    }
    out.push(
      { id: 'theme', group: 'Panel', label: 'Cambiar tema claro/oscuro', keywords: 'modo oscuro claro dark light', run: toggleTheme },
      { id: 'keys', group: 'Panel', label: 'Ver atajos de teclado', hint: '?', keywords: 'teclado shortcuts ayuda', run: onShortcuts },
      { id: 'logout', group: 'Panel', label: 'Cerrar sesión', keywords: 'salir logout', run: onLogout },
    )
    return out
  }, [nav, fleet, isAdmin, navigate, toggleTheme, onLogout, onShortcuts, act])

  const results = useMemo(() => {
    const nq = norm(q.trim())
    const scored = cmds.map((c) => ({ c, s: score(nq, c) })).filter((x) => x.s > 0)
    // Sin búsqueda: secciones y servidores; las acciones aparecen al escribir
    const list = nq ? scored.sort((a, b) => b.s - a.s) : scored.filter((x) => x.c.group !== 'Acciones')
    return list.slice(0, 40).map((x) => x.c)
  }, [cmds, q])

  useEffect(() => { setSel(0) }, [q])
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-i="${sel}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [sel])

  const run = (c: Cmd | undefined) => {
    if (!c) return
    onClose()
    void c.run()
  }

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setSel((i) => Math.min(i + 1, results.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((i) => Math.max(i - 1, 0)) }
    else if (e.key === 'Enter') { e.preventDefault(); run(results[sel]) }
    else if (e.key === 'Escape') { e.preventDefault(); onClose() }
  }

  return createPortal(
    <div className="cmdk-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="cmdk" role="dialog" aria-modal="true" aria-label="Buscar y hacer">
        <div className="cmdk-input-wrap">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
            <circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" />
          </svg>
          <input
            autoFocus className="cmdk-input" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey}
            placeholder="Busca una sección, un servidor o una acción (ej. «apagar survival»)…"
            role="combobox" aria-expanded="true" aria-controls="cmdk-list" aria-activedescendant={results[sel] ? `cmdk-${sel}` : undefined}
          />
          <kbd className="cmdk-kbd">Esc</kbd>
        </div>
        <ul className="cmdk-list" id="cmdk-list" role="listbox" ref={listRef}>
          {results.length === 0 && <li className="cmdk-empty">Nada con «{q}».</li>}
          {results.map((c, i) => {
            const head = i === 0 || results[i - 1].group !== c.group
            return (
              <li key={c.id} role="presentation">
                {head && <div className="cmdk-group">{c.group}</div>}
                <button
                  id={`cmdk-${i}`} data-i={i} role="option" aria-selected={i === sel}
                  className={`cmdk-item ${i === sel ? 'on' : ''}`}
                  onMouseMove={() => setSel(i)} onClick={() => run(c)}
                >
                  <span className="cmdk-label">{c.label}</span>
                  {c.hint && <span className="cmdk-hint">{c.hint}</span>}
                </button>
              </li>
            )
          })}
        </ul>
        <div className="cmdk-foot">
          <span><kbd>↑</kbd><kbd>↓</kbd> moverse</span>
          <span><kbd>Enter</kbd> elegir</span>
          <span><kbd>?</kbd> atajos</span>
        </div>
      </div>
    </div>,
    document.body,
  )
}
