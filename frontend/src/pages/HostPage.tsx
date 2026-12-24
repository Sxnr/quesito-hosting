// =========================================================
// EQUIPO Y RED — Velocidad de internet, salud de los discos,
// actualizaciones del sistema y puertos de cada servidor.
// =========================================================

import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import DashboardLayout from '../layouts/DashboardLayout'
import PageHelp from '../components/PageHelp'
import { api, getApiError } from '../services/api'
import { toast } from '../components/Toast'

interface Settings { speedtest: 'off' | 'daily' | '6h'; speedHour: number; smartDaily: boolean }
interface Speed { ts: string; ping_ms: number | null; down_mbps: number | null; up_mbps: number | null; source: string; error: string | null }
interface Disk {
  device: string; model: string; serialTail: string; sizeGb: number | null; type: string
  passed: boolean | null; tempC: number | null; powerOnHours: number | null
  wearPct: number | null; verdict: 'ok' | 'warn' | 'bad' | 'unknown'; reasons: string[]; error?: string
}
interface Smart { installed: boolean; disks: Disk[]; error?: string; checkedAt?: number; at?: number }
interface Job { running: boolean; startedAt: number; finishedAt: number | null; ok: boolean | null; log: string[]; reboot: boolean; freedMb?: number }
interface Pkg { name: string; current: string; next: string }
interface Port { kind: string; id: number; name: string; status: string; port: number; proto: string; what: string; listening: boolean; path: string; externalTest: boolean }

