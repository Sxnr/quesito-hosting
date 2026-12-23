// =========================================================
// DASHBOARD PAGE — Overview con widgets que cada usuario
// puede mostrar, ocultar y ordenar a su gusto.
// =========================================================

import { useState, type ReactNode } from 'react'
import PageHelp from '../components/PageHelp'
import DashboardLayout   from '../layouts/DashboardLayout'
import MetricCard        from '../components/MetricCard'
import MetricChart       from '../components/MetricChart'
import { fmtRate }       from '../utils/format'
import ServerInfoStrip   from '../components/ServerInfoStrip'
import FleetWidget       from '../components/FleetWidget'
import { useMetrics }    from '../hooks/useMetrics'
import { useDashboardWidgets, WIDGET_INFO, type WidgetId } from '../hooks/useDashboardWidgets'

// Convierte segundos a string legible "Xd Xh Xm"
const formatUptime = (seconds: number): string => {
  const d = Math.floor(seconds / 86400)
  const h = Math.floor((seconds % 86400) / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const parts = []
  if (d > 0) parts.push(`${d}d`)
  if (h > 0) parts.push(`${h}h`)
  parts.push(`${m}m`)
  return parts.join(' ')
}

// Colores temáticos para cada gráfico — paleta cálida
const CHART_COLORS = {
  cpu:  '#ff9f1c',   // Naranja
  ram:  '#ffb347',   // Ámbar
  disk: '#ffd23f',   // Dorado
  net:  '#ffcf5c',   // Amarillo cálido
}

const DiskIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
    <ellipse cx="12" cy="5" rx="9" ry="3"/>
    <path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"/>
    <path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/>
  </svg>
)

