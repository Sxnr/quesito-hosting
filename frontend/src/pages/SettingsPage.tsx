// =========================================================
// SETTINGS PAGE — Configuración y gestión de usuarios
// =========================================================

import { Fragment, useState, type FormEvent } from 'react'
import DashboardLayout from '../layouts/DashboardLayout'
import { useSettings, type UserProfile }  from '../hooks/useSettings'
import UserAccessModal from '../components/settings/UserAccessModal'
import SecuritySection from '../components/settings/SecuritySection'
import TwoFactorSection from '../components/settings/TwoFactorSection'
import AuditSection from '../components/settings/AuditSection'
import ChangesSection from '../components/settings/ChangesSection'
import SessionsSection, { SessionList, type SessionRow } from '../components/settings/SessionsSection'
import { timeAgo } from '../utils/timeAgo'
import StorageSection from '../components/settings/StorageSection'
import QuesiCatSection from '../components/settings/QuesiCatSection'
import { toast } from '../components/Toast'
import { api, getApiError } from '../services/api'

// ── Sub-componente: Cambio de contraseña ─────────────────
function PasswordSection({
  onSave,
}: {
  onSave: (current: string, next: string) => Promise<void>
}) {
  const [current,  setCurrent]  = useState('')
  const [next,     setNext]     = useState('')
  const [confirm,  setConfirm]  = useState('')
  const [saving,   setSaving]   = useState(false)

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (next !== confirm) {
      toast.error('Las contraseñas nuevas no coinciden')
      return
    }
    setSaving(true)
    try {
      await onSave(current, next)
      toast.success('Contraseña actualizada correctamente')
      setCurrent(''); setNext(''); setConfirm('')
    } catch (err) {
      toast.error(getApiError(err, 'Error al cambiar la contraseña'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="settings-card card">
      <div className="settings-card-header">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none"
          stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <rect x="3" y="11" width="18" height="11" rx="2"/>
          <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
        </svg>
        <span>Cambiar Contraseña</span>
      </div>

      <form className="settings-form" onSubmit={handleSubmit}>
        <div className="form-group">
          <label htmlFor="current-pass" className="form-label">Contraseña actual</label>
          <input
            id="current-pass"
            type="password"
            className="input"
            value={current}
            onChange={e => setCurrent(e.target.value)}
            autoComplete="current-password"
            required
          />
        </div>

        <div className="form-group">
          <label htmlFor="new-pass" className="form-label">Nueva contraseña</label>
          <input
            id="new-pass"
            type="password"
            className="input"
            placeholder="Mínimo 8 caracteres"
            value={next}
            onChange={e => setNext(e.target.value)}
            autoComplete="new-password"
            minLength={8}
            required
          />
        </div>

        <div className="form-group">
          <label htmlFor="confirm-pass" className="form-label">Confirmar nueva contraseña</label>
          <input
            id="confirm-pass"
            type="password"
            className="input"
            value={confirm}
            onChange={e => setConfirm(e.target.value)}
            autoComplete="new-password"
            required
          />
        </div>

        <button type="submit" className="btn btn-primary" disabled={saving}>
          {saving ? <><span className="spinner" /> Guardando...</> : 'Actualizar contraseña'}
        </button>
      </form>
    </div>
  )
}

// ── Sub-componente: Gestión de usuarios ──────────────────
function UsersSection({
  users,
  currentUserId,
  onCreate,
  onDelete,
  onChanged,
  onActivity,
}: {
  users:         ReturnType<typeof useSettings>['users']
  currentUserId: number
  onCreate:      (u: string, p: string, r: 'admin' | 'viewer') => Promise<{ user?: UserProfile }>
  onDelete:      (id: number) => Promise<void>
  onChanged:     () => void
  onActivity:    (u: UserProfile) => void
}) {
  const [editing, setEditing] = useState<UserProfile | null>(null)
  const [sessionsOf, setSessionsOf] = useState<{ user: UserProfile; list: SessionRow[] } | null>(null)

  const showSessions = async (u: UserProfile) => {
    if (sessionsOf?.user.id === u.id) { setSessionsOf(null); return }
    try {
      const { data } = await api.get<{ sessions: SessionRow[] }>(`/api/settings/users/${u.id}/sessions`)
      setSessionsOf({ user: u, list: data.sessions })
    } catch (err) { toast.error(getApiError(err, 'No se pudieron cargar las sesiones')) }
  }

  const logoutAll = async (u: UserProfile) => {
    if (!confirm(`¿Cerrar todas las sesiones de "${u.username}"? Tendrá que volver a entrar con su contraseña.`)) return
    try {
      const { data } = await api.post<{ closed: number }>(`/api/settings/users/${u.id}/logout-all`)
      toast.success(`${data.closed} sesión(es) cerrada(s)`)
      setSessionsOf(null)
      onChanged()
    } catch (err) { toast.error(getApiError(err, 'No se pudieron cerrar')) }
  }
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [role,     setRole]     = useState<'admin' | 'viewer'>('viewer')
  const [creating, setCreating] = useState(false)
  const [deleting, setDeleting] = useState<number | null>(null)

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault()
    setCreating(true)
    try {
      const res = await onCreate(username, password, role)
      toast.success(`Usuario '${username}' creado correctamente`)
      setUsername(''); setPassword('')
      // A un amigo recién creado se le asignan sus servidores altiro
      if (res?.user && res.user.role === 'viewer') setEditing(res.user)
    } catch (err) {
      toast.error(getApiError(err, 'Error al crear el usuario'))
    } finally {
      setCreating(false)
    }
  }

  // Quita la verificación en dos pasos de otro usuario (si perdió el celular)
  const handleReset2fa = async (id: number, name: string) => {
    if (!confirm(`¿Quitar la verificación en dos pasos de "${name}"? Podrá entrar solo con su contraseña hasta que la vuelva a activar.`)) return
    try {
      await api.put(`/api/settings/users/${id}`, { reset2fa: true })
      toast.success(`2FA de '${name}' desactivado`)
      onChanged()
    } catch (err) {
      toast.error(getApiError(err, 'No se pudo quitar el 2FA'))
    }
  }

  const handleDelete = async (id: number, name: string) => {
    if (!confirm(`¿Eliminar al usuario "${name}"? Esta acción no se puede deshacer.`)) return
    setDeleting(id)
    try {
      await onDelete(id)
      toast.success(`Usuario '${name}' eliminado`)
    } catch (err) {
      toast.error(getApiError(err, 'Error al eliminar el usuario'))
    } finally {
      setDeleting(null)
    }
  }

  return (
    <div className="settings-card card">
      <div className="settings-card-header">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none"
          stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/>
          <circle cx="9" cy="7" r="4"/>
          <path d="M23 21v-2a4 4 0 0 0-3-3.87"/>
          <path d="M16 3.13a4 4 0 0 1 0 7.75"/>
        </svg>
        <span>Gestión de Usuarios</span>
      </div>

      {/* Lista de usuarios actuales */}
      <div className="users-list">
        {users.map(u => (
          <Fragment key={u.id}>
          <div className="user-row">
            <div className="user-row-info">
              {/* Avatar con inicial */}
              <div className="user-avatar">
                {u.username[0].toUpperCase()}
              </div>
              <div>
                <span className="user-name">{u.username}</span>
                {u.id === currentUserId && (
                  <span className="user-you"> (tú)</span>
                )}
                <span className="user-seen">
                  {u.last_seen ? `Activo ${timeAgo(u.last_seen)}` : 'Sin entrar todavía'}
                  {u.open_sessions ? ` · ${u.open_sessions} sesión${u.open_sessions === 1 ? '' : 'es'}` : ''}
                </span>
              </div>
            </div>
            <div className="user-row-actions">
              <span className={`badge ${u.role === 'admin' ? 'badge-online' : 'badge-info'}`}>
                {u.role === 'admin' ? 'admin' : 'amigo'}
              </span>
              {u.totp_enabled && <span className="badge badge-online" title="Verificación en dos pasos activa">2FA</span>}
              {u.role === 'viewer' && (
                <span className="user-perm-count">
                  {u.permission_count ?? 0} servidor{u.permission_count === 1 ? '' : 'es'}
                </span>
              )}
              <button className="btn btn-ghost btn-sm" onClick={() => setEditing(u)}>
                {u.role === 'viewer' ? 'Permisos' : 'Editar'}
              </button>
              <button className="btn btn-ghost btn-sm" onClick={() => onActivity(u)}>Actividad</button>
              {!!u.open_sessions && u.id !== currentUserId && (
                <button className="btn btn-ghost btn-sm" onClick={() => showSessions(u)}>
                  {sessionsOf?.user.id === u.id ? 'Ocultar' : 'Sesiones'}
                </button>
              )}
              {u.totp_enabled && u.id !== currentUserId && (
                <button className="btn btn-ghost btn-sm" onClick={() => handleReset2fa(u.id, u.username)}>
                  Quitar 2FA
                </button>
              )}
              {/* Solo puede eliminar otros usuarios, no a sí mismo */}
              {u.id !== currentUserId && (
                <button
                  className="btn btn-ghost user-delete-btn"
                  onClick={() => handleDelete(u.id, u.username)}
                  disabled={deleting === u.id}
                >
                  {deleting === u.id ? <span className="spinner" /> : (
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none"
                      stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                      <polyline points="3 6 5 6 21 6"/>
                      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
                      <path d="M10 11v6M14 11v6"/>
                      <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>
                    </svg>
                  )}
                </button>
              )}
            </div>
          </div>
          {sessionsOf?.user.id === u.id && (
            <div className="user-sessions">
              <SessionList sessions={sessionsOf.list} />
              <button className="btn btn-ghost btn-sm" onClick={() => logoutAll(u)}>Cerrar todas sus sesiones</button>
            </div>
          )}
          </Fragment>
        ))}
      </div>

      {/* Separador */}
      <div className="settings-divider" />

      {/* Formulario para crear usuario */}
      <p className="settings-subsection-title">Crear nuevo usuario</p>

      <form className="settings-form settings-form--row" onSubmit={handleCreate}>
        <div className="form-group" style={{ flex: 2 }}>
          <label className="form-label">Nombre de usuario</label>
          <input
            type="text"
            className="input"
            placeholder="ej: juanito"
            value={username}
            onChange={e => setUsername(e.target.value)}
            required
          />
        </div>

        <div className="form-group" style={{ flex: 2 }}>
          <label className="form-label">Contraseña</label>
          <input
            type="password"
            className="input"
            placeholder="Mínimo 8 caracteres"
            value={password}
            onChange={e => setPassword(e.target.value)}
            minLength={8}
            required
          />
        </div>

        <div className="form-group" style={{ flex: 1 }}>
          <label className="form-label">Rol</label>
          <select
            className="input"
            value={role}
            onChange={e => setRole(e.target.value as 'admin' | 'viewer')}
          >
            <option value="viewer">Amigo</option>
            <option value="admin">Admin</option>
          </select>
        </div>

        <div className="form-group form-group--btn">
          <label className="form-label">&nbsp;</label>
          <button type="submit" className="btn btn-primary" disabled={creating}>
            {creating ? <span className="spinner" /> : (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none"
                stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <line x1="12" y1="5" x2="12" y2="19"/>
                <line x1="5" y1="12" x2="19" y2="12"/>
              </svg>
            )}
            Crear
          </button>
        </div>
      </form>
      <p className="settings-hint">
        Un <strong>amigo</strong> solo ve los servidores que le asignes en <strong>Permisos</strong>, con el nivel que elijas.
      </p>

      {editing && (
        <UserAccessModal
          user={editing}
          isSelf={editing.id === currentUserId}
          onClose={() => setEditing(null)}
          onChanged={onChanged}
        />
      )}
    </div>
  )
}

// ── Página principal ─────────────────────────────────────
export default function SettingsPage() {
  const { profile, users, loading, changePassword, createUser, deleteUser, refetchUsers } = useSettings()
  const [auditUser, setAuditUser] = useState<{ id: number; username: string } | null>(null)

  return (
    <DashboardLayout>
      <div className="dashboard-content">

        {/* ── Header ─────────────────────────────────── */}
        <div className="page-header">
          <div>
            <h1 className="page-title">Configuración</h1>
            <p className="page-subtitle">Gestiona tu cuenta y los usuarios del sistema</p>
          </div>
          {profile && (
            <div className="profile-badge card">
              <div className="user-avatar user-avatar--lg">
                {profile.username[0].toUpperCase()}
              </div>
              <div>
                <span className="user-name">{profile.username}</span>
                <span className={`badge ${profile.role === 'admin' ? 'badge-online' : 'badge-info'}`}>
                  {profile.role === 'admin' ? 'admin' : 'amigo'}
                </span>
              </div>
            </div>
          )}
        </div>

        {loading ? (
          <div className="settings-skeleton">
            <div className="card" style={{ padding: 'var(--space-6)' }}>
              <div className="skeleton skeleton-heading" />
              <div className="skeleton skeleton-text" />
              <div className="skeleton skeleton-text" />
              <div className="skeleton skeleton-text" style={{ width: '60%' }} />
            </div>
          </div>
        ) : (
          <div className="settings-grid">
            {/* Cambio de contraseña — siempre visible */}
            <PasswordSection onSave={changePassword} />

            {/* Verificación en dos pasos — cada usuario la suya */}
            <TwoFactorSection />

            {/* Seguridad del servidor — solo admin */}
            <SessionsSection />

            <QuesiCatSection />

            {profile?.role === 'admin' && <SecuritySection />}

            {/* Gestión de usuarios — solo admin */}
            {profile?.role === 'admin' && (
              <UsersSection
                users={users}
                currentUserId={profile.id}
                onCreate={createUser}
                onDelete={deleteUser}
                onChanged={refetchUsers}
                onActivity={(u) => { setAuditUser({ id: u.id, username: u.username }); setTimeout(() => document.getElementById('audit')?.scrollIntoView({ behavior: 'smooth' }), 50) }}
              />
            )}

            {/* Copia fuera de casa, verificación y limpieza — solo admin */}
            {profile?.role === 'admin' && <StorageSection />}

            {/* Registro de actividad — solo admin */}
            {profile?.role === 'admin' && <ChangesSection />}
            {profile?.role === 'admin' && <AuditSection user={auditUser} onClearUser={() => setAuditUser(null)} />}
          </div>
        )}

      </div>
    </DashboardLayout>
  )
}