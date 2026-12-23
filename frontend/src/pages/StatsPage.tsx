// =========================================================
// ESTADÍSTICAS — Calendario de encendido, quién consume más,
// cuándo se llena el disco y cuánto cuesta la luz.
// =========================================================

import { useEffect, useMemo, useState } from 'react'
import DashboardLayout from '../layouts/DashboardLayout'
import PageHelp from '../components/PageHelp'
import { api, getApiError } from '../services/api'
import { isAdmin } from '../utils/access'
import { toast } from '../components/Toast'

interface UptimeRow { kind: string; id: number; name: string; days: Record<string, number> }
interface RankRow {
  kind: string; id: number; name: string; onlineMinToday: number
  cpu: number | null; ramMb: number | null; baselineCpu: number | null; baselineRamMb: number | null
  cpuSpike: boolean; ramSpike: boolean; playersMax: number
}
interface Disk {
  pct: number; totalGb: number; usedGb: number; perDayPct: number | null; perDayGb: number | null
  daysTo90: number | null; daysToFull: number | null; points: { t: string; pct: number }[]; enoughData: boolean
}
interface Energy {
  settings: { idleW: number; maxW: number; price: number; currency: string }
  days: { day: string; kwh: number; minutes: number }[]
  totalKwh: number; perDayKwh: number; monthKwh: number; monthCost: number | null; avgWatts: number
}

const KIND: Record<string, string> = { host: 'Servidor (panel)', minecraft: 'Minecraft', terraria: 'Terraria', teamspeak: 'TeamSpeak', bot: 'Bot' }

function lastDays(n: number): string[] {
  const out: string[] = []
  const d = new Date()
  for (let i = n - 1; i >= 0; i--) {
    const x = new Date(d.getFullYear(), d.getMonth(), d.getDate() - i)
    out.push(`${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`)
  }
  return out
}

const level = (pct: number | undefined) =>
  pct === undefined ? 'none' : pct >= 95 ? 'l4' : pct >= 60 ? 'l3' : pct >= 25 ? 'l2' : pct > 0 ? 'l1' : 'l0'

const fmtDate = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString('es', { day: 'numeric', month: 'short' })

function UptimeCard() {
  const [rows, setRows] = useState<UptimeRow[] | null>(null)
  const [range, setRange] = useState(30)
  useEffect(() => {
    api.get<{ servers: UptimeRow[] }>(`/api/stats/uptime?days=${range}`).then((r) => setRows(r.data.servers)).catch(() => setRows([]))
  }, [range])
  const days = useMemo(() => lastDays(range), [range])

  return (
    <section className="card st-card">
      <div className="st-head">
        <div>
          <h3>Calendario de encendido</h3>
          <p>Cada cuadrito es un día: más intenso = más horas encendido.</p>
        </div>
        <div className="st-seg" role="group" aria-label="Rango">
          {[30, 90].map((d) => (
            <button key={d} className={range === d ? 'on' : ''} onClick={() => setRange(d)}>{d} días</button>
          ))}
        </div>
      </div>
      {rows === null && <p className="st-muted">Cargando…</p>}
      {rows?.length === 0 && <p className="st-muted">Todavía no hay datos: se empiezan a juntar desde que actualizas el panel (uno por minuto).</p>}
      {!!rows?.length && (
        <div className="st-uptime">
          {rows.map((r) => {
            const vals = days.map((d) => r.days[d]).filter((v): v is number => v !== undefined)
            const avg = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null
            return (
              <div key={`${r.kind}:${r.id}`} className="st-urow">
                <div className="st-uname">
                  <b>{r.name}</b>
                  <small>{KIND[r.kind] ?? r.kind}{avg != null ? ` · ${avg.toFixed(0)}% del tiempo` : ''}</small>
                </div>
                <div className={`st-cells st-cells--${range}`}>
                  {days.map((d) => (
                    <span key={d} className={`st-cell ${level(r.days[d])}`}
                      title={`${fmtDate(d)}: ${r.days[d] === undefined ? 'sin datos' : `${r.days[d]}% encendido (${Math.round((r.days[d] / 100) * 24 * 10) / 10} h)`}`} />
                  ))}
                </div>
              </div>
            )
          })}
          <div className="st-legend" aria-hidden>
            <span>Menos</span>
            {['l0', 'l1', 'l2', 'l3', 'l4'].map((l) => <span key={l} className={`st-cell ${l}`} />)}
            <span>Más</span>
            <span className="st-cell none" style={{ marginLeft: 10 }} /> <span>sin datos</span>
          </div>
        </div>
      )}
    </section>
  )
}

