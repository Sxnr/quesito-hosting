// =========================================================
// Pestaña "Lenguaje y memoria" de un bot: con qué corre (Node,
// Bun, Deno, Python, Java, Go, Rust u otro) y en qué versión, el
// límite de memoria con reinicio automático y qué secretos
// compartidos recibe.
// =========================================================

import { can } from '../../utils/access'
import { useCallback, useEffect, useState } from 'react'
import { api, getApiError } from '../../services/api'
import { toast } from '../Toast'
import type { Bot } from '../../services/bots'

type Kind = 'node' | 'bun' | 'deno' | 'python' | 'java' | 'go' | 'rust' | 'custom'

interface RuntimeRow {
  kind: Kind; name: string; hint: string; defaultRun: string; downloadable: boolean
  system: string | null; installed: string[]; available: string[]
  jobs: Array<{ version: string; state: 'running' | 'error'; message?: string }>
}
interface Stats {
  memoryMb: number | null; memoryLimitMb: number; memoryRestarts: number
  runtime: { kind: Kind | 'auto'; version?: string }
  detected: Kind | null; runtimeName: string | null; sharedSecrets: string[]
}
interface SecretRow { id: number; name: string; description: string | null; hint: string }

const MEM_STEPS = [0, 128, 256, 384, 512, 768, 1024, 1536, 2048, 3072, 4096]

