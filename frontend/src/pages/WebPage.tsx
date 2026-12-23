// =========================================================
// WEB PAGE — Sitios web nativos (Nginx + PHP opcional)
// Crear desde plantilla, página en blanco o repositorio Git;
// archivos con el mismo explorador que los juegos.
// =========================================================

import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import DashboardLayout from '../layouts/DashboardLayout'
import PageHelp from '../components/PageHelp'
import FileManager from '../components/files/FileManager'
import WebSiteSettings from '../components/web/WebSiteSettings'
import ServerIdentity, { StatePill } from '../components/ServerIdentity'
import {
  IconExternal, IconFolder, IconLock, IconPlay, IconPlus, IconRestart, IconSettings, IconStop, IconTrash,
} from '../components/icons'
import {
  getWebInfo, createSite, deleteSite, startSite, stopSite, enableSsl, disableSsl,
  listWebTemplates, gitPullSite, getPhpVersions, type WebSite, type WebTemplate,
} from '../services/web'
import { toast } from '../components/Toast'
import { getApiError } from '../services/api'

type Source = 'template' | 'blank' | 'git'

const SOURCES: { id: Source; label: string; hint: string }[] = [
  { id: 'template', label: 'Plantilla',       hint: 'Un diseño listo para editar' },
  { id: 'blank',    label: 'En blanco',       hint: 'Sube tus propios archivos o un .zip' },
  { id: 'git',      label: 'Repositorio Git', hint: 'Clona tu sitio y actualízalo con un clic' },
]

