// Pedir mods/plugins para un servidor, y revisar las solicitudes
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { api, getApiError } from '../../services/api'
import { toast } from '../Toast'
import { timeAgo } from '../../utils/timeAgo'

interface Req {
  id: string; serverId: number; serverName: string; username: string | null; source: string; projectId: string
  title: string; icon: string | null; url: string | null; note: string | null
  status: 'pending' | 'installed' | 'rejected'; reply: string | null; decidedBy: string | null; createdAt: string
  canDecide: boolean; mine: boolean
}
interface Hit { source: string; id: string; title: string; description: string; author: string; downloads: number; icon: string | null; url: string }

const STATUS = { pending: 'Esperando', installed: 'Instalado', rejected: 'Rechazado' }
const fmtDl = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} M` : n >= 1e3 ? `${Math.round(n / 1e3)} mil` : String(n))

function Icon({ src }: { src: string | null }) {
  const [broken, setBroken] = useState(false)
  return src && !broken
    ? <img className="mr-icon" src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} />
    : <span className="mr-icon mr-icon--empty" aria-hidden="true">🧩</span>
}

export default function ModRequests() {
  const [items, setItems] = useState<Req[] | null>(null)
  const [servers, setServers] = useState<{ id: number; name: string }[]>([])
  const [server, setServer] = useState<number | null>(null)
  const [q, setQ] = useState('')
  const [source, setSource] = useState<'modrinth' | 'hangar'>('modrinth')
  const [hits, setHits] = useState<Hit[] | null>(null)
  const [kind, setKind] = useState<string>('mod')
  const [searching, setSearching] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(() => api.get<{ items: Req[]; servers: { id: number; name: string }[] }>('/api/mod-requests').then((r) => {
    setItems(r.data.items); setServers(r.data.servers)
    setServer((s) => s ?? r.data.servers[0]?.id ?? null)
  }).catch(() => setItems([])), [])
  useEffect(() => { void load() }, [load])

  const doSearch = async (e?: FormEvent) => {
    e?.preventDefault()
    if (!server) return
    setSearching(true)
    try {
      const { data } = await api.get<{ hits: Hit[]; kind: string }>('/api/mod-requests/search', { params: { server, q, source } })
      setHits(data.hits); setKind(data.kind)
    } catch (err) { toast.error(getApiError(err, 'No se pudo buscar')) } finally { setSearching(false) }
  }

  const ask = async (h: Hit) => {
    const note = window.prompt(`¿Por qué quieres ${h.title}? (opcional, lo verá quien lo instale)`, '')
    if (note === null) return
    setBusy(h.id)
    try {
      await api.post('/api/mod-requests', { serverId: server, source: h.source, id: h.id, title: h.title, icon: h.icon, url: h.url, note })
      toast.success('¡Pedido! Te avisaremos en la campanita')
      await load()
    } catch (err) { toast.error(getApiError(err, 'No se pudo pedir')) } finally { setBusy(null) }
  }

  const approve = async (r: Req) => {
    if (!window.confirm(`¿Instalar ${r.title} en ${r.serverName}? Se instalan también los mods que necesite.`)) return
    setBusy(r.id)
    try {
      const { data } = await api.post<{ restart: boolean; notes: string[] }>(`/api/mod-requests/${r.id}/approve`, {}, { timeout: 180_000 })
      toast.success(data.restart ? `${r.title} instalado. Reinicia el servidor para usarlo.` : `${r.title} instalado`)
      for (const n of data.notes ?? []) toast.info(n)
      await load()
    } catch (err) { toast.error(getApiError(err, 'No se pudo instalar')) } finally { setBusy(null) }
  }
  const reject = async (r: Req) => {
    const why = window.prompt(`¿Por qué no se instala ${r.title}? (se le avisa a ${r.username ?? 'quien lo pidió'})`, '')
    if (why === null) return
    setBusy(r.id)
    try { await api.post(`/api/mod-requests/${r.id}/reject`, { reply: why }); await load() }
    catch (err) { toast.error(getApiError(err, 'No se pudo rechazar')) } finally { setBusy(null) }
  }
  const cancel = async (r: Req) => {
    setBusy(r.id)
    try { await api.delete(`/api/mod-requests/${r.id}`); await load() }
    catch (err) { toast.error(getApiError(err, 'No se pudo cancelar')) } finally { setBusy(null) }
  }

  const pending = (items ?? []).filter((r) => r.status === 'pending')
  const done = (items ?? []).filter((r) => r.status !== 'pending')

  if (items && !servers.length) return <div className="card mr-card"><p className="st-muted">No tienes servidores de Minecraft asignados todavía. Pídele al admin que te dé acceso a uno.</p></div>

  return (
    <div className="mr-wrap">
      <section className="card mr-card">
        <h3>Pedir un {kind === 'plugin' ? 'plugin' : 'mod'}</h3>
        <form className="mr-search" onSubmit={doSearch}>
          <select className="input" value={server ?? ''} onChange={(e) => { setServer(Number(e.target.value)); setHits(null) }} aria-label="Servidor">
            {servers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <select className="input mr-src" value={source} onChange={(e) => setSource(e.target.value as 'modrinth' | 'hangar')} aria-label="Dónde buscar">
            <option value="modrinth">Modrinth</option><option value="hangar">Hangar (plugins)</option>
          </select>
          <input className="input mr-q" placeholder="Buscar por nombre…" value={q} onChange={(e) => setQ(e.target.value)} />
          <button className="btn btn-primary" disabled={searching || !server}>{searching ? 'Buscando…' : 'Buscar'}</button>
        </form>
        {hits && hits.length === 0 && <p className="st-muted">No se encontró nada para este servidor.</p>}
        {hits && hits.length > 0 && (
          <ul className="mr-hits">
            {hits.map((h) => {
              const already = pending.find((r) => r.serverId === server && r.projectId === h.id)
              return (
                <li key={h.id}>
                  <Icon src={h.icon} />
                  <div className="mr-main">
                    <b>{h.url ? <a href={h.url} target="_blank" rel="noopener noreferrer">{h.title}</a> : h.title}</b>
                    <small>{h.description}</small>
                    <small className="mr-dim">de {h.author} · {fmtDl(h.downloads)} descargas</small>
                  </div>
                  <button className="btn btn-ghost btn-sm" onClick={() => ask(h)} disabled={!!already || busy === h.id}>{already ? 'Ya pedido' : 'Pedir'}</button>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      <section className="card mr-card">
        <h3>Solicitudes {pending.length > 0 && <span className="mr-count">{pending.length}</span>}</h3>
        {items === null && <p className="st-muted">Cargando…</p>}
        {items?.length === 0 && <p className="st-muted">Nadie ha pedido nada todavía.</p>}
        <ul className="mr-list">
          {[...pending, ...done].map((r) => (
            <li key={r.id} className={`mr-item mr-item--${r.status}`}>
              <Icon src={r.icon} />
              <div className="mr-main">
                <b>{r.url ? <a href={r.url} target="_blank" rel="noopener noreferrer">{r.title}</a> : r.title} <span className={`hp-pill mr-st--${r.status}`}>{STATUS[r.status]}</span></b>
                <small>{r.serverName} · pedido por {r.mine ? 'ti' : r.username ?? 'alguien'} {timeAgo(r.createdAt)}</small>
                {r.note && <small className="mr-note">«{r.note}»</small>}
                {r.status !== 'pending' && <small className="mr-dim">{r.status === 'installed' ? 'Instalado' : 'Rechazado'} por {r.decidedBy}{r.reply ? `: ${r.reply}` : ''}</small>}
              </div>
              {r.status === 'pending' && (
                <div className="mr-actions">
                  {r.canDecide && <button className="btn btn-primary btn-sm" onClick={() => approve(r)} disabled={busy === r.id}>{busy === r.id ? 'Instalando…' : 'Instalar'}</button>}
                  {r.canDecide && <button className="btn btn-ghost btn-sm" onClick={() => reject(r)} disabled={busy === r.id}>Rechazar</button>}
                  {r.mine && !r.canDecide && <button className="btn btn-ghost btn-sm" onClick={() => cancel(r)} disabled={busy === r.id}>Cancelar</button>}
                </div>
              )}
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}