function RankingCard() {
  const [rows, setRows] = useState<RankRow[] | null>(null)
  useEffect(() => {
    api.get<{ servers: RankRow[] }>('/api/stats/ranking').then((r) => setRows(r.data.servers)).catch(() => setRows([]))
  }, [])
  const maxCpu = Math.max(1, ...(rows ?? []).map((r) => r.cpu ?? 0))
  const maxRam = Math.max(1, ...(rows ?? []).map((r) => r.ramMb ?? 0))
  const spikes = (rows ?? []).filter((r) => r.cpuSpike || r.ramSpike)

  return (
    <section className="card st-card">
      <div className="st-head">
        <div>
          <h3>Quién consume más hoy</h3>
          <p>Promedio de hoy mientras estuvo encendido, comparado con los 7 días anteriores.</p>
        </div>
      </div>
      {spikes.length > 0 && (
        <div className="st-warn" role="status">
          ⚠️ {spikes.map((s) => s.name).join(', ')} {spikes.length === 1 ? 'está gastando' : 'están gastando'} bastante más que lo normal.
          Puede ser un plugin, mod o código que se quedó pegado.
        </div>
      )}
      {rows === null && <p className="st-muted">Cargando…</p>}
      {rows?.length === 0 && <p className="st-muted">Todavía no hay datos de hoy.</p>}
      {!!rows?.length && (
        <div className="st-rank">
          <div className="st-rank-row st-rank-th">
            <span>Servidor</span><span>CPU</span><span>RAM</span>
          </div>
          {rows.map((r) => (
            <div key={`${r.kind}:${r.id}`} className="st-rank-row">
              <span className="st-rank-name">
                <b>{r.name}</b>
                <small>{KIND[r.kind] ?? r.kind} · {!r.onlineMinToday ? 'apagado hoy' : r.onlineMinToday < 60 ? `${r.onlineMinToday} min encendido hoy` : `${Math.round(r.onlineMinToday / 6) / 10} h encendido hoy`}</small>
              </span>
              <span className="st-bar-cell">
                <span className="st-bar"><span className={`st-fill ${r.cpuSpike ? 'hot' : ''}`} style={{ width: `${((r.cpu ?? 0) / maxCpu) * 100}%` }} /></span>
                <span className="st-val">{r.cpu == null ? '—' : `${r.cpu}%`}{r.baselineCpu != null && <small> (normal {r.baselineCpu}%)</small>}</span>
              </span>
              <span className="st-bar-cell">
                <span className="st-bar"><span className={`st-fill ram ${r.ramSpike ? 'hot' : ''}`} style={{ width: `${((r.ramMb ?? 0) / maxRam) * 100}%` }} /></span>
                <span className="st-val">{r.ramMb == null ? '—' : `${r.ramMb} MB`}{r.baselineRamMb != null && <small> (normal {r.baselineRamMb} MB)</small>}</span>
              </span>
            </div>
          ))}
          <p className="st-note">La CPU se mide sobre un núcleo: 100% = un núcleo completo, y puede pasar de 100% si usa varios.</p>
        </div>
      )}
    </section>
  )
}

