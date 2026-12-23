// =========================================================
// Ajustes de un sitio: versión de PHP y publicación desde GitHub
// (webhook en cada push, build opcional, carpeta publicada e historial)
// =========================================================

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  getPhpVersions, setSitePhp, getDeploy, saveDeploy, deployNow, getDeployOutput,
  enableDeployHook, disableDeployHook, type WebSite, type WebDeployStatus,
} from '../../services/web'
import { api, getApiError } from '../../services/api'
import { toast } from '../Toast'

const PRESETS: { label: string; build: string; dir: string }[] = [
  { label: 'HTML/PHP tal cual', build: '', dir: '' },
  { label: 'Vite / React / Vue', build: 'npm ci && npm run build', dir: 'dist' },
  { label: 'Astro', build: 'npm ci && npm run build', dir: 'dist' },
  { label: 'Create React App', build: 'npm ci && npm run build', dir: 'build' },
  { label: 'Hugo', build: 'hugo --minify', dir: 'public' },
  { label: 'Laravel', build: 'composer install --no-dev', dir: 'public' },
]

function hookUrl(path: string): string {
  const base = api.defaults.baseURL ?? ''
  return (/^https?:\/\//.test(base) ? base.replace(/\/+$/, '') : window.location.origin) + path
}

function ago(iso: string, now: number): string {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000))
  if (s < 60) return 'hace unos segundos'
  if (s < 3600) return `hace ${Math.round(s / 60)} min`
  if (s < 86400) return `hace ${Math.round(s / 3600)} h`
  return new Date(iso).toLocaleString('es-CL')
}

function Copy({ label, value }: { label: string; value: string }) {
  return (
    <div className="bot-hook-field">
      <span>{label}</span>
      <code>{value}</code>
      <button className="btn btn-ghost btn-sm" type="button"
        onClick={() => navigator.clipboard?.writeText(value).then(() => toast.success('Copiado'), () => {})}>Copiar</button>
    </div>
  )
}

