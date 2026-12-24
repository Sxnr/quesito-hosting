// =========================================================
// Modal — Rol, contraseña y permisos por servidor de un usuario
// =========================================================

import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { api, getApiError } from '../../services/api'
import { toast } from '../Toast'
import { LEVEL_HELP, LEVEL_LABEL, type Level } from '../../utils/access'

type Game = 'minecraft' | 'terraria' | 'teamspeak' | 'bot'

interface PermRow { game: Game; server_id: number; level: Level }
interface ServerRef { id: number; name: string }

const GAME_LABEL: Record<Game, string> = { minecraft: 'Minecraft', terraria: 'Terraria', teamspeak: 'TeamSpeak', bot: 'Bots' }
const LEVELS: Level[] = ['view', 'operate', 'manage', 'files', 'owner']
const key = (g: Game, id: number) => `${g}:${id}`

export default function UserAccessModal({
  user,
  isSelf,
  onClose,
  onChanged,
}: {
  user: { id: number; username: string; role: 'admin' | 'viewer' }
  isSelf: boolean
  onClose: () => void
  onChanged: () => void
}) {
  const [servers, setServers] = useState<Record<Game, ServerRef[]> | null>(null)
  const [levels, setLevels] = useState<Record<string, Level>>({})
  const [role, setRole] = useState(user.role)
  const [password, setPassword] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    api.get(`/api/settings/users/${user.id}/permissions`)
      .then(({ data }) => {
        setServers(data.servers)
        const map: Record<string, Level> = {}
        for (const p of data.permissions as PermRow[]) map[key(p.game, p.server_id)] = p.level
        setLevels(map)
      })
      .catch((err) => {
        toast.error(getApiError(err, 'No se pudieron cargar los permisos'))
        onClose()
      })
  }, [user.id, onClose])

  const total = useMemo(() => Object.keys(levels).length, [levels])

  const setLevel = (g: Game, id: number, lvl: Level | '') =>
    setLevels((prev) => {
      const next = { ...prev }
      if (lvl) next[key(g, id)] = lvl
      else delete next[key(g, id)]
      return next
    })

  const save = async () => {
    if (password && password.length < 8) {
      toast.error('La contraseña nueva debe tener al menos 8 caracteres')
      return
    }
    setSaving(true)
    try {
      const body: { role?: string; password?: string } = {}
      if (role !== user.role) body.role = role
      if (password) body.password = password
      if (Object.keys(body).length) await api.put(`/api/settings/users/${user.id}`, body)

      if (role === 'viewer') {
        const permissions = Object.entries(levels).map(([k, level]) => {
          const [game, id] = k.split(':')
          return { game, server_id: Number(id), level }
        })
        await api.put(`/api/settings/users/${user.id}/permissions`, { permissions })
      }
      toast.success('Usuario actualizado')
      onChanged()
      onClose()
    } catch (err) {
      toast.error(getApiError(err, 'No se pudo guardar'))
    } finally {
      setSaving(false)
    }
  }

  // Portal al body: un padre con transform rompería el position: fixed
  return createPortal(
    <div className="mc-modal-overlay" onClick={onClose}>
      <div className="mc-modal ua-modal" onClick={(e) => e.stopPropagation()}>
        <div className="mc-modal-header">
          <h2 className="mc-modal-title">{user.username}</h2>
          <button className="mc-modal-close" onClick={onClose} aria-label="Cerrar">✕</button>
        </div>

        <div className="ua-body">
          <div className="ua-row">
            <div className="form-group">
              <label className="form-label">Rol</label>
              <select className="input" value={role} disabled={isSelf}
                onChange={(e) => setRole(e.target.value as 'admin' | 'viewer')}>
                <option value="viewer">Amigo: solo sus servidores</option>
                <option value="admin">Admin: todo el panel</option>
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Nueva contraseña <span className="ua-muted">(opcional)</span></label>
              <input className="input" type="password" value={password} minLength={8}
                placeholder="Dejar vacío para no cambiarla" autoComplete="new-password"
                onChange={(e) => setPassword(e.target.value)} />
            </div>
          </div>

          {role === 'admin' ? (
            <p className="ua-note">Un admin ve y maneja todos los servidores, usuarios y el servidor completo.</p>
          ) : (
            <>
              <details className="ua-legend">
                <summary>¿Qué permite cada nivel?</summary>
                <ul>
                  {LEVELS.map((l) => (
                    <li key={l}><strong>{LEVEL_LABEL[l]}:</strong> {LEVEL_HELP[l]}</li>
                  ))}
                </ul>
                <p>Crear o borrar servidores, el dominio, la RAM, Java, los puertos y el resto del panel quedan siempre para los admin.</p>
              </details>

              {!servers ? (
                <p className="ua-muted">Cargando servidores…</p>
              ) : (
                (Object.keys(GAME_LABEL) as Game[]).map((g) => (
                  <div key={g} className="ua-group">
                    <h3 className="ua-group-title">{GAME_LABEL[g]}</h3>
                    {!servers[g]?.length ? (
                      <p className="ua-muted">No hay servidores.</p>
                    ) : (
                      servers[g].map((srv) => {
                        const lvl = levels[key(g, srv.id)] ?? ''
                        return (
                          <div key={srv.id} className={`ua-server ${lvl ? 'ua-server--on' : ''}`}>
                            <span className="ua-server-name">{srv.name}</span>
                            <select className="input ua-select" value={lvl}
                              onChange={(e) => setLevel(g, srv.id, e.target.value as Level | '')}>
                              <option value="">Sin acceso</option>
                              {LEVELS.map((l) => <option key={l} value={l}>{LEVEL_LABEL[l]}</option>)}
                            </select>
                          </div>
                        )
                      })
                    )}
                  </div>
                ))
              )}
              {(Object.values(levels).includes('files') || Object.values(levels).includes('owner')) && (
                <p className="ua-warn">
                  Con <strong>Archivos</strong> o <strong>Dueño</strong> puede subir plugins, mods o código que corre en tu servidor{Object.values(levels).includes('owner') ? ', y el Dueño además puede borrarlo' : ''}. Dalo solo a gente de confianza.
                </p>
              )}
            </>
          )}
        </div>

        <div className="mc-modal-footer">
          <span className="ua-muted">{role === 'viewer' ? `${total} servidor${total === 1 ? '' : 'es'} con acceso` : ''}</span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="mc-btn mc-btn--ghost" onClick={onClose}>Cancelar</button>
            <button className="mc-btn mc-btn--primary" onClick={save} disabled={saving || !servers}>
              {saving ? 'Guardando…' : 'Guardar'}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}
