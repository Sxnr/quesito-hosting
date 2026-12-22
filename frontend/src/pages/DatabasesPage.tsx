// =========================================================
// DATABASES PAGE — Gestión nativa de instancias de BD
// =========================================================

import PageHelp from '../components/PageHelp'
import { useState, useEffect } from 'react'
import DashboardLayout from '../layouts/DashboardLayout'
import {
  listDatabases, createDatabase, deleteDatabase,
  startDatabase, stopDatabase, restartDatabase,
  resetDbPassword, openAdminer, exportSql,
  type DBInstance,
} from '../services/databases'
import { toast } from '../components/Toast'
import { getApiError } from '../services/api'
import ServerIdentity, { StatePill } from '../components/ServerIdentity'
import CopyField from '../components/CopyField'
import SqlConsole from '../components/databases/SqlConsole'
import {
  IconDatabase, IconDownload, IconExternal, IconKey, IconPlay, IconPlus, IconRestart, IconStop, IconTrash, IconTerminal,
} from '../components/icons'

type Engine = DBInstance['engine']

const ENGINES: Record<Engine, { label: string; version: string; hint: string }> = {
  postgresql: { label: 'PostgreSQL', version: '16',    hint: 'La más completa, ideal para apps' },
  mariadb:    { label: 'MariaDB',    version: '10.11', hint: 'Compatible con MySQL, liviana' },
  mysql:      { label: 'MySQL',      version: '8.0',   hint: 'La clásica de WordPress y PHP' },
}
const ENGINE_LABEL: Record<string, string> = Object.fromEntries(
  Object.entries(ENGINES).map(([k, v]) => [k, v.label]))

/** Cadena de conexión lista para pegar en un .env */
function connUrl(db: DBInstance): string {
  const pass = encodeURIComponent(db.db_password)
  return db.engine === 'postgresql'
    ? `postgresql://${db.db_user}:${pass}@127.0.0.1:${db.port}/${db.db_user}`
    : `mysql://${db.db_user}:${pass}@127.0.0.1:${db.port}`
}

