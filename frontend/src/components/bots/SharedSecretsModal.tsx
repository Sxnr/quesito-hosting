// =========================================================
// Secretos compartidos entre bots (solo admin): crear, cambiar
// el valor, elegir qué bots lo reciben y borrar. El valor nunca
// vuelve al navegador: solo se ven los últimos 4 caracteres.
// =========================================================

import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { api, getApiError } from '../../services/api'
import { toast } from '../Toast'

interface Secret { id: number; name: string; description: string | null; hint: string; updatedAt: string; usedBy: number[] }
interface BotRef { id: number; name: string }

const NAME_RE = /^[A-Z_][A-Z0-9_]{0,63}$/

export default function SharedSecretsModal({ onClose }: { onClose: () => void }) {
  const [secrets, setSecrets] = useState<Secret[]>([])
  const [bots, setBots] = useState<BotRef[]>([])
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState<Secret | 'new' | null>(null)
  const [name, setName] = useState('')
  const [value, setValue] = useState('')
  const [desc, setDesc] = useState('')
  const [chosen, setChosen] = useState<number[]>([])
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const { data } = await api.get('/api/bots/secrets')
      setSecrets(data.secrets)
      setBots(data.bots)
    } catch (e) { toast.error(getApiError(e)) } finally { setLoading(false) }
  }, [])
  useEffect(() => { void load() }, [load])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const open = (s: Secret | 'new') => {
    setEditing(s)
    setName(s === 'new' ? '' : s.name)
    setDesc(s === 'new' ? '' : s.description ?? '')
    setValue('')
    setShow(false)
    setChosen(s === 'new' ? [] : s.usedBy)
  }

  const save = async () => {
    const n = name.trim().toUpperCase()
    if (!NAME_RE.test(n)) { toast.error('El nombre va en MAYÚSCULAS, con números y _ (por ejemplo OPENAI_API_KEY)'); return }
    if (editing === 'new' && !value) { toast.error('Escribe el valor del secreto'); return }
    setBusy(true)
    try {
      if (editing === 'new') {
        await api.post('/api/bots/secrets', { name: n, value, description: desc })
        const { data } = await api.get('/api/bots/secrets')
        const created = (data.secrets as Secret[]).find((s) => s.name === n)
        if (created && chosen.length) await api.put(`/api/bots/secrets/${created.id}`, { bots: chosen })
      } else if (editing) {
        const { data } = await api.put(`/api/bots/secrets/${editing.id}`, {
          name: n, description: desc, bots: chosen, ...(value ? { value } : {}),
        })
        if (data.restartNeeded?.length) toast.info('Reinicia los bots encendidos que lo usan para que tomen el cambio')
      }
      toast.success('Secreto guardado')
      setEditing(null)
      await load()
    } catch (e) { toast.error(getApiError(e)) } finally { setBusy(false) }
  }

  const remove = async (s: Secret) => {
    if (!confirm(`¿Borrar ${s.name}? ${s.usedBy.length ? `Lo usan ${s.usedBy.length} bot(s): dejarán de recibirlo.` : ''}`)) return
    try {
      await api.delete(`/api/bots/secrets/${s.id}`)
      toast.success('Secreto borrado')
      await load()
    } catch (e) { toast.error(getApiError(e)) }
  }

  const botName = (id: number) => bots.find((b) => b.id === id)?.name ?? `#${id}`

  return createPortal(
    <div className="mc-modal-overlay" onClick={onClose}>
      <div className="mc-modal ss-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Secretos compartidos">
        <div className="mc-modal-header">
          <h2 className="mc-modal-title">Secretos compartidos</h2>
          <button className="mc-modal-close" onClick={onClose} aria-label="Cerrar">✕</button>
        </div>
        <div className="ss-body">
          {!editing && (
            <>
              <p className="bot-config-hint">
                Guarda una vez un token o clave de API y dáselo a varios bots. Se guarda cifrado; si lo cambias aquí,
                cambia para todos los bots que lo usan.
              </p>
              {loading ? <div className="skeleton" style={{ height: 100 }} /> : secrets.length === 0 ? (
                <div className="ss-empty">Todavía no hay secretos.</div>
              ) : (
                <ul className="ss-list">
                  {secrets.map((s) => (
                    <li key={s.id}>
                      <div className="ss-main">
                        <code>{s.name}</code>
                        <span className="br-muted">{s.hint}</span>
                        {s.description && <span className="ss-desc">{s.description}</span>}
                        <span className="ss-used">
                          {s.usedBy.length ? `Lo usan: ${s.usedBy.map(botName).join(', ')}` : 'Ningún bot lo usa todavía'}
                        </span>
                      </div>
                      <div className="ss-actions">
                        <button className="btn btn-ghost btn-sm" onClick={() => open(s)}>Editar</button>
                        <button className="btn btn-ghost btn-sm ss-del" onClick={() => remove(s)} aria-label={`Borrar ${s.name}`}>Borrar</button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              <button className="btn btn-primary" onClick={() => open('new')}>+ Nuevo secreto</button>
            </>
          )}

          {editing && (
            <div className="ss-form">
              <div className="form-group">
                <label className="form-label">Nombre de la variable</label>
                <input className="input br-mono" value={name} placeholder="OPENAI_API_KEY"
                  onChange={(e) => setName(e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '_'))} />
              </div>
              <div className="form-group">
                <label className="form-label">Valor {editing !== 'new' && <span className="br-muted">(vacío = no cambiarlo)</span>}</label>
                <div className="ss-value">
                  <input className="input br-mono" type={show ? 'text' : 'password'} value={value} autoComplete="off"
                    placeholder={editing === 'new' ? 'Pega aquí el token o la clave' : 'Escribe uno nuevo para reemplazarlo'}
                    onChange={(e) => setValue(e.target.value)} />
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShow((v) => !v)}>{show ? 'Ocultar' : 'Ver'}</button>
                </div>
              </div>
              <div className="form-group">
                <label className="form-label">Para qué es <span className="br-muted">(opcional)</span></label>
                <input className="input" value={desc} maxLength={200} onChange={(e) => setDesc(e.target.value)} placeholder="Clave de la API de clima" />
              </div>
              <div className="form-group">
                <label className="form-label">Qué bots lo reciben</label>
                {bots.length === 0 ? <p className="bot-config-hint">No hay bots.</p> : (
                  <div className="br-secrets">
                    {bots.map((b) => (
                      <label key={b.id} className="br-check">
                        <input type="checkbox" checked={chosen.includes(b.id)}
                          onChange={(e) => setChosen((c) => e.target.checked ? [...c, b.id] : c.filter((x) => x !== b.id))} />
                        {b.name}
                      </label>
                    ))}
                  </div>
                )}
              </div>
              <div className="ss-form-actions">
                <button className="btn btn-ghost" onClick={() => setEditing(null)}>Cancelar</button>
                <button className="btn btn-primary" onClick={save} disabled={busy}>{busy ? <span className="spinner" /> : 'Guardar'}</button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}
