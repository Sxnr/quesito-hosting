// =========================================================
// Buscar en los registros guardados en disco: texto, tipo de
// línea (errores, avisos, panel), rango de fechas y descarga de
// lo filtrado. Sirve para bots y servidores de juegos.
// =========================================================

import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, getApiError } from '../../services/api'
import { toast } from '../Toast'
import { getStoredUser } from '../../services/auth'

type Prefix = 'minecraft' | 'terraria' | 'teamspeak' | 'bots'
type Level = 'error' | 'warn' | 'info' | 'panel'
interface Hit { time: string | null; level: Level; text: string }

const LEVELS: Array<{ id: Level; label: string }> = [
  { id: 'error', label: 'Errores' },
  { id: 'warn', label: 'Avisos' },
  { id: 'panel', label: 'Panel' },
  { id: 'info', label: 'Normal' },
]

const RANGES = [
  { id: 'all', label: 'Todo' },
  { id: '1h', label: 'Última hora' },
  { id: '24h', label: 'Últimas 24 h' },
  { id: '7d', label: 'Últimos 7 días' },
  { id: 'custom', label: 'Elegir fechas' },
] as const
type Range = typeof RANGES[number]['id']

const RANGE_MS: Partial<Record<Range, number>> = { '1h': 3600_000, '24h': 86400_000, '7d': 7 * 86400_000 }

function highlight(text: string, q: string): React.ReactNode {
  if (!q) return text
  const i = text.toLowerCase().indexOf(q.toLowerCase())
  if (i < 0) return text
  return <>{text.slice(0, i)}<mark>{text.slice(i, i + q.length)}</mark>{highlight(text.slice(i + q.length), q)}</>
}

export default function LogSearch({ prefix, id }: { prefix: Prefix; id: number }) {
  const isAdmin = getStoredUser()?.role === 'admin'
  const [q, setQ] = useState('')
  const [regex, setRegex] = useState(false)
  const [levels, setLevels] = useState<Level[]>([])
  const [range, setRange] = useState<Range>('24h')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [hits, setHits] = useState<Hit[] | null>(null)
  const [stats, setStats] = useState<{ total: number; scanned: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const params = useCallback(() => {
    const p = new URLSearchParams()
    if (q.trim()) p.set('q', q.trim())
    if (regex) p.set('regex', '1')
    if (levels.length) p.set('levels', levels.join(','))
    if (range === 'custom') {
      if (from) p.set('from', new Date(from).toISOString())
      if (to) p.set('to', new Date(to).toISOString())
    } else if (RANGE_MS[range]) {
      p.set('from', new Date(Date.now() - RANGE_MS[range]!).toISOString())
    }
    return p
  }, [q, regex, levels, range, from, to])

  const search = useCallback(async () => {
    setBusy(true)
    setError(null)
    try {
      const p = params()
      p.set('limit', '1000')
      const { data } = await api.get(`/api/${prefix}/${id}/logs/search?${p}`)
      setHits(data.hits)
      setStats({ total: data.total, scanned: data.scanned })
    } catch (e) {
      setError(getApiError(e))
    } finally {
      setBusy(false)
    }
  }, [params, prefix, id])

  // Primera búsqueda al abrir; luego al cambiar filtros (no el texto)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void search() }, [levels, range, prefix, id])

  const download = async () => {
    try {
      const p = params()
      p.set('download', '1')
      const res = await api.get<Blob>(`/api/${prefix}/${id}/logs/search?${p}`, { responseType: 'blob' })
      const url = URL.createObjectURL(res.data)
      const a = document.createElement('a')
      a.href = url
      a.download = `${prefix}-${id}-filtrado-${new Date().toISOString().slice(0, 10)}.log`
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
    } catch (e) {
      toast.error(getApiError(e))
    }
  }

  const counts = useMemo(() => {
    const c: Record<Level, number> = { error: 0, warn: 0, info: 0, panel: 0 }
    for (const h of hits ?? []) c[h.level]++
    return c
  }, [hits])

  const toggleLevel = (l: Level) =>
    setLevels((cur) => (cur.includes(l) ? cur.filter((x) => x !== l) : [...cur, l]))

  return (
    <div className="ls-wrap card">
      <form className="ls-bar" onSubmit={(e) => { e.preventDefault(); void search() }}>
        <input className="input ls-q" placeholder={regex ? 'Expresión regular, p. ej. (token|login).*fail' : 'Buscar texto…'}
          value={q} onChange={(e) => setQ(e.target.value)} aria-label="Texto a buscar" />
        <button className="btn btn-primary" disabled={busy}>{busy ? <span className="spinner" /> : 'Buscar'}</button>
        <button type="button" className="btn btn-ghost" onClick={download} title="Descarga solo las líneas que coinciden">
          ⬇ Descargar filtrado
        </button>
      </form>

      <div className="ls-filters">
        <div className="ls-chips" role="group" aria-label="Tipo de línea">
          {LEVELS.map((l) => (
            <button key={l.id} type="button" aria-pressed={levels.includes(l.id)}
              className={`ls-chip ls-chip--${l.id} ${levels.includes(l.id) ? 'on' : ''}`}
              onClick={() => toggleLevel(l.id)}>
              {l.label}{hits && <span className="ls-count">{counts[l.id]}</span>}
            </button>
          ))}
        </div>
        <select className="input ls-range" value={range} onChange={(e) => setRange(e.target.value as Range)} aria-label="Fechas">
          {RANGES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
        </select>
        {isAdmin && (
          <label className="ls-regex">
            <input type="checkbox" checked={regex} onChange={(e) => setRegex(e.target.checked)} /> Expresión regular
          </label>
        )}
      </div>

      {range === 'custom' && (
        <div className="ls-dates">
          <label>Desde <input className="input" type="datetime-local" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label>Hasta <input className="input" type="datetime-local" value={to} onChange={(e) => setTo(e.target.value)} /></label>
          <button className="btn btn-ghost btn-sm" onClick={() => void search()}>Aplicar</button>
        </div>
      )}

      {error && <div className="login-error">{error}</div>}
      {stats && (
        <p className="ls-stats">
          {stats.total === 0 ? 'Nada coincide' : stats.total > (hits?.length ?? 0)
            ? `${stats.total.toLocaleString('es-CL')} coincidencias; se muestran las últimas ${hits?.length.toLocaleString('es-CL')}`
            : `${stats.total.toLocaleString('es-CL')} coincidencias`}
          {' '}· {stats.scanned.toLocaleString('es-CL')} líneas revisadas
        </p>
      )}

      <div className="ls-lines" role="log">
        {hits?.map((h, i) => (
          <div key={i} className={`ls-line ls-line--${h.level}`}>{highlight(h.text, regex ? '' : q.trim())}</div>
        ))}
        {hits && !hits.length && !busy && <div className="ls-empty">No hay líneas con esos filtros.</div>}
      </div>
    </div>
  )
}