export default function DashboardPage() {
  const { metrics, history, loading, connected } = useMetrics()
  const { widgets, toggle, move, reset } = useDashboardWidgets()
  const [editing, setEditing] = useState(false)

  const skeleton = (n: number, chart = false) => (
    <div className={chart ? 'charts-grid' : 'metrics-grid'}>
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="card" style={chart ? { minHeight: 200 } : undefined}>
          <div className="skeleton skeleton-heading" />
          <div className="skeleton" style={chart ? { flex: 1, minHeight: 140 } : { height: 36, marginBottom: 12 }} />
          {!chart && <div className="skeleton skeleton-text" />}
        </div>
      ))}
    </div>
  )

  const render = (id: WidgetId): ReactNode => {
    if (id === 'servers') return <FleetWidget />
    if (loading || !metrics) {
      if (id === 'metrics') return skeleton(4)
      if (id === 'charts') return skeleton(4, true)
      return null
    }
    switch (id) {
      case 'info':
        return <ServerInfoStrip metrics={metrics} />

      case 'metrics':
        return (
          <div className="metrics-grid">
            <MetricCard
              title="CPU"
              value={`${metrics.cpu.usage}%`}
              percent={metrics.cpu.usage}
              subtitle={`${metrics.cpu.cores} cores${metrics.cpu.temp ? ` · ${metrics.cpu.temp}°C` : ''}`}
              colorClass="cpu"
              icon={
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                  <rect x="4" y="4" width="16" height="16" rx="2"/>
                  <rect x="9" y="9" width="6" height="6"/>
                  <line x1="9"  y1="1"  x2="9"  y2="4"/><line x1="15" y1="1"  x2="15" y2="4"/>
                  <line x1="9"  y1="20" x2="9"  y2="23"/><line x1="15" y1="20" x2="15" y2="23"/>
                  <line x1="20" y1="9"  x2="23" y2="9"/><line x1="20" y1="15" x2="23" y2="15"/>
                  <line x1="1"  y1="9"  x2="4"  y2="9"/><line x1="1"  y1="15" x2="4"  y2="15"/>
                </svg>
              }
            />
            <MetricCard
              title="RAM"
              value={`${metrics.ram.used.toFixed(1)} / ${metrics.ram.total} GB`}
              percent={metrics.ram.percent}
              subtitle={`${(metrics.ram.total - metrics.ram.used).toFixed(1)} GB libres`}
              colorClass="ram"
              icon={
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                  <rect x="2" y="7" width="20" height="10" rx="2"/>
                  <line x1="6"  y1="7"  x2="6"  y2="3"/><line x1="10" y1="7"  x2="10" y2="3"/>
                  <line x1="14" y1="7"  x2="14" y2="3"/><line x1="18" y1="7"  x2="18" y2="3"/>
                  <line x1="6"  y1="21" x2="6"  y2="17"/><line x1="10" y1="21" x2="10" y2="17"/>
                  <line x1="14" y1="21" x2="14" y2="17"/><line x1="18" y1="21" x2="18" y2="17"/>
                </svg>
              }
            />
            <MetricCard
              title="Disco"
              value={`${metrics.disk.used} / ${metrics.disk.total} GB`}
              percent={metrics.disk.percent}
              subtitle={`${metrics.disk.total - metrics.disk.used} GB libres`}
              colorClass="disk"
              icon={<DiskIcon />}
            />
            <MetricCard
              title="Red"
              value={`↓ ${fmtRate(metrics.network.rx)}`}
              // % de una conexión de 100 Mbit/s (12,5 MB/s)
              percent={Math.min(Math.round((Math.max(metrics.network.rx, metrics.network.tx) / 12.5) * 100), 100)}
              subtitle={`↑ ${fmtRate(metrics.network.tx)} enviados`}
              colorClass="cpu"
              icon={
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                  <polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>
                </svg>
              }
            />
          </div>
        )

      case 'charts':
        return (
          <>
            <div className="section-title">Historial — últimos 2 minutos</div>
            <div className="charts-grid">
              <MetricChart title="CPU" data={history} dataKey="cpu" color={CHART_COLORS.cpu} unit="%" maxValue={100}
                subtitle={`${metrics.cpu.cores} núcleos · ${metrics.cpu.model}`} />
              <MetricChart title="RAM" data={history} dataKey="ram" color={CHART_COLORS.ram} unit="%" maxValue={100}
                subtitle={`${metrics.ram.total} GB total`} />
              <MetricChart title="Disco" data={history} dataKey="disk" color={CHART_COLORS.disk} unit="%" maxValue={100}
                subtitle={`${metrics.disk.total} GB total`} />
              <MetricChart title="Red — Entrada" data={history} dataKey="rxKbps" color={CHART_COLORS.net} unit=" KB/s" maxValue="auto"
                subtitle={`Salida actual: ${fmtRate(metrics.network.tx)}`} />
            </div>
          </>
        )

      case 'disks':
        return (
          <>
            <div className="section-title">Discos del servidor</div>
            <div className="disks-grid">
              {(metrics.disks && metrics.disks.length > 0 ? metrics.disks : [{
                filesystem: metrics.disk ? 'root' : '—',
                mount: '/',
                total: metrics.disk.total,
                used: metrics.disk.used,
                percent: metrics.disk.percent,
              }]).map((d, i) => (
                <div key={`${d.mount}-${i}`} className="disk-card">
                  <div className="disk-card-head">
                    <span className="disk-card-mount"><DiskIcon />{d.mount}</span>
                    <span className="disk-card-fs">{d.filesystem}</span>
                  </div>
                  <div className="disk-card-used">
                    <span>{d.used} / {d.total} GB usados</span>
                    <span className="disk-card-percent">{d.percent}%</span>
                  </div>
                  <div className="progress-bar">
                    <div
                      className={`progress-fill disk ${d.percent >= 90 ? 'crit' : d.percent >= 70 ? 'warn' : ''}`}
                      style={{ width: `${Math.min(d.percent, 100)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </>
        )
    }
  }

  return (
    <DashboardLayout>
      <div className="dashboard-content">

        {/* ── Header ─────────────────────────────────── */}
        <div className="page-header">
          <div>
            <h1 className="page-title">Overview</h1>
            <p className="page-subtitle">Estado en tiempo real del servidor</p>
          </div>
          <div className="server-status">
            <span className={`status-dot ${connected ? 'status-dot--online' : 'status-dot--lost'}`} />
            <span className={`badge ${connected ? 'badge-online' : 'badge-offline'}`}>
              {connected ? 'En vivo' : 'Reconectando…'}
            </span>
            {metrics && (
              <span className="status-uptime">
                Uptime: {formatUptime(metrics.uptime)}
              </span>
            )}
          </div>
        </div>

        <div className="dash-tools">
          <button className="btn btn-ghost btn-sm" onClick={() => setEditing((e) => !e)} aria-expanded={editing}>
            {editing ? 'Listo' : '⚙ Personalizar'}
          </button>
        </div>

        {editing && (
          <div className="card dash-custom">
            <h3>Personalizar el Overview</h3>
            <p>Elige qué ver y en qué orden. Se guarda en tu cuenta, así que lo verás igual en el celular.</p>
            <ul className="dash-widgets">
              {widgets.map((w, i) => (
                <li key={w.id} className={w.on ? '' : 'off'}>
                  <label>
                    <input type="checkbox" checked={w.on} onChange={() => toggle(w.id)} />
                    <span>{WIDGET_INFO[w.id].label} <small>— {WIDGET_INFO[w.id].hint}</small></span>
                  </label>
                  <span className="dash-move">
                    <button onClick={() => move(w.id, -1)} disabled={i === 0} aria-label={`Subir ${WIDGET_INFO[w.id].label}`}>↑</button>
                    <button onClick={() => move(w.id, 1)} disabled={i === widgets.length - 1} aria-label={`Bajar ${WIDGET_INFO[w.id].label}`}>↓</button>
                  </span>
                </li>
              ))}
            </ul>
            <div style={{ marginTop: 10 }}>
              <button className="btn btn-ghost btn-sm" onClick={reset}>Volver a lo de siempre</button>
            </div>
          </div>
        )}

        {/* ── Banner de ayuda ─────────────────────────── */}
        <PageHelp id="dashboard">
            Este panel muestra el estado en tiempo real de tu servidor y todos tus servidores de juego y bots.
            Marca varios en <strong>Mis servidores</strong> para encenderlos, apagarlos o respaldarlos de una vez.
            Con <strong>⚙ Personalizar</strong> eliges qué ver, y con <strong>Ctrl+K</strong> buscas y haces cualquier cosa sin el mouse.
          </PageHelp>

        {widgets.filter((w) => w.on).map((w) => (
          <section key={w.id} className="dash-widget" data-widget={w.id}>{render(w.id)}</section>
        ))}

      </div>
    </DashboardLayout>
  )
}
