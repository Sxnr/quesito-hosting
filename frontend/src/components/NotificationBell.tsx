// =========================================================
// CAMPANITA — Avisos del panel (caídas, backups, novedades,
// resumen semanal). Muestra cuántos hay sin leer y, al tocar
// uno, lleva a la página relacionada.
// =========================================================

import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { api } from '../services/api'

interface Notif {
  id: string; kind: string; level: 'alert' | 'resolved' | 'info'; title: string; body: string
  link: string | null; created_at: string; read: boolean
}

const ICON: Record<string, string> = { alert: '⚠️', resolved: '✅', info: 'ℹ️' }
const KIND_ICON: Record<string, string> = { update: '✨', weekly: '📊', backup: '📦' }

function ago(iso: string, now: number): string {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000))
  if (s < 60) return 'ahora'
  if (s < 3600) return `hace ${Math.round(s / 60)} min`
  if (s < 86400) return `hace ${Math.round(s / 3600)} h`
  const d = Math.round(s / 86400)
  return d === 1 ? 'ayer' : `hace ${d} días`
}

export default function NotificationBell({ compact = false }: { compact?: boolean }) {
  const navigate = useNavigate()
  const [items, setItems] = useState<Notif[]>([])
  const [unread, setUnread] = useState(0)
  const [open, setOpen] = useState(false)
  const [now, setNow] = useState(0)
  const btn = useRef<HTMLButtonElement>(null)
  const [pos, setPos] = useState<{ top?: number; bottom?: number; left: number } | null>(null)

  const load = useCallback(() => {
    api.get<{ items: Notif[]; unread: number }>('/api/notifications?limit=30')
      .then((r) => { setItems(r.data.items); setUnread(r.data.unread); setNow(Date.now()) })
      .catch(() => { /* sin conexión: se reintenta */ })
  }, [])

  useEffect(() => {
    load()
    const t = setInterval(() => { if (!document.hidden) load() }, 30_000)
    return () => clearInterval(t)
  }, [load])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  const toggle = () => {
    if (!open && btn.current) {
      const r = btn.current.getBoundingClientRect()
      const width = Math.min(380, window.innerWidth - 16)
      const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8))
      // Si no cabe abajo (botón al pie del menú), se abre hacia arriba
      setPos(window.innerHeight - r.bottom > 440 ? { top: r.bottom + 8, left } : { bottom: window.innerHeight - r.top + 8, left })
      load()
    }
    setOpen((o) => !o)
  }

  const markAll = async () => {
    setItems((xs) => xs.map((x) => ({ ...x, read: true }))); setUnread(0)
    await api.post('/api/notifications/read', { all: true }).catch(() => {})
  }

  const openOne = async (n: Notif) => {
    if (!n.read) {
      setItems((xs) => xs.map((x) => (x.id === n.id ? { ...x, read: true } : x)))
      setUnread((u) => Math.max(0, u - 1))
      api.post('/api/notifications/read', { ids: [n.id] }).catch(() => {})
    }
    if (n.link) { setOpen(false); navigate(n.link) }
  }

  const label = unread ? `Avisos: ${unread} sin leer` : 'Avisos'

  return (
    <>
      <button ref={btn} className={`bell-btn ${compact ? 'bell-btn--compact' : ''}`} onClick={toggle} aria-label={label} title={label} aria-expanded={open}>
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.73 21a2 2 0 0 1-3.46 0" />
        </svg>
        {unread > 0 && <span className="bell-badge">{unread > 99 ? '99+' : unread}</span>}
      </button>
      {open && pos && createPortal(
        <>
          <div className="bell-backdrop" onMouseDown={() => setOpen(false)} />
          <div className="bell-panel" role="dialog" aria-label="Avisos" style={pos}>
            <div className="bell-head">
              <b>Avisos</b>
              {unread > 0 && <button className="btn btn-ghost btn-sm" onClick={markAll}>Marcar todo como leído</button>}
            </div>
            <ul className="bell-list">
              {items.length === 0 && <li className="bell-empty">Sin avisos por ahora. Aquí aparecerán las caídas, problemas con backups y las novedades del panel.</li>}
              {items.map((n) => (
                <li key={n.id}>
                  <button className={`bell-item ${n.read ? '' : 'unread'} bell-item--${n.level}`} onClick={() => openOne(n)}>
                    <span className="bell-ico" aria-hidden>{KIND_ICON[n.kind] ?? ICON[n.level] ?? 'ℹ️'}</span>
                    <span className="bell-text">
                      <span className="bell-title">{n.title}</span>
                      {n.body && <span className="bell-body">{n.body}</span>}
                      <span className="bell-time">{ago(n.created_at, now)}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <div className="bell-foot">
              <button className="btn btn-ghost btn-sm" onClick={() => { setOpen(false); navigate('/novedades') }}>Ver novedades del panel</button>
            </div>
          </div>
        </>,
        document.body,
      )}
    </>
  )
}