const fmtTs = (ts: string) => new Date(ts).toLocaleString('es', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
const KIND: Record<string, string> = { minecraft: 'Minecraft', terraria: 'Terraria', teamspeak: 'TeamSpeak' }

function SpeedCard({ settings, onSettings }: { settings: Settings | null; onSettings: (s: Partial<Settings>) => void }) {
  const [items, setItems] = useState<Speed[]>([])
  const [running, setRunning] = useState(false)
  const load = useCallback(() => api.get<{ items: Speed[]; running: boolean }>('/api/host/speedtests?days=30').then((r) => { setItems(r.data.items); setRunning(r.data.running) }).catch(() => {}), [])
  useEffect(() => { void load() }, [load])
  const run = async () => {
    setRunning(true)
    try {
      const r = await api.post<Speed & { downMbps: number | null; upMbps: number | null; pingMs: number | null; error?: string }>('/api/host/speedtest', {}, { timeout: 0 })
      if (r.data.error) toast.error(`No se pudo medir: ${r.data.error}`)
      else toast.success(`↓ ${r.data.downMbps} Mbps · ↑ ${r.data.upMbps} Mbps · ${r.data.pingMs} ms`)
    } catch (e) { toast.error(getApiError(e, 'No se pudo medir')) } finally { setRunning(false); void load() }
  }
  const ok = items.filter((i) => !i.error && i.down_mbps != null)
  const last = ok[ok.length - 1]
  const maxD = Math.max(1, ...ok.map((i) => i.down_mbps ?? 0), ...ok.map((i) => i.up_mbps ?? 0))
  const avg = (k: 'down_mbps' | 'up_mbps') => ok.length ? Math.round(ok.reduce((a, i) => a + (i[k] ?? 0), 0) / ok.length) : null

  return (
    <section className="card st-card">
      <div className="st-head">
        <div><h3>Velocidad de internet</h3><p>Medida contra los servidores de Cloudflare (gasta unos 35 MB por prueba).</p></div>
        <button className="btn btn-primary btn-sm" onClick={run} disabled={running}>{running ? 'Midiendo… (≈30 s)' : 'Medir ahora'}</button>
      </div>
      <div className="st-kpis">
        <div><span>Bajada</span><b>{last ? `${last.down_mbps} Mbps` : '—'}</b></div>
        <div><span>Subida</span><b>{last ? `${last.up_mbps} Mbps` : '—'}</b></div>
        <div><span>Ping</span><b>{last?.ping_ms != null ? `${last.ping_ms} ms` : '—'}</b></div>
        <div><span>Promedio 30 días</span><b>{avg('down_mbps') != null ? `↓${avg('down_mbps')} ↑${avg('up_mbps')}` : '—'}</b></div>
      </div>
      {ok.length > 1 && (
        <div className="hp-speed" role="img" aria-label="Historial de velocidad: barras de bajada y subida por prueba">
          {ok.slice(-40).map((i) => (
            <span key={i.ts} className="hp-speed-col" title={`${fmtTs(i.ts)}: ↓${i.down_mbps} ↑${i.up_mbps} Mbps, ${i.ping_ms} ms`}>
              <span className="hp-down" style={{ height: `${((i.down_mbps ?? 0) / maxD) * 100}%` }} />
              <span className="hp-up" style={{ height: `${((i.up_mbps ?? 0) / maxD) * 100}%` }} />
            </span>
          ))}
        </div>
      )}
      {ok.length > 1 && <div className="hp-legend"><span className="hp-sw hp-down" /> Bajada <span className="hp-sw hp-up" /> Subida</div>}
      {last && <p className="st-note">Última: {fmtTs(last.ts)}{last.source === 'scheduled' ? ' (programada)' : ''}. Si es mucho menos que tu plan, revisa el cable o el router. Para jugar, lo que más importa es la <b>subida</b> y el ping.</p>}
      {settings && (
        <div className="hp-row">
          <label className="form-group"><span className="form-label">Medir solo</span>
            <select className="input" value={settings.speedtest} onChange={(e) => onSettings({ speedtest: e.target.value as Settings['speedtest'] })}>
              <option value="off">Nunca</option><option value="daily">Una vez al día</option><option value="6h">Cada 6 horas</option>
            </select>
          </label>
          {settings.speedtest === 'daily' && (
            <label className="form-group"><span className="form-label">A las</span>
              <select className="input" value={settings.speedHour} onChange={(e) => onSettings({ speedHour: Number(e.target.value) })}>
                {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}
              </select>
            </label>
          )}
        </div>
      )}
    </section>
  )
}

function DisksCard({ initial, settings, onSettings }: { initial: Smart | null; settings: Settings | null; onSettings: (s: Partial<Settings>) => void }) {
  const [smart, setSmart] = useState<Smart | null>(initial)
  const [busy, setBusy] = useState(false)
  useEffect(() => { setSmart(initial) }, [initial])
  const check = async () => {
    setBusy(true)
    try { setSmart((await api.post<Smart>('/api/host/smart', {}, { timeout: 120_000 })).data) }
    catch (e) { toast.error(getApiError(e, 'No se pudieron revisar los discos')) } finally { setBusy(false) }
  }
  const label = { ok: 'Sano', warn: 'Vigilar', bad: 'Fallando', unknown: 'Sin datos' }
  return (
    <section className="card st-card">
      <div className="st-head">
        <div><h3>Salud de los discos</h3><p>Lo que cada disco dice de sí mismo (SMART). Avisa antes de que se rompa.</p></div>
        <button className="btn btn-ghost btn-sm" onClick={check} disabled={busy}>{busy ? 'Revisando…' : 'Revisar ahora'}</button>
      </div>
      {!smart && <p className="st-muted">Toca «Revisar ahora» para ver cómo están.</p>}
      {smart && !smart.installed && (
        <div className="st-warn">Falta un programa para leer los discos. En el servidor corre:
          <pre className="hp-cmd">sudo apt install smartmontools</pre>
          y vuelve a tocar «Revisar ahora».
        </div>
      )}
      {smart?.error && <p className="st-muted">{smart.error}</p>}
      {smart?.installed && smart.disks.length === 0 && !smart.error && <p className="st-muted">No se encontraron discos que se puedan revisar.</p>}
      <div className="hp-disks">
        {smart?.disks.map((d) => (
          <div key={d.device} className={`hp-disk hp-disk--${d.verdict}`}>
            <div className="hp-disk-head">
              <b>{d.model}</b>
              <span className={`hp-pill hp-pill--${d.verdict}`}>{label[d.verdict]}</span>
            </div>
            <small>{d.device} · {d.type}{d.sizeGb ? ` · ${d.sizeGb} GB` : ''}{d.serialTail ? ` · …${d.serialTail}` : ''}</small>
            <div className="hp-disk-facts">
              {d.tempC != null && <span>🌡️ {d.tempC}°C</span>}
              {d.powerOnHours != null && <span>⏱️ {Math.round(d.powerOnHours / 24)} días encendido en total</span>}
              {d.wearPct != null && <span>🔋 gastado {d.wearPct}%</span>}
            </div>
            <ul>{d.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
          </div>
        ))}
      </div>
      {settings && (
        <label className="mon-check hp-check">
          <input type="checkbox" checked={settings.smartDaily} onChange={(e) => onSettings({ smartDaily: e.target.checked })} />
          Revisar los discos una vez al día y avisar si alguno empieza a fallar
        </label>
      )}
    </section>
  )
}

function UpdatesCard({ initialJob }: { initialJob: Job | null }) {
  const [pkgs, setPkgs] = useState<Pkg[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [job, setJob] = useState<Job | null>(initialJob)
  const logRef = useRef<HTMLPreElement>(null)
  useEffect(() => { setJob(initialJob) }, [initialJob])

  const check = async () => {
    setLoading(true)
    try { setPkgs((await api.get<{ packages: Pkg[] }>('/api/host/updates', { timeout: 300_000 })).data.packages) }
    catch (e) { toast.error(getApiError(e, 'No se pudo buscar actualizaciones')) } finally { setLoading(false) }
  }

  useEffect(() => {
    if (!job?.running) return
    const t = setInterval(() => {
      api.get<{ job: Job }>('/api/host/updates/job').then((r) => {
        setJob(r.data.job)
        if (!r.data.job?.running) {
          if (r.data.job?.ok) toast.success('Actualizaciones instaladas'); else toast.error('La instalación terminó con errores: mira el detalle')
          setPkgs(null)
        }
      }).catch(() => {})
    }, 2000)
    return () => clearInterval(t)
  }, [job?.running])

  useEffect(() => { logRef.current?.scrollTo({ top: logRef.current.scrollHeight }) }, [job?.log.length])

  const apply = async () => {
    if (!window.confirm(`¿Instalar ${pkgs?.length ?? ''} actualizaciones? Algunos servicios (Nginx, PostgreSQL…) pueden reiniciarse unos segundos. Tus archivos de configuración no se tocan.`)) return
    try { await api.post('/api/host/updates/apply'); setJob({ running: true, startedAt: Date.now(), finishedAt: null, ok: null, log: [], reboot: false }) }
    catch (e) { toast.error(getApiError(e, 'No se pudo empezar')) }
  }

  return (
    <section className="card st-card">
      <div className="st-head">
        <div><h3>Actualizaciones del sistema</h3><p>Parches de seguridad y arreglos del sistema operativo, con un botón.</p></div>
        <button className="btn btn-ghost btn-sm" onClick={check} disabled={loading || !!job?.running}>{loading ? 'Buscando… (puede tardar)' : 'Buscar actualizaciones'}</button>
      </div>
      {pkgs && pkgs.length === 0 && <p className="st-muted">✅ Todo al día.</p>}
      {pkgs && pkgs.length > 0 && (
        <>
          <p className="st-muted">{pkgs.length} paquete{pkgs.length === 1 ? '' : 's'} para actualizar:</p>
          <ul className="hp-pkgs">
            {pkgs.slice(0, 200).map((p) => <li key={p.name}><b>{p.name}</b><span>{p.current ? `${p.current} → ` : ''}{p.next}</span></li>)}
          </ul>
          <button className="btn btn-primary btn-sm" onClick={apply} disabled={!!job?.running}>Instalar todo</button>
        </>
      )}
      {job && (
        <div className="hp-job">
          <b>{job.running ? '⏳ Instalando…' : job.ok ? '✅ Instalación terminada' : '⚠️ La instalación terminó con errores'}</b>
          {!job.running && job.freedMb !== undefined && <p className="st-ok">🧹 Se limpiaron cachés y archivos basura: {job.freedMb >= 1024 ? `${(job.freedMb / 1024).toFixed(1)} GB` : `${job.freedMb} MB`} liberados.</p>}
          {job.reboot && !job.running && <p className="st-warn">Algunas actualizaciones (como el kernel) necesitan reiniciar el equipo. Hazlo cuando nadie esté jugando, desde Energía.</p>}
          {job.log.length > 0 && <pre ref={logRef} className="hp-log">{job.log.join('\n')}</pre>}
        </div>
      )}
    </section>
  )
}

function PortsCard() {
  const navigate = useNavigate()
  const [ports, setPorts] = useState<Port[] | null>(null)
  useEffect(() => { api.get<{ ports: Port[] }>('/api/host/ports').then((r) => setPorts(r.data.ports)).catch(() => setPorts([])) }, [])
  return (
    <section className="card st-card">
      <div className="st-head"><div><h3>Puertos de los servidores</h3><p>Qué puerto usa cada servidor y si está escuchando. Estos son los que se abren en el router.</p></div></div>
      {ports === null && <p className="st-muted">Cargando…</p>}
      {ports?.length === 0 && <p className="st-muted">No hay servidores de juegos todavía.</p>}
      {!!ports?.length && (
        <div className="hp-ports">
          {ports.map((p) => (
            <div key={`${p.kind}:${p.id}:${p.proto}:${p.port}`} className="hp-port">
              <span className="hp-port-name"><b>{p.name}</b><small>{KIND[p.kind] ?? p.kind} · {p.what}</small></span>
              <code>{p.port}/{p.proto}</code>
              <span className={`hp-pill ${p.listening ? 'hp-pill--ok' : p.status === 'online' ? 'hp-pill--bad' : 'hp-pill--unknown'}`}>
                {p.listening ? 'Escuchando' : p.status === 'online' ? 'No escucha' : 'Apagado'}
              </span>
              {p.externalTest
                ? <button className="btn btn-ghost btn-sm" onClick={() => navigate(p.path)}>Probar desde internet</button>
                : <span className="hp-port-hint">Pide a un amigo que entre para probarlo</span>}
            </div>
          ))}
        </div>
      )}
      <p className="st-note">«Escuchando» significa que el servidor está listo en este equipo. Si igual no pueden entrar desde afuera, falta abrir ese puerto en el router (mira SERVIDOR.md). En Minecraft, la pestaña «Información» tiene una prueba desde internet paso a paso.</p>
    </section>
  )
}

export default function HostPage() {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [smart, setSmart] = useState<Smart | null>(null)
  const [job, setJob] = useState<Job | null>(null)
  useEffect(() => {
    api.get<{ settings: Settings; smart: Smart | null; job: Job | null }>('/api/host/health').then((r) => {
      setSettings(r.data.settings); setSmart(r.data.smart); setJob(r.data.job)
    }).catch((e) => toast.error(getApiError(e, 'No se pudo cargar')))
  }, [])
  const save = async (p: Partial<Settings>) => {
    try { setSettings((await api.put<{ settings: Settings }>('/api/host/settings', p)).data.settings); toast.success('Guardado') }
    catch (e) { toast.error(getApiError(e, 'No se pudo guardar')) }
  }
  return (
    <DashboardLayout>
      <div className="dashboard-content">
        <div className="page-header">
          <div>
            <h1 className="page-title">Equipo y red</h1>
            <p className="page-subtitle">El estado del computador que tiene todo encendido</p>
          </div>
        </div>
        <PageHelp id="equipo">
          Revisa tu internet, la salud de los discos y las actualizaciones del sistema sin abrir la terminal.
          Los discos y la velocidad se pueden revisar solos todos los días.
        </PageHelp>
        <div className="st-grid">
          <SpeedCard settings={settings} onSettings={save} />
          <DisksCard initial={smart} settings={settings} onSettings={save} />
          <UpdatesCard initialJob={job} />
          <PortsCard />
        </div>
      </div>
    </DashboardLayout>
  )
}
