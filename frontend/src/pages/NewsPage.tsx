// =========================================================
// NOVEDADES — Lo que cambió en el panel, día por día
// (sale de los cambios guardados en el repositorio)
// =========================================================

import { useEffect, useMemo, useState } from 'react'
import DashboardLayout from '../layouts/DashboardLayout'
import PageHelp from '../components/PageHelp'
import { api, getApiError } from '../services/api'

interface Change { hash: string; subject: string; body: string; date: string }

const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

/** "H3.1: paleta Ctrl+K…" → etiqueta "H3.1" + texto */
function splitTag(subject: string): { tag: string | null; text: string } {
  const m = /^([A-Z]\d+(?:\.\d+)?(?: \([^)]*\))?):\s*(.+)$/.exec(subject)
  return m ? { tag: m[1], text: m[2] } : { tag: null, text: subject }
}

function dayLabel(iso: string): string {
  const d = new Date(iso)
  return d.toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
}

export default function NewsPage() {
  const [items, setItems] = useState<Change[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [open, setOpen] = useState<Set<string>>(new Set())

  useEffect(() => {
    api.get<{ items: Change[] }>('/api/changelog/recent?limit=150')
      .then((r) => setItems(r.data.items))
      .catch((e) => { setItems([]); setError(getApiError(e, 'No se pudieron cargar las novedades')) })
  }, [])

  const groups = useMemo(() => {
    const nq = norm(q.trim())
    const list = (items ?? []).filter((c) => !nq || norm(`${c.subject} ${c.body}`).includes(nq))
    const out: { day: string; label: string; items: Change[] }[] = []
    for (const c of list) {
      const day = c.date.slice(0, 10)
      const last = out[out.length - 1]
      if (last?.day === day) last.items.push(c)
      else out.push({ day, label: dayLabel(c.date), items: [c] })
    }
    return out
  }, [items, q])

  const toggle = (h: string) => setOpen((s) => { const n = new Set(s); if (n.has(h)) n.delete(h); else n.add(h); return n })

  return (
    <DashboardLayout>
      <div className="dashboard-content">
        <div className="page-header">
          <div>
            <h1 className="page-title">Novedades</h1>
            <p className="page-subtitle">Todo lo que se fue mejorando en el panel</p>
          </div>
        </div>

        <PageHelp id="novedades">
          Cada vez que el panel se actualiza, los cambios aparecen aquí y en la campanita. Toca un cambio para ver el detalle.
        </PageHelp>

        <div className="news-search">
          <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar (ej. «backups», «Terraria», «Ctrl+K»)…" aria-label="Buscar en las novedades" />
        </div>

        {items === null && <p className="news-empty">Cargando…</p>}
        {error && <p className="news-empty">{error}</p>}
        {items && !error && groups.length === 0 && (
          <p className="news-empty">{q ? `Nada con «${q}».` : 'No se encontró el historial de cambios del panel.'}</p>
        )}

        <div className="news-feed">
          {groups.map((g) => (
            <section key={g.day} className="news-day">
              <h2 className="news-day-title">{g.label}</h2>
              <ul className="news-list">
                {g.items.map((c) => {
                  const { tag, text } = splitTag(c.subject)
                  const isOpen = open.has(c.hash)
                  return (
                    <li key={c.hash} className="card news-item">
                      <button className="news-head" onClick={() => c.body && toggle(c.hash)} aria-expanded={c.body ? isOpen : undefined} disabled={!c.body}>
                        {tag && <span className="news-tag">{tag}</span>}
                        <span className="news-text">{text}</span>
                        {c.body && <span className="news-more" aria-hidden>{isOpen ? '−' : '+'}</span>}
                      </button>
                      {isOpen && <p className="news-body">{c.body}</p>}
                      <span className="news-meta">{new Date(c.date).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })} · {c.hash}</span>
                    </li>
                  )
                })}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </DashboardLayout>
  )
}