export default function WebSiteSettings({ site, onChanged }: { site: WebSite; onChanged: () => void }) {
  // ── PHP ──
  const [versions, setVersions] = useState<string[] | null>(null)
  const [phpOn, setPhpOn] = useState(site.php_enabled)
  const [phpVer, setPhpVer] = useState(site.php_version ?? '')
  const [phpBusy, setPhpBusy] = useState(false)

  // ── Publicación ──
  const [st, setSt] = useState<WebDeployStatus | null>(null)
  const [branch, setBranch] = useState('')
  const [build, setBuild] = useState('')
  const [dir, setDir] = useState('')
  const [token, setToken] = useState('')
  const [envText, setEnvText] = useState('')
  const [envDirty, setEnvDirty] = useState(false)
  const [secret, setSecret] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [openLog, setOpenLog] = useState<{ id: number; text: string } | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const filled = useRef(false)
  const envDirtyRef = useRef(false)
  useEffect(() => { envDirtyRef.current = envDirty }, [envDirty])

  const load = useCallback(async () => {
    try {
      const d = await getDeploy(site.id)
      setSt(d); setNow(Date.now())
      if (!filled.current) {
        filled.current = true
        setBranch(d.branch ?? ''); setBuild(d.buildCommand ?? ''); setDir(d.publishDir ?? '')
      }
      // Los valores nunca vuelven al navegador: se muestran tapados
      if (!envDirtyRef.current) setEnvText((d.buildEnvNames ?? []).map(n => `${n}=••••••`).join('\n'))
    } catch { /* el sitio se pudo borrar */ }
  }, [site.id])

  useEffect(() => {
    getPhpVersions().then(v => { setVersions(v); setPhpVer(cur => cur && v.includes(cur) ? cur : (v[0] ?? '')) }).catch(() => setVersions([]))
    load()
  }, [load])

  // Mientras se publica, se consulta seguido
  const running = !!st && (st.running || st.deploys.some(d => d.status === 'running'))
  useEffect(() => {
    if (!running) return
    const t = setInterval(load, 2000)
    return () => clearInterval(t)
  }, [running, load])

  const applyPhp = async () => {
    setPhpBusy(true)
    try {
      await setSitePhp(site.id, phpOn, phpOn ? phpVer : null)
      toast.success(phpOn ? `PHP ${phpVer} activo en ${site.name}` : 'PHP desactivado')
      onChanged()
    } catch (e) { toast.error(getApiError(e, 'No se pudo cambiar PHP')) }
    finally { setPhpBusy(false) }
  }

  const saveCfg = async () => {
    setBusy(true)
    try {
      await saveDeploy(site.id, { branch: branch.trim() || null, buildCommand: build.trim() || null, publishDir: dir.trim() || null,
        ...(token.trim() ? { token: token.trim() } : {}),
        ...(envDirty ? { buildEnv: envText } : {}) })
      toast.success(token.trim() ? 'Token actualizado y ajustes guardados' : 'Ajustes de publicación guardados')
      setToken(''); setEnvDirty(false); envDirtyRef.current = false; await load()
    } catch (e) { toast.error(getApiError(e, 'No se pudo guardar')) }
    finally { setBusy(false) }
  }

  const publish = async () => {
    setBusy(true)
    try {
      // Lo que se cambió y no se guardó se guarda antes de publicar
      const changed = !st || branch.trim() !== (st.branch ?? '') || build.trim() !== (st.buildCommand ?? '')
        || dir.trim() !== (st.publishDir ?? '') || envDirty || !!token.trim()
      if (changed) {
        await saveDeploy(site.id, { branch: branch.trim() || null, buildCommand: build.trim() || null, publishDir: dir.trim() || null,
          ...(token.trim() ? { token: token.trim() } : {}), ...(envDirty ? { buildEnv: envText } : {}) })
        setToken(''); setEnvDirty(false); envDirtyRef.current = false
      }
      const r = await deployNow(site.id)
      toast.success(r.state === 'queued' ? 'Hay una publicación en curso: se hace otra al terminar' : 'Publicando…')
      await load()
    } catch (e) { toast.error(getApiError(e, 'No se pudo publicar')) }
    finally { setBusy(false) }
  }

  const enableHook = async () => {
    setBusy(true)
    try { const r = await enableDeployHook(site.id); setSecret(r.secret); await load(); onChanged() }
    catch (e) { toast.error(getApiError(e, 'No se pudo activar')) }
    finally { setBusy(false) }
  }

  const disableHook = async () => {
    if (!window.confirm('¿Desactivar la publicación automática? GitHub dejará de poder actualizar el sitio.')) return
    try { await disableDeployHook(site.id); setSecret(null); toast.success('Publicación automática desactivada'); await load(); onChanged() }
    catch (e) { toast.error(getApiError(e, 'No se pudo desactivar')) }
  }

  const showLog = async (id: number) => {
    if (openLog?.id === id) { setOpenLog(null); return }
    try { setOpenLog({ id, text: await getDeployOutput(site.id, id) || '(sin salida)' }) }
    catch (e) { toast.error(getApiError(e, 'No se pudo leer')) }
  }

  const phpDirty = phpOn !== site.php_enabled || (phpOn && phpVer !== (site.php_version ?? ''))
  const follows = branch.trim() || st?.head.branch || 'la rama actual'

  return (
    <div className="ws-grid">
      {/* ── PHP ── */}
      <section className="card bot-config-card">
        <h3 className="bot-form-title">PHP</h3>
        <p className="bot-config-hint">
          Cada sitio puede usar su propia versión. Solo aparecen las que están instaladas en el servidor.
        </p>
        <label className="ws-switch">
          <input type="checkbox" checked={phpOn} onChange={e => setPhpOn(e.target.checked)} />
          <span>Ejecutar archivos <code>.php</code></span>
        </label>
        {phpOn && (
          versions === null ? <div className="skeleton" style={{ height: 38, marginTop: 10 }} /> :
          versions.length === 0 ? (
            <p className="mg-warn">No hay PHP-FPM instalado. En el servidor: <code>sudo apt install php8.2-fpm</code></p>
          ) : (
            <div className="ws-chips" role="radiogroup" aria-label="Versión de PHP">
              {versions.map(v => (
                <button key={v} type="button" role="radio" aria-checked={phpVer === v}
                  className={`br-kind ws-kind${phpVer === v ? ' on' : ''}`} onClick={() => setPhpVer(v)}>
                  PHP {v}{v === versions[0] ? <small> · la más nueva</small> : null}
                </button>
              ))}
            </div>
          )
        )}
        <p className="bot-config-hint ws-more">
          ¿Necesitas otra? Instálala en el servidor (por ejemplo <code>sudo apt install php8.3-fpm</code>) y vuelve a abrir esta pestaña.
        </p>
        <div className="ws-actions">
          <button className="btn btn-primary btn-sm" disabled={!phpDirty || phpBusy || (phpOn && !phpVer)} onClick={applyPhp}>
            {phpBusy ? 'Aplicando…' : 'Aplicar'}
          </button>
        </div>
      </section>

      {/* ── Publicación desde GitHub ── */}
      <section className="card bot-config-card ws-deploy">
        <h3 className="bot-form-title">Publicar desde GitHub</h3>
        {!st ? <div className="skeleton" style={{ height: 120 }} /> : !st.git ? (
          <p className="bot-config-hint">
            Este sitio no viene de un repositorio. Crea uno nuevo con <b>Repositorio Git</b> para que se actualice solo con cada push.
          </p>
        ) : (
          <>
            <div className="ws-head">
              <span className="ws-repo" title={st.head.remote ?? ''}>{st.head.remote?.replace(/^https?:\/\/(www\.)?github\.com\//, '').replace(/\.git$/, '') ?? 'origen'}</span>
              {st.head.commit && <span className="ws-commit"><code>{st.head.commit}</code> {st.head.message}</span>}
            </div>

            <div className="ws-form">
              <label className="form-group">
                <span className="form-label">Rama</span>
                <input className="input" value={branch} placeholder={st.head.branch ?? 'main'} onChange={e => setBranch(e.target.value)} />
              </label>
              <label className="form-group">
                <span className="form-label">Comando de build <small>(opcional)</small></span>
                <input className="input mono" value={build} placeholder="Nada: se publica tal cual" onChange={e => setBuild(e.target.value)} />
              </label>
              <label className="form-group">
                <span className="form-label">Carpeta que se publica</span>
                <input className="input mono" value={dir} placeholder="La raíz del repositorio" onChange={e => setDir(e.target.value)} />
              </label>
              <label className="form-group">
                <span className="form-label">Token nuevo <small>(solo repos privados, si venció)</small></span>
                <input className="input mono" type="password" autoComplete="off" value={token} placeholder="github_pat_…" onChange={e => setToken(e.target.value)} />
              </label>
              <label className="form-group ws-env">
                <span className="form-label">Variables del build <small>(lo que va en tu .env, por ejemplo VITE_SUPABASE_URL)</small></span>
                <textarea className="input mono" rows={4} spellCheck={false} value={envText}
                  placeholder={'VITE_SUPABASE_URL=https://xxxx.supabase.co\nVITE_SUPABASE_ANON_KEY=eyJ…'}
                  onChange={e => { setEnvText(e.target.value); setEnvDirty(true) }} />
                <small className="ws-env-hint">
                  Pega tu <code>.env</code>. Se guardan cifradas y no se vuelven a mostrar (salen como ••••••; déjalas así para mantenerlas).
                  Ojo: en React/Vite todo lo que empieza con <code>VITE_</code> termina visible en la página: pon solo claves públicas, como la <i>anon key</i> de Supabase, nunca la <i>service_role</i>.
                </small>
              </label>
            </div>
            <div className="ws-presets">
              <span>Atajos:</span>
              {PRESETS.map(p => (
                <button key={p.label} type="button" className="br-kind ws-kind"
                  onClick={() => { setBuild(p.build); setDir(p.dir) }}>{p.label}</button>
              ))}
            </div>

            <div className="ws-actions">
              <button className="btn btn-ghost btn-sm" disabled={busy} onClick={saveCfg}>Guardar</button>
              <button className="btn btn-primary btn-sm" disabled={busy || running} onClick={publish}>
                {running ? 'Publicando…' : 'Publicar ahora'}
              </button>
            </div>

            <div className="ws-hook">
              <h4>Automático con cada push</h4>
              {st.webhook ? (
                <>
                  <p className="bot-config-hint">Cada push a <b>{follows}</b> baja el código{build.trim() ? ', corre el build' : ''} y publica.{build.trim() ? ' Si el build falla, se sigue mostrando lo último que se construyó bien.' : ''}</p>
                  <Copy label="Payload URL" value={hookUrl(st.path)} />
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
                  <div className="ws-actions">
                    <button className="btn btn-ghost btn-sm" disabled={busy} onClick={enableHook}>Nuevo secreto</button>
                    <button className="btn btn-danger btn-sm" onClick={disableHook}>Desactivar</button>
                  </div>
                </>
              ) : (
                <>
                  <p className="bot-config-hint">Actívalo y pega la URL y el secreto en GitHub: desde ahí, hacer push es publicar.</p>
                  <div className="ws-actions">
                    <button className="btn btn-primary btn-sm" disabled={busy} onClick={enableHook}>Activar</button>
                  </div>
                </>
              )}
            </div>

            <div className="ws-history">
              <h4>Últimas publicaciones</h4>
              {st.deploys.length === 0 ? (
                <p className="bot-config-hint">Todavía no hay ninguna.</p>
              ) : (
                <ul>
                  {st.deploys.map(d => (
                    <li key={d.id} className={`ws-dep is-${d.status}`}>
                      <button type="button" className="ws-dep-row" onClick={() => showLog(d.id)} aria-expanded={openLog?.id === d.id}>
                        <span className="ws-dep-dot" aria-hidden />
                        <span className="ws-dep-main">
                          <strong>{d.message || (d.status === 'running' ? 'Publicando…' : 'Publicación')}</strong>
                          <small>
                            {d.commit && <code>{d.commit}</code>}
                            {d.trigger === 'push' ? ' push' : ' a mano'}{d.by_user ? ` de ${d.by_user}` : ''} · {ago(d.started_at, now)}
                            {d.finished_at && ` · ${Math.max(1, Math.round((new Date(d.finished_at).getTime() - new Date(d.started_at).getTime()) / 1000))} s`}
                          </small>
                        </span>
                        <span className="ws-dep-state">{d.status === 'ok' ? 'Publicado' : d.status === 'error' ? 'Falló' : 'En curso'}</span>
                      </button>
                      {openLog?.id === d.id && <pre className="ws-log">{openLog.text}</pre>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}
      </section>
    </div>
  )
}
