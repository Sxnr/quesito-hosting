// =========================================================
// COPIAS Y ESPACIO — copia fuera de casa (rclone), verificación
// de backups y "Liberar espacio" con un clic (solo admin)
// =========================================================

import { useCallback, useEffect, useState } from 'react'
import { api, getApiError } from '../../services/api'
import { toast } from '../Toast'

type Provider = 'drive' | 'dropbox' | 'custom'
interface Offsite {
  rclone: string | null; configured: boolean; enabled: boolean; provider: Provider | null
  folder: string | null; bwlimit: string | null; connectedAt: string | null
  queue: number; uploading: string | null; last: { at: string; ok: boolean; message: string } | null
}
interface Verification { total: number; ok: number; bad: number; pending: number; lastAt: string | null }
interface Category { key: string; label: string; hint: string; bytes: number; count: number; safe: boolean }
interface Disk { free: number; total: number }

const PROVIDERS: { id: Provider; label: string; cmd?: string }[] = [
  { id: 'drive', label: 'Google Drive', cmd: 'rclone authorize "drive"' },
  { id: 'dropbox', label: 'Dropbox', cmd: 'rclone authorize "dropbox"' },
  { id: 'custom', label: 'Otro (S3, B2, OneDrive…)' },
]

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(0)} KB`
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`
  return `${(n / 1024 ** 3).toFixed(2)} GB`
}
const when = (iso: string) => new Date(iso).toLocaleString('es-CL', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })

