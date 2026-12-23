// =========================================================
// MIS SERVIDORES — Todos los servidores de un vistazo, con
// acciones en grupo: marca varios y enciende, apaga,
// reinicia o respalda todos de una vez.
// =========================================================

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  getFleet, fleetBulk, canDo, isOnline, isBusy, KIND_LABEL, ACTION_LABEL,
  type FleetItem, type FleetAction, type FleetResult,
} from '../services/fleet'
import { getApiError } from '../services/api'
import { toast } from './Toast'

const key = (s: Pick<FleetItem, 'kind' | 'id'>) => `${s.kind}:${s.id}`
const ACTIONS: FleetAction[] = ['start', 'stop', 'restart', 'backup']

function statusText(s: FleetItem) {
  if (isOnline(s)) return s.players != null ? `Encendido · ${s.players} conectado${s.players === 1 ? '' : 's'}` : 'Encendido'
  if (s.status === 'starting') return 'Encendiendo…'
  if (s.status === 'stopping') return 'Apagando…'
  if (s.status === 'installing') return 'Instalando…'
  if (s.status === 'crashed') return 'Se cayó'
  return 'Apagado'
}

export default function FleetWidget() {
  const navigate = useNavigate()
  const [list, setList] = useState<FleetItem[] | null>(null)
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState<FleetAction | null>(null)
  const [results, setResults] = useState<FleetResult[] | null>(null)

  const load = useCallback(() => {
    getFleet().then(setList).catch(() => setList([]))
  }, [])

  useEffect(() => {
    load()
    const t = setInterval(load, 8000)
    return () => clearInterval(t)
  }, [load])

  const selected = useMemo(() => (list ?? []).filter((s) => sel.has(key(s))), [list, sel])
  const toggle = (s: FleetItem) => setSel((cur) => {
    const n = new Set(cur)
    if (n.has(key(s))) n.delete(key(s)); else n.add(key(s))
    return n
  })
  const allOn = !!list?.length && sel.size === list.length

  const run = async (action: FleetAction) => {
    const targets = selected.filter((s) => canDo(s.access, action))
    if (!targets.length) return
    if ((action === 'stop' || action === 'restart') && targets.some((s) => isOnline(s) && (s.players ?? 0) > 0)) {
      const n = targets.reduce((a, s) => a + (s.players ?? 0), 0)
      if (!window.confirm(`Hay ${n} persona${n === 1 ? '' : 's'} conectada${n === 1 ? '' : 's'}. ¿${ACTION_LABEL[action]} igual?`)) return
    }
    setBusy(action); setResults(null)
    try {
      const r = await fleetBulk(action, targets.map((s) => ({ kind: s.kind, id: s.id })))
      setResults(r.results)
      if (r.failed === 0) toast.success(`${ACTION_LABEL[action]}: ${r.ok} servidor${r.ok === 1 ? '' : 'es'} listo${r.ok === 1 ? '' : 's'}`)
      else toast.error(`${r.failed} no se pudo${r.failed === 1 ? '' : 'ieron'}; mira el detalle`)
      load()
    } catch (e) {
      toast.error(getApiError(e, 'No se pudo hacer la acción'))
    } finally { setBusy(null) }
  }

  const online = (list ?? []).filter(isOnline).length

  return (
    <div className="card fleet-card">
      <div className="fleet-head">
        <h3>
          Mis servidores
          {list && <small>{online} de {list.length} encendido{list.length === 1 ? '' : 's'}</small>}
        </h3>
        {!!list?.length && (
          <div className="fleet-bulk">
            <button className="btn btn-ghost btn-sm" onClick={() => setSel(allOn ? new Set() : new Set(list.map(key)))}>
              {allOn ? 'Quitar todos' : 'Marcar todos'}
            </button>
            {sel.size > 0 && <span className="fleet-bulk-count">{sel.size} marcado{sel.size === 1 ? '' : 's'}:</span>}
            {sel.size > 0 && ACTIONS.map((a) => {
              const n = selected.filter((s) => canDo(s.access, a)).length
              return (
                <button
                  key={a}
                  className={`btn btn-sm ${a === 'stop' ? 'btn-danger' : a === 'start' ? 'btn-primary' : 'btn-ghost'}`}
                  disabled={!!busy || n === 0}
                  title={n === 0 ? 'No tienes permiso en los marcados' : undefined}
                  onClick={() => run(a)}
                >
                  {busy === a ? `${ACTION_LABEL[a]}…` : ACTION_LABEL[a]}
                </button>
              )
            })}
          </div>
        )}
      </div>

      {list === null && <p className="fleet-empty">Cargando…</p>}
      {list?.length === 0 && <p className="fleet-empty">Todavía no hay servidores. Crea uno desde Minecraft, Terraria, TeamSpeak o Bots.</p>}

      {!!list?.length && (
        <div className="fleet-list">
          {list.map((s) => {
            const on = sel.has(key(s))
            const dot = isOnline(s) ? 'on' : isBusy(s) ? 'busy' : s.status === 'crashed' ? 'bad' : ''
            return (
              <div key={key(s)} className={`fleet-item ${on ? 'sel' : ''}`}>
                <input type="checkbox" checked={on} onChange={() => toggle(s)} aria-label={`Marcar ${s.name}`} />
                <span className={`fleet-dot ${dot}`} aria-hidden />
                <div className="fleet-item-main">
                  <button className="fleet-item-name" onClick={() => navigate(s.path)} title={`Abrir ${s.name}`}>{s.name}</button>
                  <span className="fleet-item-sub">{KIND_LABEL[s.kind]} · {statusText(s)}</span>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {results && results.length > 0 && (
        <div className="fleet-results" role="status">
          <b>Resultado</b>
          <ul>
            {results.map((r) => (
              <li key={key(r)} className={r.ok ? '' : 'bad'}>{r.name}: {r.message}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
