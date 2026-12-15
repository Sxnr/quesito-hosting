// =========================================================
// Auto-deploy de un bot: webhook de GitHub (push → redeploy)
// =========================================================

import { useCallback, useEffect, useState } from 'react'
import { api, getApiError } from '../../services/api'
import { toast } from '../Toast'
import { can } from '../../utils/access'
import type { Access } from '../../utils/access'

interface HookState {
  enabled: boolean
  path: string
  branch: string | null
  currentBranch: string | null
  commit: string | null
  last: { at: string; ok: boolean; message: string; commit?: string } | null
}

function Copy({ value, label }: { value: string; label: string }) {
  return (
    <div className="bot-hook-field">
      <span>{label}</span>
      <code title={value}>{value}</code>
      <button type="button" className="btn btn-ghost btn-sm"
        onClick={() => navigator.clipboard.writeText(value).then(() => toast.success('Copiado'), () => toast.error('No se pudo copiar'))}>
        Copiar
      </button>
    </div>
  )
}

export default function BotAutoDeploy({ botId, access }: { botId: number; access: Access | undefined }) {
  const [st, setSt] = useState<HookState | null>(null)
  const [secret, setSecret] = useState<string | null>(null)
  const [branch, setBranch] = useState('')
  const [busy, setBusy] = useState(false)
  const manage = can(access, 'files')

  const load = useCallback(async () => {
    try {
      const { data } = await api.get<HookState>(`/api/bots/${botId}/webhook`)
      setSt(data)
      setBranch(data.branch ?? '')
    } catch { setSt(null) }
  }, [botId])
  useEffect(() => { void load() }, [load])

  const enable = async () => {
    setBusy(true)
    try {
      const { data } = await api.post<{ secret: string }>(`/api/bots/${botId}/webhook`, { branch: branch.trim() || null })
      setSecret(data.secret)
      toast.success('Auto-deploy activado: copia el secreto ahora')
      await load()
    } catch (e) { toast.error(getApiError(e, 'No se pudo activar')) }
    finally { setBusy(false) }
  }

  const saveBranch = async () => {
    try { await api.put(`/api/bots/${botId}/webhook`, { branch: branch.trim() || null }); toast.success('Rama guardada'); await load() }
    catch (e) { toast.error(getApiError(e, 'No se pudo guardar')) }
  }

  const disable = async () => {
    if (!window.confirm('¿Desactivar el auto-deploy? GitHub dejará de poder actualizar el bot.')) return
    try { await api.delete(`/api/bots/${botId}/webhook`); setSecret(null); toast.success('Auto-deploy desactivado'); await load() }
    catch (e) { toast.error(getApiError(e, 'No se pudo desactivar')) }
  }

  if (!st) return null
  const url = window.location.origin + st.path
  const follows = st.branch || st.currentBranch || 'la rama actual'

  return (
    <div className="card bot-config-card">
      <h3 className="bot-form-title">Auto-deploy desde GitHub</h3>
      <p className="bot-config-hint">
        Cada <b>push</b> a <b>{follows}</b> actualiza el bot solo: git pull → npm install → build → reinicio
        (si estaba prendido). Todo se ve en la Consola.
      </p>

      {st.enabled ? (
        <>
          <Copy label="Payload URL" value={url} />
          <div className="bot-hook-field"><span>Content type</span><code>application/json</code></div>
          {secret
            ? <Copy label="Secret" value={secret} />
            : <div className="bot-hook-field"><span>Secret</span><code>•••••• (se muestra solo al generarlo)</code></div>}
          {secret && (
            <p className="bot-config-hint bot-hook-warn">
              Guárdalo ahora: no se vuelve a mostrar. En GitHub: <b>Settings → Webhooks → Add webhook</b>, pega la URL
              y el secreto, y elige <b>Just the push event</b>.
            </p>
          )}
          {st.last && (
            <p className={`bot-hook-last ${st.last.ok ? 'ok' : 'bad'}`}>
              {st.last.ok ? '✓' : '✗'} Último deploy {new Date(st.last.at).toLocaleString('es-CL')}
              {st.last.commit ? <> · <code>{st.last.commit}</code></> : null} · {st.last.message}
            </p>
          )}
          {manage && (
            <div className="bot-hook-actions">
              <input className="input" placeholder={`Rama (vacío = ${st.currentBranch ?? 'actual'})`}
                value={branch} onChange={e => setBranch(e.target.value)} />
              <button className="btn btn-ghost" onClick={saveBranch}>Guardar rama</button>
              <button className="btn btn-ghost" disabled={busy} onClick={enable}>Nuevo secreto</button>
              <button className="btn btn-danger" onClick={disable}>Desactivar</button>
            </div>
          )}
        </>
      ) : manage ? (
        <div className="bot-hook-actions">
          <input className="input" placeholder={`Rama (vacío = ${st.currentBranch ?? 'actual'})`}
            value={branch} onChange={e => setBranch(e.target.value)} />
          <button className="btn btn-primary" disabled={busy} onClick={enable}>
            {busy ? <span className="spinner" /> : 'Activar auto-deploy'}
          </button>
        </div>
      ) : (
        <p className="bot-config-hint">Desactivado. Un usuario con permiso de administrar el bot puede activarlo.</p>
      )}
    </div>
  )
}
