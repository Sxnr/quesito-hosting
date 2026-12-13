// =========================================================
// HOOK — useBotsConsole
// Conecta al WebSocket de consola de un bot y acumula líneas
// =========================================================

import { useState, useEffect, useRef } from 'react'
import { wsUrl } from '../services/wsTicket'

export interface ConsoleLine {
  id: number
  text: string
  ts: number
}

export type BotStatus = 'offline' | 'starting' | 'online' | 'stopping' | 'crashed' | 'installing'

export function useBotsConsole(botId: number | null) {
  const [lines, setLines]       = useState<ConsoleLine[]>([])
  const [status, setStatus]     = useState<BotStatus>('offline')
  const [connected, setConnected] = useState(false)
  const wsRef = useRef<WebSocket | null>(null)
  const idRef = useRef<number | null>(null)

  useEffect(() => {
    if (!botId) return
    let destroyed = false
    idRef.current = botId

    const connect = async () => {
      if (destroyed || idRef.current == null) return
      const id = idRef.current
      const base = import.meta.env.VITE_WS_URL || 'ws://localhost:3001'
      const url = await wsUrl(`/api/bots/${id}/console/ws`, base)
      if (destroyed || idRef.current !== id) return
      const ws = new WebSocket(url)
      wsRef.current = ws

      ws.onopen = () => { if (!destroyed) setConnected(true) }

      ws.onmessage = (event) => {
        if (destroyed) return
        try {
          const msg = JSON.parse(event.data)
          if (msg.type === 'history') {
            setLines(msg.lines.map((t: string, i: number) => ({ id: i, text: t, ts: Date.now() + i })))
          } else if (msg.type === 'console') {
            setLines(prev => [...prev, { id: Date.now() + prev.length, text: msg.line, ts: Date.now() }].slice(-2000))
          } else if (msg.type === 'status') {
            setStatus(msg.status)
          } else if (msg.type === 'error') {
            setLines(prev => [...prev, { id: Date.now() + prev.length, text: `[error] ${msg.message}`, ts: Date.now() }])
          }
        } catch {
          // mensaje no-JSON — se ignora para no romper otras líneas de la consola
        }
      }

      ws.onerror = () => { if (!destroyed) setConnected(false) }
      ws.onclose = () => {
        if (destroyed) return
        setConnected(false)
        setTimeout(() => { if (!destroyed && idRef.current === id) connect() }, 3000)
      }
    }

    connect()

    return () => {
      destroyed = true
      wsRef.current?.close()
    }
  }, [botId])

  const sendCommand = (command: string) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'command', command }))
    }
  }

  const clear = () => setLines([])

  return { lines, status, connected, sendCommand, clear }
}

export default useBotsConsole
