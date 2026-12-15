// =========================================================
// LIVE FEED — Problemas y avisos en tiempo real para el panel
// ---------------------------------------------------------
// - problems: lo que está mal AHORA (bot caído, servidor que se dejó
//   apagado tras caerse varias veces, CPU/RAM/disco/temperatura alta).
//   Se manda completo cada vez que cambia.
// - events: avisos de un momento (un servidor se cayó y se reinicia).
// El WebSocket /api/events/live filtra ambos según los permisos de
// cada usuario. Lo usa el Quesi-Cat en vez de preguntar cada 5 s.
// =========================================================

import { EventEmitter } from 'events'

export type FeedKind = 'bot' | 'minecraft' | 'terraria' | 'teamspeak' | 'system'

export interface Problem {
  key: string            // "bot:3", "minecraft:5", "system:cpu"
  kind: FeedKind
  id: number | null      // null para avisos del sistema
  name: string
  status: string
  detail: string
  since: string
}

export interface FeedEvent {
  kind: FeedKind
  id: number | null
  name: string
  level: 'alert' | 'resolved' | 'info'
  message: string
  at: string
}

export class LiveFeed extends EventEmitter {
  private problems = new Map<string, Problem>()

  constructor() {
    super()
    this.setMaxListeners(200)   // una por pestaña abierta del panel
  }

  list(): Problem[] {
    return [...this.problems.values()]
  }

  set(p: Omit<Problem, 'key' | 'since'> & { key?: string }): void {
    const key = p.key ?? `${p.kind}:${p.id}`
    const prev = this.problems.get(key)
    if (prev && prev.status === p.status && prev.detail === p.detail && prev.name === p.name) return
    this.problems.set(key, { ...p, key, since: prev?.since ?? new Date().toISOString() })
    this.emit('problems', this.list())
  }

  clear(key: string): void {
    if (this.problems.delete(key)) this.emit('problems', this.list())
  }

  has(key: string): boolean {
    return this.problems.has(key)
  }

  // Borra los problemas de un tipo que ya no están en `keep`
  sync(kind: FeedKind, keep: Set<string>): void {
    let changed = false
    for (const k of [...this.problems.keys()]) {
      if (k.startsWith(kind + ':') && !keep.has(k)) { this.problems.delete(k); changed = true }
    }
    if (changed) this.emit('problems', this.list())
  }

  event(e: Omit<FeedEvent, 'at'>): void {
    this.emit('event', { ...e, at: new Date().toISOString() })
  }
}

// ¿Puede este usuario ver un problema / evento? (games: ids visibles por juego)
export type Visible = 'all' | Map<FeedKind, Set<number>>
export function canSee(vis: Visible, item: { kind: FeedKind; id: number | null }): boolean {
  if (vis === 'all') return true
  if (item.kind === 'system' || item.id === null) return false
  return vis.get(item.kind)?.has(item.id) ?? false
}
