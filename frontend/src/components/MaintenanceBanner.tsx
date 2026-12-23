// Cartel de "panel en mantenimiento", visible para todos
import { useEffect } from 'react'
import { useMaintenanceStore } from '../stores/maintenanceStore'

export default function MaintenanceBanner() {
  const info = useMaintenanceStore((s) => s.info)
  const refresh = useMaintenanceStore((s) => s.refresh)
  useEffect(() => {
    if (Date.now() - useMaintenanceStore.getState().loadedAt > 30_000) void refresh()
    const t = setInterval(() => { void refresh() }, 60_000)
    return () => clearInterval(t)
  }, [refresh])
  if (!info?.on) return null
  const until = info.until ? new Date(info.until).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' }) : null
  return (
    <div className="maint-banner" role="status">
      <span aria-hidden="true">🛠️</span>
      <span>
        <b>Panel en mantenimiento{until ? ` hasta las ${until}` : ''}.</b>{' '}
        {info.message || 'Puede que algunos servidores estén apagados un rato.'}
      </span>
    </div>
  )
}
