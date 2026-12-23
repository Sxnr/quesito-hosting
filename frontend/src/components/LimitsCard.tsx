// Límites de CPU y RAM por servidor (solo admin)
import { useEffect, useState } from 'react'
import { api, getApiError } from '../services/api'
import { toast } from './Toast'

interface Limits { cores: string | null; lowPriority: boolean; maxRamMb: number | null; ramAction: 'warn' | 'restart' }
interface Row { kind: string; id: number; name: string; status: string; limits: Limits }
const KIND: Record<string, string> = { minecraft: 'Minecraft', terraria: 'Terraria', teamspeak: 'TeamSpeak' }

function LimitRow({ row, cpus, onSaved }: { row: Row; cpus: number; onSaved: (l: Limits) => void }) {
  const [d, setD] = useState({ cores: row.limits.cores ?? '', lowPriority: row.limits.lowPriority, maxRamMb: row.limits.maxRamMb ? String(row.limits.maxRamMb) : '', ramAction: row.limits.ramAction })
  const [busy, setBusy] = useState(false)
  const dirty = d.cores !== (row.limits.cores ?? '') || d.lowPriority !== row.limits.lowPriority ||
    d.maxRamMb !== (row.limits.maxRamMb ? String(row.limits.maxRamMb) : '') || d.ramAction !== row.limits.ramAction
  const save = async () => {
    setBusy(true)
    try {
      const { data } = await api.put<{ limits: Limits; note: string }>(`/api/limits/${row.kind}/${row.id}`, {
        cores: d.cores || null, lowPriority: d.lowPriority, maxRamMb: d.maxRamMb ? Number(d.maxRamMb) : null, ramAction: d.ramAction,
      })
      onSaved(data.limits)
      toast.success(row.status === 'online' && (d.cores || d.lowPriority) ? `Guardado. ${data.note}` : 'Guardado')
    } catch (e) { toast.error(getApiError(e, 'No se pudo guardar')) } finally { setBusy(false) }
  }
  return (
    <div className="lim-row">
      <span className="hp-port-name"><b>{row.name}</b><small>{KIND[row.kind] ?? row.kind}</small></span>
      <label className="lim-field"><span>Núcleos</span>
        <input className="input" value={d.cores} placeholder={`Todos (0-${cpus - 1})`} onChange={(e) => setD({ ...d, cores: e.target.value })} />
      </label>
      <label className="lim-field"><span>RAM máx. (MB)</span>
        <input className="input" inputMode="numeric" value={d.maxRamMb} placeholder="Sin límite" onChange={(e) => setD({ ...d, maxRamMb: e.target.value.replace(/\D/g, '') })} />
      </label>
      <label className="lim-field"><span>Si se pasa</span>
        <select className="input" value={d.ramAction} disabled={!d.maxRamMb} onChange={(e) => setD({ ...d, ramAction: e.target.value as Limits['ramAction'] })}>
          <option value="warn">Avisar</option><option value="restart">Reiniciar</option>
        </select>
      </label>
      <label className="mon-check lim-check"><input type="checkbox" checked={d.lowPriority} onChange={(e) => setD({ ...d, lowPriority: e.target.checked })} /> Prioridad baja</label>
      <button className="btn btn-primary btn-sm" onClick={save} disabled={!dirty || busy}>{busy ? '…' : 'Guardar'}</button>
    </div>
  )
}

export default function LimitsCard() {
  const [data, setData] = useState<{ cpus: number; totalRamMb: number; servers: Row[] } | null>(null)
  useEffect(() => { api.get('/api/limits').then((r) => setData(r.data)).catch(() => setData({ cpus: 1, totalRamMb: 0, servers: [] })) }, [])
  return (
    <div className="card lim-card">
      <div className="st-head">
        <div>
          <h3>Límites por servidor</h3>
          <p>Para que un servidor pesado no deje sin recursos a los demás. Este equipo tiene {data?.cpus ?? '…'} núcleos{data?.totalRamMb ? ` y ${(data.totalRamMb / 1024).toFixed(1)} GB de RAM` : ''}.</p>
        </div>
      </div>
      {data?.servers.length === 0 && <p className="st-muted">No hay servidores de juegos todavía.</p>}
      {data?.servers.map((s) => (
        <LimitRow key={`${s.kind}:${s.id}`} row={s} cpus={data.cpus}
          onSaved={(l) => setData({ ...data, servers: data.servers.map((x) => (x.kind === s.kind && x.id === s.id ? { ...x, limits: l } : x)) })} />
      ))}
      <p className="st-note">
        <b>Núcleos</b>: «0-1» usa solo los dos primeros. <b>Prioridad baja</b>: si la CPU está ocupada, este servidor espera su turno.
        Los dos se aplican la próxima vez que lo enciendas. <b>RAM máx.</b> se revisa cada 30 segundos (en Minecraft la RAM principal ya la fija su ajuste de memoria).
      </p>
    </div>
  )
}