// ── Copia fuera de casa + verificación ────────────────────
function OffsiteCard() {
  const [off, setOff] = useState<Offsite | null>(null)
  const [ver, setVer] = useState<Verification | null>(null)
  const [editing, setEditing] = useState(false)
  const [provider, setProvider] = useState<Provider>('drive')
  const [secret, setSecret] = useState('')
  const [folder, setFolder] = useState('Quesito Hosting')
  const [bwlimit, setBwlimit] = useState('')
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const r = await api.get<{ verification: Verification; offsite: Offsite }>('/api/backups/guard')
      setOff(r.data.offsite); setVer(r.data.verification)
      if (r.data.offsite.provider) setProvider(r.data.offsite.provider)
      if (r.data.offsite.folder) setFolder(r.data.offsite.folder)
      setBwlimit(r.data.offsite.bwlimit ?? '')
    } catch (e) { toast.error(getApiError(e, 'No se pudo leer el estado de las copias')) }
  }, [])
  useEffect(() => { void load() }, [load])

  // Mientras sube, refresca cada pocos segundos
  useEffect(() => {
    if (!off?.uploading && !off?.queue) return
    const t = setInterval(() => { void load() }, 4000)
    return () => clearInterval(t)
  }, [off?.uploading, off?.queue, load])

  const act = async (key: string, fn: () => Promise<string | void>) => {
    setBusy(key)
    try { const m = await fn(); if (m) toast.success(m); await load() }
    catch (e) { toast.error(getApiError(e, 'No se pudo')) }
    finally { setBusy(null) }
  }

  const save = () => act('save', async () => {
    await api.put('/api/backups/offsite', { provider, secret, folder, bwlimit: bwlimit || null })
    setSecret(''); setEditing(false)
    const t = await api.post<{ ok: boolean; message: string }>('/api/backups/offsite/test', {}, { timeout: 0 })
    if (!t.data.ok) throw new Error(t.data.message)
    return `Conectado. ${t.data.message}`
  })

  const test = () => act('test', async () => {
    const r = await api.post<{ ok: boolean; message: string }>('/api/backups/offsite/test', {}, { timeout: 0 })
    if (!r.data.ok) { toast.error(r.data.message); return }
    return r.data.message
  })
  const sync = () => act('sync', async () => {
    const r = await api.post<{ queued: number }>('/api/backups/offsite/sync')
    return r.data.queued ? `Subiendo ${r.data.queued} backup${r.data.queued === 1 ? '' : 's'} que faltaban` : 'Todo ya estaba arriba'
  })
  const toggle = () => act('toggle', async () => {
    await api.put('/api/backups/offsite', { enabled: !off?.enabled })
    return off?.enabled ? 'Pausado: los backups nuevos se quedan solo en casa' : 'Reanudado'
  })
  const disconnect = () => {
    if (!window.confirm('¿Desconectar? Lo que ya se subió se queda en la nube; solo deja de subir cosas nuevas.')) return
    void act('disc', async () => { await api.delete('/api/backups/offsite'); return 'Desconectado' })
  }
  const verifyAll = () => act('verify', async () => {
    await api.post('/api/backups/guard/verify')
    return 'Revisando los backups pendientes en segundo plano'
  })

  const pv = PROVIDERS.find((p) => p.id === provider)!
  const showForm = off && off.rclone && (!off.configured || editing)

  return (
    <div className="settings-card card">
      <div className="settings-card-header">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M7 18a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 8.5a4 4 0 0 1-.5 9.5H7z" /><path d="M12 11v6M9.5 13.5 12 11l2.5 2.5" />
        </svg>
        <span>Copia fuera de casa</span>
      </div>

      <p className="sg-lead">
        Cada backup nuevo también se sube a tu nube. Si el disco del servidor muere o se pierde la casa, tus mundos siguen a salvo.
      </p>

      {off && !off.rclone && (
        <div className="sg-note">
          Falta un programa en el servidor. Instálalo una vez con <code>sudo apt install rclone</code> y vuelve a esta página.
        </div>
      )}

      {off?.configured && !editing && (
        <div className="sg-status">
          <div className="sg-row">
            <span className={`sg-dot ${off.enabled ? 'sg-dot--ok' : ''}`} aria-hidden />
            <strong>{PROVIDERS.find((p) => p.id === off.provider)?.label}</strong>
            <span className="sg-muted">→ carpeta «{off.folder}»{off.bwlimit ? ` · máx. ${off.bwlimit}B/s` : ''}</span>
            {!off.enabled && <span className="sg-pill">en pausa</span>}
          </div>
          <div className="sg-muted">
            {off.uploading ? `Subiendo ${off.uploading}…${off.queue ? ` (${off.queue} en cola)` : ''}`
              : off.queue ? `${off.queue} en cola`
              : off.last ? `${off.last.ok ? '✓' : '✗'} ${off.last.message} · ${when(off.last.at)}`
              : 'Conectado. Se subirá el próximo backup.'}
          </div>
          <div className="sg-btns">
            <button className="btn btn-primary btn-sm" onClick={sync} disabled={!!busy || !off.enabled}>{busy === 'sync' ? 'Subiendo…' : 'Subir lo que falte'}</button>
            <button className="btn btn-ghost btn-sm" onClick={test} disabled={!!busy}>{busy === 'test' ? 'Probando…' : 'Probar conexión'}</button>
            <button className="btn btn-ghost btn-sm" onClick={toggle} disabled={!!busy}>{off.enabled ? 'Pausar' : 'Reanudar'}</button>
            <button className="btn btn-ghost btn-sm" onClick={() => setEditing(true)} disabled={!!busy}>Cambiar</button>
            <button className="btn btn-ghost btn-sm sg-danger" onClick={disconnect} disabled={!!busy}>Desconectar</button>
          </div>
        </div>
      )}

      {showForm && (
        <div className="sg-form">
          <div className="sg-chips" role="radiogroup" aria-label="Dónde guardar">
            {PROVIDERS.map((p) => (
              <button key={p.id} role="radio" aria-checked={provider === p.id} className={`br-kind ws-kind ${provider === p.id ? 'on' : ''}`} onClick={() => setProvider(p.id)}>
                {p.label}
              </button>
            ))}
          </div>

          <ol className="sg-steps">
            {pv.cmd ? (
              <>
                <li>En <b>tu computador</b> (no el servidor) instala rclone desde rclone.org/downloads.</li>
                <li>Abre una terminal y ejecuta <code className="sg-cmd">{pv.cmd}</code> Se abre el navegador: entra con tu cuenta y acepta.</li>
                <li>La terminal muestra un texto entre <code>---&gt;</code> y <code>&lt;---End paste</code>. Cópialo entero y pégalo abajo.</li>
              </>
            ) : (
              <>
                <li>Configura el remoto en tu computador con <code className="sg-cmd">rclone config</code></li>
                <li>Copia su bloque de <code>rclone config show</code> (desde <code>type = …</code>) y pégalo abajo.</li>
              </>
            )}
          </ol>
          {provider === 'drive' && <p className="sg-muted sg-small">El panel solo ve los archivos que él mismo sube: no puede leer el resto de tu Drive.</p>}

          <div className="form-group">
            <label className="form-label" htmlFor="sg-secret">{pv.cmd ? 'Texto que te dio rclone' : 'Configuración del remoto'}</label>
            <textarea id="sg-secret" className="input sg-secret" rows={4} spellCheck={false} value={secret} onChange={(e) => setSecret(e.target.value)}
              placeholder={pv.cmd ? '{"access_token":"…","token_type":"Bearer","refresh_token":"…","expiry":"…"}' : 'type = s3\nprovider = …'} />
            {off?.configured && <small className="sg-muted sg-small">Déjalo vacío para mantener la conexión actual.</small>}
          </div>
          <div className="sg-two">
            <div className="form-group">
              <label className="form-label" htmlFor="sg-folder">Carpeta en la nube</label>
              <input id="sg-folder" className="input" value={folder} onChange={(e) => setFolder(e.target.value)} />
            </div>
            <div className="form-group">
              <label className="form-label" htmlFor="sg-bw">Límite de subida (opcional)</label>
              <input id="sg-bw" className="input" placeholder="ej. 2M = 2 MB/s" value={bwlimit} onChange={(e) => setBwlimit(e.target.value)} />
            </div>
          </div>
          <div className="sg-btns">
            <button className="btn btn-primary btn-sm" onClick={save} disabled={!!busy || (!secret.trim() && !off?.configured)}>
              {busy === 'save' ? 'Conectando…' : 'Guardar y probar'}
            </button>
            {editing && <button className="btn btn-ghost btn-sm" onClick={() => setEditing(false)}>Cancelar</button>}
          </div>
        </div>
      )}

      {ver && (
        <div className="sg-verify">
          <div className="sg-subtitle">Backups revisados</div>
          <div className="sg-meter" aria-hidden>
            <span className="sg-meter-ok" style={{ width: `${ver.total ? (ver.ok / ver.total) * 100 : 0}%` }} />
            <span className="sg-meter-bad" style={{ width: `${ver.total ? (ver.bad / ver.total) * 100 : 0}%` }} />
          </div>
          <div className="sg-row sg-wrap">
            <span><b className="sg-ok">{ver.ok}</b> sanos</span>
            <span><b className={ver.bad ? 'sg-bad' : ''}>{ver.bad}</b> dañados</span>
            <span><b>{ver.pending}</b> sin revisar</span>
            <span className="sg-muted">de {ver.total}</span>
            <button className="btn btn-ghost btn-sm" style={{ marginLeft: 'auto' }} onClick={verifyAll} disabled={!!busy}>Revisar ahora</button>
          </div>
          <p className="sg-muted sg-small">
            Cada backup se revisa al crearse y otra vez cada semana: se comprueba que se pueda leer entero y que no haya cambiado.
            Si uno sale dañado te avisa por Discord.
          </p>
        </div>
      )}
    </div>
  )
}

