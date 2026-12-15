// =========================================================
// DATABASES PAGE — Gestión nativa de instancias de BD
// =========================================================

import { useState, useEffect } from 'react'
import DashboardLayout from '../layouts/DashboardLayout'
import {
  listDatabases, createDatabase, deleteDatabase,
  startDatabase, stopDatabase, restartDatabase,
  backupDatabase, restoreDatabase, resetDbPassword, openAdminer,
  type DBInstance,
} from '../services/databases'
import { toast } from '../components/Toast'
import { getApiError } from '../services/api'
import '../styles/databases.css'

const ENGINE_LABEL: Record<string, string> = {
  postgresql: 'PostgreSQL', mariadb: 'MariaDB', mysql: 'MySQL',
}

export default function DatabasesPage() {
  const [items, setItems]     = useState<DBInstance[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError]     = useState<string | null>(null)

  // Formulario de creación
  const [name, setName]       = useState('')
  const [engine, setEngine]   = useState('postgresql')
  const [version, setVersion] = useState('16')
  const [busy, setBusy]       = useState(false)

  const load = async () => {
    try { setItems(await listDatabases()); setError(null) }
    catch { setError('Error cargando instancias') }
    finally { setLoading(false) }
  }
  useEffect(() => { load() }, [])
  useEffect(() => {
    // Nginx manda aquí si la sesión de Adminer venció
    const q = new URLSearchParams(window.location.search)
    if (q.get('adminer') === 'expirado') {
      toast.error('La sesión de Adminer venció. Ábrelo de nuevo desde la base.')
      window.history.replaceState(null, '', window.location.pathname)
    }
  }, [])

  const adminer = async (id: number) => {
    // La pestaña se abre al tiro (si no, el navegador la bloquea) y después se dirige
    const tab = window.open('about:blank', '_blank')
    try {
      const url = await openAdminer(id)
      if (tab) tab.location.assign(url)
      else window.location.assign(url)
    } catch (e) {
      tab?.close()
      flash(getApiError(e, 'No se pudo abrir Adminer'), false)
    }
  }

  const flash = (msg: string, ok: boolean) => {
    if (ok) toast.success(msg)
    else toast.error(msg)
  }

  const handleCreate = async () => {
    if (!name.trim()) return flash('Nombre requerido', false)
    setBusy(true)
    try { await createDatabase({ name, engine, version }); flash('Instancia creada', true); setName('') }
    catch (e) { flash(getApiError(e, 'Error al crear'), false) }
    finally { setBusy(false); load() }
  }

  const act = async (fn: () => Promise<unknown>, msg: string) => {
    try { await fn(); flash(msg, true) }
    catch (e) { flash(getApiError(e, 'Error'), false) }
    finally { load() }
  }

  const handleRestore = async (id: number, file: File | undefined) => {
    if (!file) return
    try { await restoreDatabase(id, file); flash('Restauración iniciada', true) }
    catch (e) { flash(getApiError(e, 'Error al restaurar'), false) }
  }

  return (
    <DashboardLayout>
      <div className="dashboard-content">

        <div className="page-header">
          <div>
            <h1 className="page-title">Bases de Datos</h1>
            <p className="page-subtitle">Instancias nativas en el servidor (PostgreSQL / MariaDB / MySQL)</p>
        <div className="page-help">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <circle cx="12" cy="12" r="10" />
            <line x1="12" y1="16" x2="12" y2="12" />
            <line x1="12" y1="8" x2="12.01" y2="8" />
          </svg>
          <span>
            Crea y administra <strong>bases de datos nativas</strong> en el servidor (no es Docker). Cada instancia corre
            con su propio puerto y usuario. Desde aquí puedes activar/desactivar la instancia, abrir puertos en el firewall,
            generar <strong>backups</strong> y descargarlos. Ideal para apps, bots y sitios web.
          </span>
        </div>
          </div>
        </div>

        {error && <div className="login-error">{error}</div>}

        {/* Crear */}
        <div className="db-create card">
          <span className="section-title">Nueva instancia</span>
          <div className="db-create-row">
            <input className="input" placeholder="Nombre" value={name} onChange={e => setName(e.target.value)} />
            <select className="input" value={engine} onChange={e => setEngine(e.target.value)}>
              <option value="postgresql">PostgreSQL</option>
              <option value="mariadb">MariaDB</option>
              <option value="mysql">MySQL</option>
            </select>
            <input className="input" placeholder="Versión (label)" value={version} onChange={e => setVersion(e.target.value)} />
            <button className="btn btn-primary" onClick={handleCreate} disabled={busy}>
              {busy ? 'Creando…' : 'Crear'}
            </button>
          </div>
        </div>

        {/* Lista */}
        <div className="db-grid">
          {loading ? (
            <div className="card skeleton" style={{ height: 120 }} />
          ) : items.length === 0 ? (
            <div className="card db-empty">No hay instancias. Crea una para empezar.</div>
          ) : items.map(db => (
            <div key={db.id} className="db-card card">
              <div className="db-card-head">
                <span className="db-card-name">{db.name}</span>
                <span className={`badge ${db.status === 'online' ? 'badge-online' : 'badge-offline'}`}>{db.status}</span>
              </div>
              <div className="db-card-meta">
                <span>{ENGINE_LABEL[db.engine]} · v{db.version}</span>
                <span>Puerto {db.port}</span>
                <span>Usuario: <code>{db.db_user}</code></span>
              </div>
              <div className="db-card-actions">
                {db.status === 'online' ? (
                  <button className="btn btn-ghost" onClick={() => act(() => stopDatabase(db.id), 'Detenido')}>Detener</button>
                ) : (
                  <button className="btn btn-primary" onClick={() => act(() => startDatabase(db.id), 'Iniciado')}>Iniciar</button>
                )}
                <button className="btn btn-ghost" onClick={() => act(() => restartDatabase(db.id), 'Reiniciado')}>Reiniciar</button>
                <button className="btn btn-ghost" disabled={db.status !== 'online'}
                  title={db.status !== 'online' ? 'Inicia la base primero' : 'Ver y editar tablas en el navegador'}
                  onClick={() => adminer(db.id)}>Adminer</button>
                <button className="btn btn-ghost" onClick={() => act(() => backupDatabase(db.id, `backup-${Date.now()}.sql`), 'Respaldo listo')}>Backup</button>
                <label className="btn btn-ghost db-upload">
                  Restaurar
                  <input type="file" accept=".sql" hidden onChange={e => handleRestore(db.id, e.target.files?.[0])} />
                </label>
                <button className="btn btn-ghost" onClick={() => act(() => resetDbPassword(db.id).then(() => load()), 'Contraseña rotada')}>Rotar pass</button>
                <button className="btn btn-danger" onClick={() => act(() => deleteDatabase(db.id), 'Eliminada')}>Eliminar</button>
              </div>
            </div>
          ))}
        </div>

      </div>
    </DashboardLayout>
  )
}
