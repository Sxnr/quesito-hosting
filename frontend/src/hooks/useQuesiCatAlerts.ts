// =========================================================
// HOOK — useQuesiCatAlerts
// Conecta el Quesi-Cat con los problemas reales del servidor por
// WebSocket (/api/events/live): bots caídos, servidores que se
// dejaron apagados tras caerse varias veces y CPU/RAM/disco alto.
// El backend avisa al instante cuando algo cambia (sin sondeo).
// Los avisos de un momento (un servidor se cayó y se reinicia
// solo) salen como notificación.
// =========================================================

import { useEffect } from 'react'
import { wsUrl } from '../services/wsTicket'
import { toast } from '../components/Toast'
import { useQuesiCatStore, type QuesiCatAlert } from '../stores/quesiCatStore'

interface Problem {
  key: string
  kind: QuesiCatAlert['kind']
  id: number | null
  name: string
  status: string
  detail: string
}

interface FeedEvent {
  kind: QuesiCatAlert['kind']
  name: string
  level: 'alert' | 'resolved' | 'info'
  message: string
}

const KIND_LABEL: Record<QuesiCatAlert['kind'], string> = {
  bot: 'Bot', minecraft: 'Minecraft', terraria: 'Terraria', teamspeak: 'TeamSpeak', system: 'Servidor',
}

export function useQuesiCatAlerts() {
  const reportError = useQuesiCatStore((s) => s.reportError)

  useEffect(() => {
    let ws: WebSocket | null = null
    let closed = false
    let retry = 0
    let timer: ReturnType<typeof setTimeout> | null = null

    const connect = async () => {
      const url = await wsUrl('/api/events/live')
      if (closed) return
      ws = new WebSocket(url)
      ws.onopen = () => { retry = 0 }
      ws.onmessage = (ev) => {
        let msg: { type?: string; problems?: Problem[]; event?: FeedEvent; error?: string }
        try { msg = JSON.parse(ev.data) } catch { return }
        if (msg.type === 'problems' && Array.isArray(msg.problems)) {
          const alerts: QuesiCatAlert[] = msg.problems.map((p) => ({
            kind: p.kind, id: p.id, name: p.name, status: p.status, detail: p.detail,
          }))
          reportError(alerts.length > 0, alerts)
        } else if (msg.type === 'event' && msg.event) {
          const e = msg.event
          const text = `${KIND_LABEL[e.kind]} · ${e.name}: ${e.message}`
          if (e.level === 'alert') toast.error(text)
          else toast.success(text)
        }
      }
      ws.onclose = () => {
        if (closed) return
        // Reintento con espera creciente (1 s, 2 s, 4 s… hasta 30 s)
        const wait = Math.min(30_000, 1000 * 2 ** retry++)
        timer = setTimeout(() => { void connect() }, wait)
      }
    }

    void connect()
    return () => {
      closed = true
      if (timer) clearTimeout(timer)
      ws?.close()
    }
  }, [reportError])
}

export default useQuesiCatAlerts