// ── Liberar espacio ───────────────────────────────────────
function CleanupCard() {
  const [cats, setCats] = useState<Category[] | null>(null)
  const [disk, setDisk] = useState<Disk | null>(null)
  const [pick, setPick] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const r = await api.get<{ categories: Category[]; disk: Disk | null }>('/api/system/cleanup', { timeout: 0 })
      setCats(r.data.categories); setDisk(r.data.disk)
      setPick(new Set(r.data.categories.filter((c) => c.safe && c.bytes > 0).map((c) => c.key)))
    } catch (e) { toast.error(getApiError(e, 'No se pudo revisar el disco')) }
  }, [])
  useEffect(() => { void load() }, [load])

  const chosen = (cats ?? []).filter((c) => pick.has(c.key))
  const total = chosen.reduce((n, c) => n + c.bytes, 0)

  const run = async () => {
    if (!chosen.length) return
    if (pick.has('trash') && !window.confirm('Vaciar las papeleras borra para siempre lo que estaba ahí. ¿Seguir?')) return
    setBusy(true)
    try {
      const r = await api.post<{ freed: number; removed: number; errors: string[] }>('/api/system/cleanup', { keys: [...pick] }, { timeout: 0 })
      toast.success(`Listo: ${fmtBytes(r.data.freed)} liberados`)
      if (r.data.errors.length) toast.error(`Algunas cosas no se pudieron borrar: ${r.data.errors[0]}`)
      await load()
    } catch (e) { toast.error(getApiError(e, 'No se pudo limpiar')) }
    finally { setBusy(false) }
  }

  const used = disk ? disk.total - disk.free : 0
  const pct = disk && disk.total ? used / disk.total : 0

  return (
    <div className="settings-card card">
      <div className="settings-card-header">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14" /><path d="M10 11v5M14 11v5" />
        </svg>
        <span>Liberar espacio</span>
        <button className="btn btn-ghost btn-sm" style={{ marginLeft: 'auto' }} onClick={() => { setCats(null); void load() }} disabled={busy}>Revisar</button>
      </div>

      {disk && (
        <div className="sg-disk">
          <div className="sg-meter" aria-hidden>
            <span className={pct > 0.9 ? 'sg-meter-bad' : pct > 0.75 ? 'sg-meter-warn' : 'sg-meter-ok'} style={{ width: `${pct * 100}%` }} />
          </div>
          <div className="sg-muted sg-small">{fmtBytes(disk.free)} libres de {fmtBytes(disk.total)}</div>
        </div>
      )}

      {!cats ? <div className="sg-muted">Revisando el disco…</div> : (
        <>
          <ul className="sg-cats">
            {cats.map((c) => (
              <li key={c.key} className={c.bytes ? '' : 'sg-empty'}>
                <label>
                  <input type="checkbox" checked={pick.has(c.key)} disabled={!c.count || busy}
                    onChange={(e) => {
                      const n = new Set(pick)
                      if (e.target.checked) n.add(c.key); else n.delete(c.key)
                      setPick(n)
                    }} />
                  <span className="sg-cat-main">
                    <span className="sg-cat-label">{c.label}</span>
                    <small>{c.hint}</small>
                  </span>
                  <span className="sg-cat-size">{c.count ? fmtBytes(c.bytes) : '—'}</span>
                </label>
              </li>
            ))}
          </ul>
          <div className="sg-btns sg-cleanup-foot">
            <span className="sg-muted sg-small">Nunca toca mundos, backups, bases de datos ni archivos de tus sitios.</span>
            <button className="btn btn-primary btn-sm" onClick={run} disabled={busy || !chosen.length || !total}>
              {busy ? 'Limpiando…' : total ? `Liberar ${fmtBytes(total)}` : 'Nada que limpiar'}
            </button>
          </div>
        </>
      )}
    </div>
  )
}

export default function StorageSection() {
  return (
    <>
      <OffsiteCard />
      <CleanupCard />
    </>
  )
}