export default function DatabasesPage() {
  const [items, setItems]     = useState<DBInstance[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError]     = useState<string | null>(null)

  // Formulario de creación
  const [name, setName]       = useState('')
  const [engine, setEngine]   = useState<Engine>('postgresql')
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

  const [consoleId, setConsoleId] = useState<number | null>(null)
  const consoleDb = items.find(d => d.id === consoleId) ?? null

  const quickExport = async (db: DBInstance) => {
    try { await exportSql(db.id, null); flash('Exportación descargada', true) }
    catch { flash('No se pudo exportar: abre la Consola SQL para ver el detalle', false) }
  }

  const askDelete = (db: DBInstance) => {
    if (!window.confirm(`¿Eliminar la base "${db.name}"? Se borran todos sus datos y no se puede deshacer.`)) return
    act(() => deleteDatabase(db.id), 'Base eliminada')
  }

  const pickEngine = (e: Engine) => { setEngine(e); setVersion(ENGINES[e].version) }

  return (
    <DashboardLayout>
      <div className="dashboard-content game-database">

        <div className="page-header">
          <div>
            <h1 className="page-title">Bases de Datos</h1>
            <p className="page-subtitle">PostgreSQL, MariaDB y MySQL nativos, listos para tus bots y páginas</p>
          </div>
        </div>

        <PageHelp id="databases">
          Cada base corre en el servidor con <strong>su propio puerto, usuario y contraseña</strong>. Copia los datos de
          conexión en tu bot o página (desde el mismo servidor se usa <code>127.0.0.1</code>), ábrela en
          <strong> Adminer</strong> para ver y editar tablas, y saca <strong>respaldos</strong> cuando quieras.
        </PageHelp>

        {error && <div className="login-error">{error}</div>}

        {/* Crear */}
        <form className="db-create card" onSubmit={e => { e.preventDefault(); handleCreate() }}>
          <div className="db-create-head">
            <span className="section-title">Nueva base de datos</span>
          </div>
          <div className="db-engines" role="radiogroup" aria-label="Motor">
            {(Object.keys(ENGINES) as Engine[]).map(k => (
              <button type="button" key={k} role="radio" aria-checked={engine === k}
                className={`db-engine${engine === k ? ' is-active' : ''}`} onClick={() => pickEngine(k)}>
                <span className="db-engine-name">{ENGINES[k].label}</span>
                <span className="db-engine-hint">{ENGINES[k].hint}</span>
              </button>
            ))}
          </div>
          <div className="db-create-row">
            <label className="db-field db-field--grow">
              <span>Nombre</span>
              <input className="input" placeholder="ej. tienda, bot-musica" value={name} onChange={e => setName(e.target.value)} />
            </label>
            <label className="db-field db-field--version">
              <span>Versión</span>
              <input className="input" value={version} onChange={e => setVersion(e.target.value)} />
            </label>
            <button type="submit" className="btn btn-primary db-create-btn" disabled={busy || !name.trim()}>
              <IconPlus size={15} /> {busy ? 'Creando…' : 'Crear base'}
            </button>
          </div>
        </form>

        {/* Lista */}
        <div className="db-grid">
          {loading ? (
            <div className="card skeleton" style={{ height: 220 }} />
          ) : items.length === 0 ? (
            <div className="card db-empty">
              <IconDatabase size={28} />
              <strong>Todavía no hay bases</strong>
              <span>Elige un motor arriba, ponle nombre y presiona Crear base.</span>
            </div>
          ) : items.map(db => {
            const online = db.status === 'online'
            return (
              <article key={db.id} className="mc-instance-card db-card">
                <div className="mc-instance-card-header">
                  <ServerIdentity game="database" state={db.status} name={db.name}
                    meta={`${ENGINE_LABEL[db.engine] ?? db.engine} ${db.version}`} />
                  <StatePill state={db.status} />
                </div>

                <div className="db-conn">
                  <CopyField label="Host" value={`127.0.0.1:${db.port}`} />
                  <CopyField label="Usuario" value={db.db_user} />
                  <CopyField label="Clave" value={db.db_password} secret />
                  <CopyField label="URL" value={connUrl(db)} secret />
                </div>

                <div className="db-tools">
                  <button className="db-tool" disabled={!online}
                    title={online ? 'Ver y editar tablas en el navegador' : 'Inicia la base primero'}
                    onClick={() => adminer(db.id)}><IconExternal size={14} /> Adminer</button>
                  <button className="db-tool" aria-expanded={consoleId === db.id}
                    onClick={() => setConsoleId(consoleId === db.id ? null : db.id)}>
                    <IconTerminal size={14} /> {consoleId === db.id ? 'Cerrar consola' : 'Consola SQL'}</button>
                  <button className="db-tool" disabled={!online} title={online ? 'Descargar todo como .sql' : 'Inicia la base primero'}
                    onClick={() => quickExport(db)}>
                    <IconDownload size={14} /> Exportar .sql</button>
                  <button className="db-tool" onClick={() => {
                    if (window.confirm('¿Generar una contraseña nueva? Tendrás que actualizarla en tus bots o páginas.')) {
                      act(() => resetDbPassword(db.id), 'Contraseña nueva lista')
                    }
                  }}><IconKey size={14} /> Nueva clave</button>
                </div>

                <div className="mc-instance-actions">
                  {online ? (
                    <button className="mc-btn mc-btn--danger mc-btn--sm" onClick={() => act(() => stopDatabase(db.id), 'Detenida')}>
                      <IconStop size={12} /> Detener</button>
                  ) : (
                    <button className="mc-btn mc-btn--success mc-btn--sm" onClick={() => act(() => startDatabase(db.id), 'Iniciada')}>
                      <IconPlay size={12} /> Iniciar</button>
                  )}
                  {online && (
                    <button className="mc-btn mc-btn--ghost mc-btn--sm" onClick={() => act(() => restartDatabase(db.id), 'Reiniciada')}>
                      <IconRestart size={13} /> Reiniciar</button>
                  )}
                  <button className="mc-btn mc-btn--ghost mc-btn--sm mc-btn--icon db-del" aria-label={`Eliminar ${db.name}`}
                    title="Eliminar" onClick={() => askDelete(db)}><IconTrash /></button>
                </div>
              </article>
            )
          })}
        </div>

        {consoleDb && (
          <section className="web-files sq-panel">
            <div className="web-files-head">
              <h2>Consola SQL de {consoleDb.name}</h2>
              <span>Consultas, tablas, historial, e importar o exportar <code>.sql</code>.</span>
            </div>
            <SqlConsole key={consoleDb.id} db={consoleDb} />
          </section>
        )}

      </div>
    </DashboardLayout>
  )
}