export default function WebPage() {
  const [sites, setSites]     = useState<WebSite[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError]     = useState<string | null>(null)
  const [domain, setDomain]   = useState<string | null>(null)
  const [templates, setTemplates] = useState<WebTemplate[]>([])

  // Formulario
  const [name, setName]     = useState('')
  const [useSub, setUseSub] = useState(true)
  const [source, setSource] = useState<Source>('template')
  const [tpl, setTpl]       = useState('')
  const [repo, setRepo]     = useState('')
  const [repoToken, setRepoToken] = useState('')
  const [showToken, setShowToken] = useState(false)
  const [php, setPhp]       = useState(false)
  const [phpVersions, setPhpVersions] = useState<string[]>([])
  const [phpVer, setPhpVer] = useState('')
  const [busy, setBusy]     = useState(false)

  const [working, setWorking] = useState<number | null>(null)
  const [openId, setOpenId]   = useState<number | null>(null)
  const [panel, setPanel]     = useState<'files' | 'settings'>('files')
  const toggle = (id: number, p: 'files' | 'settings') => {
    if (openId === id && panel === p) setOpenId(null)
    else { setOpenId(id); setPanel(p) }
  }

  const load = async () => {
    try {
      const info = await getWebInfo()
      setSites(info.sites); setDomain(info.subdomains ? info.domain : null); setError(null)
    }
    catch { setError('Error cargando sitios') }
    finally { setLoading(false) }
  }
  useEffect(() => {
    load()
    listWebTemplates().then(t => { setTemplates(t); if (t[0]) setTpl(t[0].id) }).catch(() => {})
    getPhpVersions().then(v => { setPhpVersions(v); setPhpVer(v[0] ?? '') }).catch(() => {})
  }, [])

  const chosenTpl = templates.find(t => t.id === tpl)
  const phpForced = source === 'template' && !!chosenTpl?.php
  const sub = !!domain && useSub

  const handleCreate = async () => {
    if (!name.trim()) return toast.error(sub ? 'Escribe el subdominio' : 'Escribe el dominio')
    if (source === 'git' && !repo.trim()) return toast.error('Pega la URL del repositorio')
    setBusy(true)
    try {
      const r = await createSite({
        ...(sub ? { subdomain: name.trim() } : { name: name.trim() }),
        phpEnabled: phpForced || php, phpVersion: phpVer || '8.2',
        ...(source === 'template' && tpl ? { template: tpl } : {}),
        ...(source === 'git' ? { repo: repo.trim(), ...(repoToken.trim() ? { repoToken: repoToken.trim() } : {}) } : {}),
      }) as { site?: WebSite }
      toast.success('Sitio creado. Publícalo cuando quieras que se vea.')
      setName(''); setRepo(''); setRepoToken(''); setShowToken(false)
      if (r.site) { setOpenId(r.site.id); setPanel(source === 'git' ? 'settings' : 'files') }
    }
    catch (e) { toast.error(getApiError(e, 'Error al crear')) }
    finally { setBusy(false); load() }
  }

  const act = async (id: number, fn: () => Promise<string | void>, msg: string) => {
    setWorking(id)
    try { const extra = await fn(); toast.success(extra ? `${msg}: ${extra}` : msg) }
    catch (e) { toast.error(getApiError(e, 'Error')) }
    finally { setWorking(null); load() }
  }

  const askDelete = (s: WebSite) => {
    if (!window.confirm(`¿Eliminar "${s.name}"? Se borran todos sus archivos y no se puede deshacer.`)) return
    if (openId === s.id) setOpenId(null)
    act(s.id, async () => { await deleteSite(s.id) }, 'Sitio eliminado')
  }

  const pull = (s: WebSite) => act(s.id, async () => {
    const r = await gitPullSite(s.id)
    return r.output.split('\n').filter(Boolean).slice(-1)[0]
  }, 'Actualizado desde Git')

  const opened = sites.find(s => s.id === openId) ?? null

  return (
    <DashboardLayout>
      <div className="dashboard-content game-web">

        <div className="page-header">
          <div>
            <h1 className="page-title">Web Hosting</h1>
            <p className="page-subtitle">Páginas web en tu servidor, con HTTPS gratis y PHP si lo necesitas</p>
          </div>
        </div>

        <PageHelp id="web">
          Elige una <strong>dirección</strong>, parte de una <strong>plantilla</strong>, de cero o desde tu
          <strong> repositorio de GitHub</strong>, y presiona <strong>Publicar</strong>. Puedes subir un <code>.zip</code> con
          tu sitio y descomprimirlo en el explorador de archivos. Ya publicado, activa <strong>HTTPS</strong> con un clic.
        </PageHelp>

        {error && <div className="login-error">{error}</div>}

        {/* ── Crear ── */}
        <form className="db-create card" onSubmit={e => { e.preventDefault(); handleCreate() }}>
          <span className="section-title">Nuevo sitio</span>

          <div className="web-step">
            <span className="web-step-label">1 · Dirección</span>
            <div className="web-address">
              {domain && (
                <div className="web-seg" role="radiogroup" aria-label="Tipo de dirección">
                  <button type="button" role="radio" aria-checked={useSub} className={useSub ? 'is-active' : ''} onClick={() => setUseSub(true)}>Subdominio gratis</button>
                  <button type="button" role="radio" aria-checked={!useSub} className={!useSub ? 'is-active' : ''} onClick={() => setUseSub(false)}>Dominio propio</button>
                </div>
              )}
              {sub ? (
                <span className="web-sub-input">
                  <input className="input" placeholder="misitio" value={name} onChange={e => setName(e.target.value)} aria-label="Subdominio" />
                  <span className="web-sub-suffix">.{domain}</span>
                </span>
              ) : (
                <input className="input web-domain" placeholder="misitio.com" value={name} onChange={e => setName(e.target.value)} aria-label="Dominio" />
              )}
            </div>
          </div>

          <div className="web-step">
            <span className="web-step-label">2 · Contenido</span>
            <div className="db-engines" role="radiogroup" aria-label="Contenido inicial">
              {SOURCES.map(s => (
                <button type="button" key={s.id} role="radio" aria-checked={source === s.id}
                  className={`db-engine${source === s.id ? ' is-active' : ''}`} onClick={() => setSource(s.id)}>
                  <span className="db-engine-name">{s.label}</span>
                  <span className="db-engine-hint">{s.hint}</span>
                </button>
              ))}
            </div>

            <AnimatePresence mode="wait" initial={false}>
              <motion.div key={source}
                initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}>
                {source === 'template' && (
                  <div className="web-templates" role="radiogroup" aria-label="Plantilla">
                    {templates.map(t => (
                      <label key={t.id} className={`web-template${tpl === t.id ? ' is-active' : ''}`}>
                        <input type="radio" name="tpl" checked={tpl === t.id} onChange={() => setTpl(t.id)} />
                        <span>
                          <span className="web-template-name">{t.name}{t.php && <em>PHP</em>}</span>
                          <span className="web-template-desc">{t.description}</span>
                        </span>
                      </label>
                    ))}
                  </div>
                )}
                {source === 'git' && (
                  <label className="db-field web-repo">
                    <span>URL del repositorio</span>
                    <input className="input" placeholder="https://github.com/usuario/mi-sitio.git" value={repo}
                      onChange={e => setRepo(e.target.value)} spellCheck={false} />
                    <small>Se publica la raíz del repositorio (con su <code>index.html</code> o <code>index.php</code>). Si usa build (React, Vite…), lo configuras después en <b>Publicación y PHP</b>.</small>
                  </label>
                )}
                {source === 'git' && (!showToken ? (
                  <button type="button" className="web-token-toggle" onClick={() => setShowToken(true)}>🔒 ¿El repositorio es privado?</button>
                ) : (
                  <div className="web-token">
                    <label className="db-field web-repo">
                      <span>Token de acceso (repo privado)</span>
                      <input className="input" type="password" autoComplete="off" placeholder="github_pat_…" value={repoToken}
                        onChange={e => setRepoToken(e.target.value)} spellCheck={false} />
                    </label>
                    <ol className="web-token-steps">
                      <li>En GitHub: tu foto → <b>Settings</b> → <b>Developer settings</b> → <b>Personal access tokens</b> → <b>Fine-grained tokens</b> → <b>Generate new token</b>.</li>
                      <li>En <b>Repository access</b> elige <b>Only select repositories</b> y marca solo este repo.</li>
                      <li>En <b>Permissions</b> → <b>Contents</b> elige <b>Read-only</b>. Nada más.</li>
                      <li>Genera, copia el token y pégalo aquí. Queda guardado solo en tu servidor.</li>
                    </ol>
                  </div>
                ))}
              </motion.div>
            </AnimatePresence>
          </div>

          <div className="web-create-foot">
            <label className={`web-php-toggle${phpForced ? ' is-locked' : ''}`}>
              <input type="checkbox" checked={phpForced || php} disabled={phpForced} onChange={e => setPhp(e.target.checked)} />
              Activar PHP {phpForced && <small>(la plantilla lo necesita)</small>}
            </label>
            {(phpForced || php) && phpVersions.length > 1 && (
              <select className="input web-php-ver" aria-label="Versión de PHP" value={phpVer} onChange={e => setPhpVer(e.target.value)}>
                {phpVersions.map(v => <option key={v} value={v}>PHP {v}</option>)}
              </select>
            )}
            <button type="submit" className="btn btn-primary db-create-btn" disabled={busy || !name.trim()}>
              <IconPlus size={15} /> {busy ? (source === 'git' ? 'Clonando…' : 'Creando…') : 'Crear sitio'}
            </button>
          </div>
        </form>

        {/* ── Sitios ── */}
        <div className="db-grid">
          {loading ? (
            <div className="card skeleton" style={{ height: 180 }} />
          ) : sites.length === 0 ? (
            <div className="card db-empty">
              <IconFolder size={28} />
              <strong>Todavía no hay sitios</strong>
              <span>Crea el primero arriba: en un minuto lo tienes en línea.</span>
            </div>
          ) : sites.map(s => {
            const online = s.status === 'online'
            const url = `${s.ssl ? 'https' : 'http'}://${s.name}`
            const isOpen = openId === s.id
            const busyHere = working === s.id
            return (
              <article key={s.id} className={`mc-instance-card web-card${isOpen ? ' mc-instance-card--selected' : ''}`}>
                <div className="mc-instance-card-header">
                  <ServerIdentity game="web" state={s.status} name={s.name}
                    meta={[s.php_enabled ? `PHP ${s.php_version ?? ''}`.trim() : 'Estático', s.git ? (s.deploy_webhook ? 'Git · se publica con cada push' : 'Git') : null].filter(Boolean).join(' · ')} />
                  <StatePill state={s.status} />
                </div>

                <div className="web-facts">
                  {online ? (
                    <a className="web-visit" href={url} target="_blank" rel="noreferrer">
                      {s.name} <IconExternal size={13} />
                    </a>
                  ) : (
                    <span className="web-visit is-off">Sin publicar</span>
                  )}
                  <span className={`web-ssl${s.ssl ? ' is-on' : ''}`}>
                    <IconLock size={13} />
                    {s.ssl
                      ? <>HTTPS{s.ssl_expires ? ` · vence ${new Date(s.ssl_expires).toLocaleDateString()}, se renueva solo` : ''}</>
                      : 'Sin HTTPS'}
                  </span>
                </div>

                <div className="db-tools">
                  <button className="db-tool" onClick={() => toggle(s.id, 'files')} aria-expanded={isOpen && panel === 'files'}>
                    <IconFolder size={14} /> {isOpen && panel === 'files' ? 'Cerrar archivos' : 'Archivos'}
                  </button>
                  <button className="db-tool" onClick={() => toggle(s.id, 'settings')} aria-expanded={isOpen && panel === 'settings'}>
                    <IconSettings size={14} /> {s.git ? 'Publicación y PHP' : 'Ajustes y PHP'}
                  </button>
                  {s.git && (
                    <button className="db-tool" disabled={busyHere} onClick={() => pull(s)}>
                      <IconRestart size={14} /> Actualizar desde Git
                    </button>
                  )}
                  {s.ssl ? (
                    <button className="db-tool" disabled={busyHere}
                      onClick={() => act(s.id, async () => { await disableSsl(s.id) }, 'HTTPS desactivado')}>
                      <IconLock size={14} /> Quitar HTTPS
                    </button>
                  ) : (
                    <button className="db-tool" disabled={!online || busyHere}
                      title={online ? 'Certificado gratis de Let\'s Encrypt' : 'Publica el sitio primero'}
                      onClick={() => act(s.id, async () => { await enableSsl(s.id) }, `HTTPS activo en ${s.name}`)}>
                      <IconLock size={14} /> {busyHere ? 'Un momento…' : 'Activar HTTPS'}
                    </button>
                  )}
                </div>

                <div className="mc-instance-actions">
                  {online ? (
                    <button className="mc-btn mc-btn--danger mc-btn--sm" disabled={busyHere}
                      onClick={() => act(s.id, async () => { await stopSite(s.id) }, 'Sitio despublicado')}>
                      <IconStop size={12} /> Despublicar</button>
                  ) : (
                    <button className="mc-btn mc-btn--success mc-btn--sm" disabled={busyHere}
                      onClick={() => act(s.id, async () => { await startSite(s.id) }, 'Sitio publicado')}>
                      <IconPlay size={12} /> Publicar</button>
                  )}
                  <button className="mc-btn mc-btn--ghost mc-btn--sm mc-btn--icon db-del" aria-label={`Eliminar ${s.name}`}
                    title="Eliminar" onClick={() => askDelete(s)}><IconTrash /></button>
                </div>
              </article>
            )
          })}
        </div>

        {/* ── Archivos del sitio abierto ── */}
        <AnimatePresence>
          {opened && (
            <motion.section key={`${opened.id}-${panel}`} className="web-files"
              initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 8 }}
              transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}>
              {panel === 'settings' ? (<>
              <div className="web-files-head">
                <h2>{opened.git ? 'Publicación y PHP' : 'PHP'} de {opened.name}</h2>
                <span>Cambia la versión de PHP{opened.git ? ' y publica el sitio desde GitHub con cada push' : ''}.</span>
              </div>
              <WebSiteSettings key={opened.id} site={opened} onChanged={load} />
              </>) : (<>
              <div className="web-files-head">
                <h2>Archivos de {opened.name}</h2>
                <span>Lo que está aquí es lo que se ve en la web. La portada es <code>index.html</code>{opened.php_enabled && <> o <code>index.php</code></>}.</span>
              </div>
              <FileManager key={opened.id} apiBase={`/api/web/${opened.id}`} rootLabel={opened.name}
                hint={<>Sube un <strong>.zip</strong> con tu sitio y usa <strong>Descomprimir</strong>: los archivos tienen que quedar en la raíz, no dentro de otra carpeta.</>} />
              </>)}
            </motion.section>
          )}
        </AnimatePresence>

      </div>
    </DashboardLayout>
  )
}
