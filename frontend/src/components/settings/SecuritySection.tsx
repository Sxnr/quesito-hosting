// =========================================================
// SEGURIDAD — Estado de protección del servidor (solo admin)
// Relay anti-DDoS, fugas de IP en el DNS, firewall, SSH…
// =========================================================

import { useCallback, useEffect, useState } from 'react'
import { api, getApiError } from '../../services/api'

type State = 'ok' | 'warn' | 'bad' | 'unknown'
interface Check { id: string; title: string; state: State; detail: string; fix?: string }
interface Status { checks: Check[]; score: number; relay: boolean; at: string }

const ICON: Record<State, string> = { ok: '✔', warn: '!', bad: '✕', unknown: '?' }

export default function SecuritySection() {
  const [data, setData] = useState<Status | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const load = useCallback(async (force = false) => {
    setLoading(true)
    try {
      const r = await api.get<Status>('/api/settings/security', { params: force ? { force: 1 } : {} })
      setData(r.data)
      setError(null)
    } catch (err) {
      setError(getApiError(err, 'No se pudo revisar la seguridad'))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  const tone = !data ? '' : data.score >= 85 ? 'sec-score--ok' : data.score >= 55 ? 'sec-score--warn' : 'sec-score--bad'

  return (
    <div className="settings-card card">
      <div className="settings-card-header">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z" />
        </svg>
        <span>Seguridad y anti-DDoS</span>
        <button className="btn btn-ghost btn-sm" style={{ marginLeft: 'auto' }} onClick={() => load(true)} disabled={loading}>
          {loading ? 'Revisando…' : 'Revisar ahora'}
        </button>
      </div>

      {error && <div className="sec-error">{error}</div>}

      {data && (
        <>
          <div className="sec-head">
            <div className={`sec-score ${tone}`}>{data.score}<small>/100</small></div>
            <p>
              {data.relay
                ? 'Los jugadores entran por el relay: tu IP de casa no se publica.'
                : 'Sin relay, los jugadores se conectan directo a tu casa. Un ataque DDoS dejaría sin internet a todo el hogar. Lo más importante es activar el relay.'}
            </p>
          </div>
          <ul className="sec-list">
            {data.checks.map((c) => (
              <li key={c.id} className={`sec-item sec-item--${c.state}`}>
                <span className="sec-dot" aria-label={c.state}>{ICON[c.state]}</span>
                <div>
                  <div className="sec-title">{c.title}</div>
                  <div className="sec-detail">{c.detail}</div>
                  {c.fix && c.state !== 'ok' && <div className="sec-fix">→ {c.fix}</div>}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}
