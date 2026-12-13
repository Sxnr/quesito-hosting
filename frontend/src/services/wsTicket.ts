// =========================================================
// URLs de WebSocket / EventSource con un ticket de un solo uso
// ---------------------------------------------------------
// El navegador no puede mandar la cabecera Authorization en un
// WebSocket, así que se pide un ticket corto (30 s, un uso) y va
// en la URL en vez de la sesión. Si falla, la URL va sin ticket:
// el servidor la rechaza y la reconexión normal lo vuelve a intentar.
// =========================================================

import { api } from './api'

const WS_BASE = import.meta.env.VITE_WS_URL ?? 'ws://localhost:3001'

export async function getTicket(): Promise<string> {
  try {
    const r = await api.post<{ ticket: string }>('/api/ws-ticket')
    return r.data.ticket
  } catch {
    return ''
  }
}

// wsUrl('/api/metrics/live') → ws://…/api/metrics/live?ticket=…
export async function wsUrl(path: string, base: string = WS_BASE): Promise<string> {
  const ticket = await getTicket()
  return `${base}${path}${path.includes('?') ? '&' : '?'}ticket=${encodeURIComponent(ticket)}`
}