export default function BotRuntimeTab({ bot, onSaved }: { bot: Bot; onSaved: () => void }) {
  const isAdmin = bot.access === 'admin'
  // El dueño del bot elige lenguaje y comando; los secretos compartidos son solo del admin
  const isOwner = can(bot.access, 'owner')
  const [stats, setStats] = useState<Stats | null>(null)
  const [runtimes, setRuntimes] = useState<RuntimeRow[]>([])
  const [secrets, setSecrets] = useState<SecretRow[]>([])
  const [kind, setKind] = useState<Kind | 'auto'>('auto')
  const [version, setVersion] = useState('system')
  const [runCommand, setRunCommand] = useState(bot.runCommand)
  const [autostart, setAutostart] = useState(bot.autostart)
  const [limit, setLimit] = useState(0)
  const [picked, setPicked] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const [loaded, setLoaded] = useState(false)

  const loadStats = useCallback(async () => {
    const { data } = await api.get<Stats>(`/api/bots/${bot.id}/stats`)
    setStats(data)
    return data
  }, [bot.id])

  const loadRuntimes = useCallback(async () => {
    if (!isOwner) return
    const { data } = await api.get(`/api/bots/runtimes`)
    setRuntimes(data.runtimes)
  }, [isOwner])

  useEffect(() => {
    void (async () => {
      try {
        const s = await loadStats()
        setKind(s.runtime.kind)
        setVersion(s.runtime.version || 'system')
        setLimit(s.memoryLimitMb)
        setPicked(s.sharedSecrets)
        await loadRuntimes()
        if (isAdmin) {
          const { data } = await api.get('/api/bots/secrets')
          setSecrets(data.secrets)
        }
      } catch (e) {
        toast.error(getApiError(e))
      } finally {
        setLoaded(true)
      }
    })()
  }, [loadStats, loadRuntimes, isAdmin])

  // Memoria en vivo y descargas en curso
  useEffect(() => {
    const t = setInterval(() => {
      void loadStats().catch(() => {})
      if (runtimes.some((r) => r.jobs.some((j) => j.state === 'running'))) void loadRuntimes().catch(() => {})
    }, 5000)
    return () => clearInterval(t)
  }, [loadStats, loadRuntimes, runtimes])

  const effKind: Kind | null = kind === 'auto' ? stats?.detected ?? null : kind
  const row = runtimes.find((r) => r.kind === effKind)
  const versions = row ? [...new Set([...row.installed, ...row.available])] : []
  const installing = row?.jobs.find((j) => j.version === version && j.state === 'running')
  const failed = row?.jobs.find((j) => j.version === version && j.state === 'error')
  const needsDownload = !!row?.downloadable && version !== 'system' && !row.installed.includes(version)

  const download = async (v: string) => {
    if (!effKind) return
    try {
      await api.post(`/api/bots/runtimes/${effKind}/install`, { version: v })
      toast.info(`Descargando ${row?.name} ${v}…`)
      await loadRuntimes()
    } catch (e) { toast.error(getApiError(e)) }
  }

  const save = async () => {
    setSaving(true)
    try {
      const body: Record<string, unknown> = { autostart, memoryLimitMb: limit }
      if (isOwner) Object.assign(body, { runCommand, runtime: { kind, version: kind === 'auto' ? 'system' : version } })
      if (isAdmin) Object.assign(body, { sharedSecrets: picked })
      await api.put(`/api/bots/${bot.id}/settings`, body)
      toast.success('Guardado. Reinicia el bot para aplicar el lenguaje y los secretos.')
      onSaved()
      await loadStats()
    } catch (e) { toast.error(getApiError(e)) } finally { setSaving(false) }
  }

  if (!loaded) return <div className="skeleton" style={{ height: 240, borderRadius: 12, marginTop: 16 }} />

  const used = stats?.memoryMb ?? null
  const pct = used != null && limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : null

  return (
    <div className="bot-config">
      {isOwner && (
        <div className="card bot-config-card">
          <h3 className="bot-form-title">Lenguaje y versión</h3>
          <p className="bot-config-hint">
            {kind === 'auto'
              ? <>Se detecta por los archivos del bot{stats?.runtimeName ? <>: ahora es <b>{stats.runtimeName}</b></> : ': todavía no se reconoce ninguno'}.</>
              : row?.hint}
          </p>
          <div className="br-kinds" role="radiogroup" aria-label="Lenguaje">
            <button type="button" role="radio" aria-checked={kind === 'auto'} className={`br-kind ${kind === 'auto' ? 'on' : ''}`}
              onClick={() => { setKind('auto'); setVersion('system') }}>Automático</button>
            {runtimes.map((r) => (
              <button key={r.kind} type="button" role="radio" aria-checked={kind === r.kind}
                className={`br-kind ${kind === r.kind ? 'on' : ''}`}
                onClick={() => {
                  setKind(r.kind); setVersion('system')
                  if (r.kind !== effKind && (runCommand === bot.runCommand || runtimes.some((x) => x.defaultRun === runCommand))) setRunCommand(r.defaultRun)
                }}>
                {r.name}
              </button>
            ))}
          </div>

          {effKind && effKind !== 'custom' && kind !== 'auto' && (
            <div className="form-group" style={{ marginTop: 12 }}>
              <label className="form-label">Versión</label>
              <div className="br-version">
                <select className="input" value={version} onChange={(e) => setVersion(e.target.value)}>
                  <option value="system">La del servidor{row?.system ? ` (${row.system})` : ' (no instalada)'}</option>
                  {versions.map((v) => (
                    <option key={v} value={v}>{`${row?.name ?? ''} ${v}`}{row?.downloadable && !row.installed.includes(v) ? ' · se descarga' : ''}</option>
                  ))}
                </select>
                {needsDownload && (
                  <button className="btn btn-ghost" disabled={!!installing} onClick={() => download(version)}>
                    {installing ? <><span className="spinner" /> Descargando…</> : '⬇ Descargar ahora'}
                  </button>
                )}
              </div>
              {failed && <p className="mg-bad">No se pudo descargar: {failed.message}</p>}
              {needsDownload && !installing && <p className="bot-config-hint" style={{ marginTop: 6 }}>Si no la descargas ahora, se descarga sola la próxima vez que enciendas el bot.</p>}
              {row && !row.downloadable && row.system == null && version === 'system' && (
                <p className="mg-warn">{row.name} no está instalado en el servidor.</p>
              )}
            </div>
          )}

          <div className="form-group" style={{ marginTop: 12 }}>
            <label className="form-label">Comando de arranque</label>
            <input className="input br-mono" value={runCommand} onChange={(e) => setRunCommand(e.target.value)} spellCheck={false} />
          </div>
        </div>
      )}

      <div className="card bot-config-card">
        <h3 className="bot-form-title">Memoria</h3>
        <div className="br-mem">
          <div className="br-mem-now">
            <b>{used != null ? `${used} MB` : '—'}</b>
            <span>{used != null ? 'en uso ahora (con sus procesos hijos)' : 'el bot está apagado'}</span>
          </div>
          {pct != null && (
            <div className={`br-bar ${pct >= 90 ? 'hot' : pct >= 70 ? 'warm' : ''}`} aria-label={`${pct}% del límite`}>
              <span style={{ width: `${pct}%` }} />
            </div>
          )}
        </div>
        <div className="form-group" style={{ marginTop: 12 }}>
          <label className="form-label">Reiniciar si pasa de: <b>{limit ? `${limit} MB` : 'sin límite'}</b></label>
          <input type="range" min={0} max={MEM_STEPS.length - 1} step={1}
            value={Math.max(0, MEM_STEPS.findIndex((m) => m >= limit))}
            onChange={(e) => setLimit(MEM_STEPS[Number(e.target.value)])} className="br-range" aria-label="Límite de memoria" />
        </div>
        <p className="bot-config-hint">
          Si el bot pasa el límite durante 30 segundos se reinicia solo. Si pasa 3 veces en 10 minutos se deja
          apagado (seguro tiene una fuga de memoria) y te llega un aviso.
          {stats && stats.memoryRestarts > 0 && <> Se reinició <b>{stats.memoryRestarts}</b> {stats.memoryRestarts === 1 ? 'vez' : 'veces'} por memoria desde que el panel arrancó.</>}
        </p>
        <label className="br-check">
          <input type="checkbox" checked={autostart} onChange={(e) => setAutostart(e.target.checked)} />
          Encender solo cuando arranca el servidor
        </label>
      </div>

      {isAdmin && (
        <div className="card bot-config-card">
          <h3 className="bot-form-title">Secretos compartidos</h3>
          <p className="bot-config-hint">
            Variables que usan varios bots a la vez (por ejemplo una clave de API). Marca las que recibe este bot;
            si el <code>.env</code> del bot tiene una con el mismo nombre, manda la del <code>.env</code>.
            Se crean en <b>Bots → Secretos compartidos</b>.
          </p>
          {secrets.length === 0 ? (
            <p className="bot-config-hint">Todavía no hay secretos compartidos.</p>
          ) : (
            <div className="br-secrets">
              {secrets.map((s) => (
                <label key={s.id} className="br-check">
                  <input type="checkbox" checked={picked.includes(s.name)}
                    onChange={(e) => setPicked((p) => e.target.checked ? [...p, s.name] : p.filter((n) => n !== s.name))} />
                  <code>{s.name}</code> <span className="br-muted">{s.hint}{s.description ? ` · ${s.description}` : ''}</span>
                </label>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="br-save">
        <button className="btn btn-primary" onClick={save} disabled={saving}>{saving ? <span className="spinner" /> : 'Guardar cambios'}</button>
      </div>
    </div>
  )
}