function Spark({ points }: { points: { pct: number }[] }) {
  if (points.length < 2) return null
  const w = 300; const h = 60
  const min = Math.max(0, Math.min(...points.map((p) => p.pct)) - 2)
  const max = Math.min(100, Math.max(...points.map((p) => p.pct)) + 2)
  const span = Math.max(1, max - min)
  const d = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${((i / (points.length - 1)) * w).toFixed(1)},${(h - ((p.pct - min) / span) * h).toFixed(1)}`).join(' ')
  return (
    <svg className="st-spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role="img" aria-label={`Uso del disco en los últimos 14 días, de ${points[0].pct}% a ${points[points.length - 1].pct}%`}>
      <path d={d} fill="none" stroke="var(--color-primary)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

function DiskCard() {
  const [d, setD] = useState<Disk | null>(null)
  useEffect(() => { api.get<Disk>('/api/stats/disk').then((r) => setD(r.data)).catch(() => {}) }, [])
  if (!d) return <section className="card st-card"><h3>Disco</h3><p className="st-muted">Cargando…</p></section>
  const when = (days: number | null) => {
    if (days == null) return null
    const x = new Date(); x.setDate(x.getDate() + days)
    return x.toLocaleDateString('es', { day: 'numeric', month: 'long', year: 'numeric' })
  }
  let msg: string
  if (!d.enoughData) msg = 'Todavía faltan datos: en un par de días podrás ver a qué ritmo se llena.'
  else if (d.daysToFull == null) msg = 'El uso del disco está estable: a este ritmo no se va a llenar.'
  else if (d.daysToFull === 0) msg = 'El disco ya está lleno.'
  else msg = `A este ritmo se llena en unos ${d.daysToFull} días (cerca del ${when(d.daysToFull)}).`
  const danger = d.daysToFull != null && d.daysToFull <= 30

  return (
    <section className="card st-card">
      <div className="st-head"><div><h3>¿Cuándo se llena el disco?</h3><p>Según cómo creció en las últimas 2 semanas.</p></div></div>
      <div className="st-disk">
        <div className="st-big">{Math.round(d.pct)}%<small>{d.usedGb} de {d.totalGb} GB</small></div>
        <div className="st-disk-text">
          <p className={danger ? 'st-danger' : ''}>{msg}</p>
          {d.perDayGb != null && d.perDayGb > 0.01 && <p className="st-muted">Crece unos {d.perDayGb} GB por día.</p>}
          {d.daysTo90 != null && d.daysTo90 > 0 && d.daysToFull != null && <p className="st-muted">Llegaría al 90% en {d.daysTo90} días.</p>}
          {danger && <p className="st-muted">Puedes liberar espacio en Configuración → Liberar espacio, o mandar backups fuera de casa.</p>}
        </div>
      </div>
      <Spark points={d.points} />
    </section>
  )
}

function EnergyCard() {
  const [e, setE] = useState<Energy | null>(null)
  const [form, setForm] = useState({ idleW: '', maxW: '', price: '', currency: '' })
  const [saving, setSaving] = useState(false)
  const load = () => api.get<Energy>('/api/stats/energy').then((r) => {
    setE(r.data)
    const s = r.data.settings
    setForm({ idleW: String(s.idleW), maxW: String(s.maxW), price: s.price ? String(s.price) : '', currency: s.currency })
  }).catch(() => {})
  useEffect(() => { void load() }, [])

  const save = async (ev: React.FormEvent) => {
    ev.preventDefault(); setSaving(true)
    try {
      await api.put('/api/stats/energy', { idleW: Number(form.idleW), maxW: Number(form.maxW), price: Number(form.price || 0), currency: form.currency })
      toast.success('Guardado'); await load()
    } catch (err) { toast.error(getApiError(err, 'No se pudo guardar')) } finally { setSaving(false) }
  }

  const maxK = Math.max(0.001, ...(e?.days ?? []).map((d) => d.kwh))
  const money = (v: number) => `${e?.settings.currency ?? '$'}${v.toLocaleString('es', { maximumFractionDigits: v >= 100 ? 0 : 2 })}`

  return (
    <section className="card st-card">
      <div className="st-head"><div><h3>Electricidad</h3><p>Estimado según el uso de CPU de cada minuto.</p></div></div>
      {!e ? <p className="st-muted">Cargando…</p> : (
        <>
          <div className="st-kpis">
            <div><span>Promedio</span><b>{e.avgWatts} W</b></div>
            <div><span>Por día</span><b>{e.perDayKwh} kWh</b></div>
            <div><span>Al mes</span><b>{e.monthKwh} kWh</b></div>
            <div><span>Costo al mes</span><b>{e.monthCost != null ? money(e.monthCost) : '—'}</b></div>
          </div>
          {e.days.length > 0 && (
            <div className="st-bars" role="img" aria-label={`kWh por día de los últimos ${e.days.length} días`}>
              {e.days.map((d) => (
                <span key={d.day} className="st-vbar" style={{ height: `${Math.max(3, (d.kwh / maxK) * 100)}%` }}
                  title={`${fmtDate(d.day)}: ${d.kwh} kWh${d.minutes < 1400 ? ` (${Math.round(d.minutes / 60)} h medidas)` : ''}`} />
              ))}
            </div>
          )}
          <form className="st-energy-form" onSubmit={save}>
            <label className="form-group"><span className="form-label">Consumo en reposo (W)</span>
              <input className="input" type="number" min={1} max={5000} value={form.idleW} onChange={(ev) => setForm({ ...form, idleW: ev.target.value })} /></label>
            <label className="form-group"><span className="form-label">Consumo al máximo (W)</span>
              <input className="input" type="number" min={1} max={5000} value={form.maxW} onChange={(ev) => setForm({ ...form, maxW: ev.target.value })} /></label>
            <label className="form-group"><span className="form-label">Precio del kWh</span>
              <input className="input" type="number" min={0} step="any" placeholder="ej. 180" value={form.price} onChange={(ev) => setForm({ ...form, price: ev.target.value })} /></label>
            <label className="form-group"><span className="form-label">Moneda</span>
              <input className="input" maxLength={6} value={form.currency} onChange={(ev) => setForm({ ...form, currency: ev.target.value })} /></label>
            <button className="btn btn-primary btn-sm" disabled={saving}>{saving ? 'Guardando…' : 'Guardar'}</button>
          </form>
          <p className="st-note">
            Si no sabes los watts: un PC de escritorio suele gastar 30–60 W en reposo y 100–200 W a full. Con un enchufe medidor
            lo sabrás exacto. El precio del kWh sale en tu boleta de la luz. Solo se cuentan las horas con el panel encendido.
          </p>
        </>
      )}
    </section>
  )
}

export default function StatsPage() {
  const admin = isAdmin()
  return (
    <DashboardLayout>
      <div className="dashboard-content">
        <div className="page-header">
          <div>
            <h1 className="page-title">Estadísticas</h1>
            <p className="page-subtitle">Cómo se usan tus servidores en el tiempo</p>
          </div>
        </div>
        <PageHelp id="estadisticas">
          El panel mide cada minuto qué está encendido y cuánto consume. Aquí ves los días que estuvo prendido cada servidor,
          quién gasta más{admin ? ', cuándo se llenaría el disco y cuánto cuesta la luz' : ''}.
        </PageHelp>
        <div className="st-grid">
          <UptimeCard />
          <RankingCard />
          {admin && <DiskCard />}
          {admin && <EnergyCard />}
        </div>
      </div>
    </DashboardLayout>
  )
}
