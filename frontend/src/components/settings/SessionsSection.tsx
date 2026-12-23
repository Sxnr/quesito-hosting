// =========================================================
// MIS SESIONES — Dónde está abierta mi cuenta, y cerrarla
// =========================================================

import { useCallback, useEffect, useState } from 'react'
import { api, getApiError } from '../../services/api'
import { toast } from '../Toast'
import { timeAgo } from '../../utils/timeAgo'

export interface SessionRow { id: string; createdAt: string; lastSeen: string; expiresAt: string; ip: string | null; device: string | null; current: boolean }

export function SessionList({ sessions, onClose }: { sessions: SessionRow[]; onClose?: (s: SessionRow) => void }) {
  if (!sessions.length) return <p className="st-muted">No hay sesiones abiertas.</p>
  return (
    <ul className="ses-list">
      {sessions.map((s) => (
        <li key={s.id}>
          <span className="ses-icon" aria-hidden="true">{/Android|iPhone/.test(s.device ?? '') ? '📱' : '💻'}</span>
          <div className="ses-main">
            <b>{s.device ?? 'Aparato desconocido'}{s.current && <span className="ses-this"> · esta sesión</span>}</b>
            <small>{s.ip ?? 'IP desconocida'} · entró {timeAgo(s.createdAt)} · activo {timeAgo(s.lastSeen)}</small>
          </div>
          {onClose && !s.current && <button className="btn btn-ghost btn-sm" onClick={() => onClose(s)}>Cerrar</button>}
        </li>
      ))}
    </ul>
  )
}

export default function SessionsSection() {
  const [items, setItems] = useState<SessionRow[] | null>(null)
  const load = useCallback(() => api.get<{ sessions: SessionRow[] }>('/api/auth/sessions').then((r) => setItems(r.data.sessions)).catch(() => setItems([])), [])
  useEffect(() => { void load() }, [load])

  const close = async (s: SessionRow) => {
    try { await api.delete(`/api/auth/sessions/${encodeURIComponent(s.id)}`); toast.success('Sesión cerrada'); await load() }
    catch (e) { toast.error(getApiError(e, 'No se pudo cerrar')) }
  }
  const closeOthers = async () => {
    if (!window.confirm('¿Cerrar la sesión en todos los demás aparatos? Tendrán que volver a escribir la contraseña.')) return
    try { const { data } = await api.post<{ closed: number }>('/api/auth/sessions/others'); toast.success(`${data.closed} sesión(es) cerrada(s)`); await load() }
    catch (e) { toast.error(getApiError(e, 'No se pudo cerrar')) }
  }
  const others = (items ?? []).filter((s) => !s.current).length

  return (
    <div className="settings-card card">
      <div className="settings-card-header">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <rect x="2" y="4" width="14" height="10" rx="2" /><rect x="17" y="8" width="5" height="12" rx="1" /><path d="M6 18h6" />
        </svg>
        <span>Dónde está abierta tu cuenta</span>
        {others > 0 && <button className="btn btn-ghost btn-sm" style={{ marginLeft: 'auto' }} onClick={closeOthers}>Cerrar las demás</button>}
      </div>
      <p className="audit-help">Si ves un aparato que no reconoces, ciérralo y cambia tu contraseña. Te avisamos en la campanita cuando alguien entra desde una red nueva.</p>
      {items === null ? <p className="st-muted">Cargando…</p> : <SessionList sessions={items} onClose={close} />}
    </div>
  )
}
