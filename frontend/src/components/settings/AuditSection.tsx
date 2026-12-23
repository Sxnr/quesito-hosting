// =========================================================
// REGISTRO DE ACTIVIDAD — Quién hizo qué en el panel (solo admin)
// =========================================================

import { useCallback, useEffect, useState } from 'react'
import { api, getApiError } from '../../services/api'

interface Entry {
  id: number
  at: string
  username: string | null
  ip: string | null
  method: string
  route: string
  target_kind: string | null
  target_id: number | null
  target_name: string | null
  title: string
  detail: string | null
  status: number
}

const KINDS: [string, string][] = [
  ['', 'Todo'], ['minecraft', 'Minecraft'], ['terraria', 'Terraria'], ['teamspeak', 'TeamSpeak'],
  ['bot', 'Bots'], ['database', 'Bases de datos'], ['web', 'Web'], ['user', 'Usuarios'], ['auth', 'Inicios de sesión'],
]

const KIND_LABEL: Record<string, string> = Object.fromEntries(KINDS.filter(([k]) => k))

export default function AuditSection({ user, onClearUser }: { user?: { id: number; username: string } | null; onClearUser?: () => void } = {}) {
  const [entries, setEntries] = useState<Entry[]>([])
  const [more, setMore] = useState(false)
  const [kind, setKind] = useState('')
  const [failed, setFailed] = useState(false)
  const [q, setQ] = useState('')
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const userId = user?.id
  const load = useCallback(async (before?: number) => {
    setLoading(true)
    try {
      const { data } = await api.get<{ entries: Entry[]; more: boolean }>('/api/audit', {
        params: { limit: 40, kind: kind || undefined, failed: failed ? 1 : undefined, q: search || undefined, user: userId, before },
      })
      setEntries((prev) => (before ? [...prev, ...data.entries] : data.entries))
      setMore(data.more)
      setError(null)
    } catch (err) {
      setError(getApiError(err, 'No se pudo cargar el registro'))
    } finally {
      setLoading(false)
    }
  }, [kind, failed, search, userId])

  useEffect(() => { void load() }, [load])

  // Busca al dejar de escribir
  useEffect(() => {
    const t = setTimeout(() => setSearch(q.trim()), 350)
    return () => clearTimeout(t)
  }, [q])

  return (
    <div className="settings-card card" id="audit">
      <div className="settings-card-header">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <path d="M9 5h11M9 12h11M9 19h11M4 5h.01M4 12h.01M4 19h.01" />
        </svg>
        <span>Registro de actividad</span>
        <button className="btn btn-ghost btn-sm" style={{ marginLeft: 'auto' }} onClick={() => load()} disabled={loading}>
          {loading ? 'Cargando…' : 'Actualizar'}
        </button>
      </div>

      <p className="audit-help">Todo lo que se cambió desde el panel: quién, desde qué IP, sobre qué servidor y si funcionó.</p>

      {user && (
        <div className="audit-user">
          Mostrando solo lo que hizo <b>{user.username}</b>
          <button className="btn btn-ghost btn-sm" onClick={onClearUser}>Ver todo</button>
        </div>
      )}

      <div className="audit-filters">
        <select className="input" value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Filtrar por sección">
          {KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <input className="input" placeholder="Buscar usuario, servidor, IP…" value={q} onChange={(e) => setQ(e.target.value)} />
        <label className="audit-check">
          <input type="checkbox" checked={failed} onChange={(e) => setFailed(e.target.checked)} /> Solo fallidos
        </label>
      </div>

      {error && <div className="sec-error">{error}</div>}

      <ul className="audit-list">
        {entries.map((e) => (
          <li key={e.id} className={`audit-row ${e.status >= 400 ? 'audit-row--bad' : ''}`}>
            <span className={`audit-dot ${e.status >= 400 ? 'bad' : 'ok'}`} aria-label={e.status >= 400 ? 'falló' : 'ok'} />
            <div className="audit-main">
              <div className="audit-title">
                <b>{e.title}</b>
                {e.target_name && <span className="audit-target">{e.target_kind ? `${KIND_LABEL[e.target_kind] ?? e.target_kind} · ` : ''}{e.target_name}</span>}
                {e.status >= 400 && <span className="audit-status">error {e.status}</span>}
              </div>
              {e.detail && <div className="audit-detail">{e.detail}</div>}
              <div className="audit-meta">
                <span>{e.username ?? 'desconocido'}</span>
                {e.ip && <span>{e.ip}</span>}
                <time dateTime={e.at}>{new Date(e.at).toLocaleString('es-CL')}</time>
              </div>
            </div>
          </li>
        ))}
        {!loading && entries.length === 0 && <li className="audit-empty">Sin registros con estos filtros.</li>}
      </ul>

      {more && (
        <button className="btn btn-ghost btn-sm audit-more" disabled={loading} onClick={() => load(entries[entries.length - 1]?.id)}>
          Ver más antiguos
        </button>
      )}
    </div>
  )
}
