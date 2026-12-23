// =========================================================
// BITÁCORA DE CAMBIOS — Qué ajustes se cambiaron, y deshacer
// =========================================================

import { useCallback, useEffect, useState } from 'react'
import { api, getApiError } from '../../services/api'
import { toast } from '../Toast'

interface Change {
  id: number; at: string; username: string | null; area: string; label: string
  changes: { key: string; from: unknown; to: unknown }[]
  undoOf: number | null; undoneAt: string | null; undoneBy: string | null; canUndo: boolean
}

const NAMES: Record<string, string> = {
  cpuPct: 'Aviso CPU %', ramPct: 'Aviso RAM %', diskPct: 'Aviso disco %', tempC: 'Aviso temperatura °C', sustainMin: 'Minutos antes de avisar',
  enabled: 'Activado', mention: 'Mención', retentionDays: 'Días de historial', weeklySummary: 'Resumen semanal', discordWebhook: 'Webhook de Discord',
  idleW: 'Watts en reposo', maxW: 'Watts a tope', price: 'Precio kWh', currency: 'Moneda',
  cores: 'Núcleos', lowPriority: 'Prioridad baja', maxRamMb: 'RAM máx. MB', ramAction: 'Si se pasa de RAM',
  speedtest: 'Medir velocidad', speedHour: 'Hora de medición', smartDaily: 'Revisar discos a diario',
  'nightSaver.enabled': 'Ahorro nocturno', 'nightSaver.from': 'Ahorro desde', 'nightSaver.to': 'Ahorro hasta', 'nightSaver.emptyMin': 'Minutos vacío',
  'nightSaver.games': 'Juegos', 'nightSaver.restartMorning': 'Prender en la mañana', 'nightSaver.powersave': 'CPU en ahorro',
  'power.enabled': 'Apagado por horario', 'power.offAt': 'Apagar a las', 'power.onAt': 'Encender a las', 'power.days': 'Días', 'power.onlyIfEmpty': 'Solo si no hay nadie',
  'temp.enabled': 'Temperatura de noche', 'temp.from': 'Noche desde', 'temp.to': 'Noche hasta', 'temp.nightC': 'Aviso de noche °C',
  idle_shutdown_minutes: 'Apagar si está vacío (min)', wake_on_join: 'Encender al entrar', safe_start: 'Arranque seguro', backup_before_changes: 'Backup antes de cambios',
}

const show = (v: unknown) => v === null || v === undefined || v === '' ? '—' : typeof v === 'boolean' ? (v ? 'sí' : 'no') : Array.isArray(v) ? v.join(', ') || '—' : String(v)

export default function ChangesSection() {
  const [items, setItems] = useState<Change[] | null>(null)
  const [busy, setBusy] = useState<number | null>(null)
  const load = useCallback(() => api.get<{ items: Change[] }>('/api/changes?limit=30').then((r) => setItems(r.data.items)).catch(() => setItems([])), [])
  useEffect(() => { void load() }, [load])

  const undo = async (c: Change) => {
    if (!window.confirm(`¿Deshacer «${c.label}»? Los ajustes vuelven a como estaban antes.`)) return
    setBusy(c.id)
    try { await api.post(`/api/changes/${c.id}/undo`); toast.success('Cambio deshecho'); await load() }
    catch (e) { toast.error(getApiError(e, 'No se pudo deshacer')) } finally { setBusy(null) }
  }

  return (
    <div className="settings-card card">
      <div className="settings-card-header">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /><path d="M12 7v5l3 2" />
        </svg>
        <span>Bitácora de ajustes</span>
      </div>
      <p className="audit-help">Cada cambio en Monitoreo, Modos, Equipo, Energía, Estabilidad y Límites queda anotado. Si algo dejó de funcionar, deshazlo aquí.</p>
      {items === null && <p className="st-muted">Cargando…</p>}
      {items?.length === 0 && <p className="st-muted">Todavía no hay cambios anotados.</p>}
      <ul className="chg-list">
        {items?.map((c) => (
          <li key={c.id} className={c.undoneAt ? 'chg-undone' : ''}>
            <div className="chg-head">
              <b>{c.label}</b>
              <small>{new Date(c.at).toLocaleString('es', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}{c.username ? ` · ${c.username}` : ''}</small>
              {c.undoneAt
                ? <span className="hp-pill">Deshecho{c.undoneBy ? ` por ${c.undoneBy}` : ''}</span>
                : c.canUndo && <button className="btn btn-ghost btn-sm" onClick={() => undo(c)} disabled={busy === c.id}>{busy === c.id ? 'Deshaciendo…' : c.undoOf ? 'Rehacer' : 'Deshacer'}</button>}
            </div>
            <div className="chg-diff">
              {c.changes.map((d) => (
                <span key={d.key}><code>{NAMES[d.key] ?? d.key}</code> {show(d.from)} → <b>{show(d.to)}</b></span>
              ))}
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}
