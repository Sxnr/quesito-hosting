// =========================================================
// EVENTOS EN VIVO — WS /api/events/live
// ---------------------------------------------------------
// Al conectar manda los problemas actuales y después:
//   { type: 'problems', problems: [...] }  cada vez que cambian
//   { type: 'event', event: {...} }        avisos de un momento
// Cada usuario solo recibe lo de los servidores que puede ver (los
// avisos del sistema —CPU, RAM, disco— solo a administradores).
// =========================================================

import type { FastifyInstance } from 'fastify'
import { canSee, type FeedEvent, type FeedKind, type Problem, type Visible } from '../services/liveFeed'
import type { Game } from '../services/permissions'

const GAME_OF: Record<Exclude<FeedKind, 'system'>, Game> = {
  bot: 'bot', minecraft: 'minecraft', terraria: 'terraria', teamspeak: 'teamspeak',
}

export default async function eventsRoutes(fastify: FastifyInstance) {
  // Snapshot por REST (para quien no puede abrir WebSocket)
  fastify.get('/api/events/problems', { preHandler: [fastify.authenticate] }, async (request) => {
    const vis = await visibleFor(request.user as { id: number; role?: string })
    return { problems: fastify.monitor.feed.list().filter((p) => canSee(vis, p)) }
  })

  async function visibleFor(user: { id: number; role?: string }): Promise<Visible> {
    if (user.role === 'admin') return 'all'
    const out = new Map<FeedKind, Set<number>>()
    for (const [kind, game] of Object.entries(GAME_OF) as [FeedKind, Game][]) {
      const v = await fastify.perms.visible(user, game)
      out.set(kind, v === 'all' ? new Set() : new Set(v.keys()))
    }
    return out
  }

  fastify.get('/api/events/live', { websocket: true }, (ws, request) => {
    const ticket = (request.query as { ticket?: string }).ticket
    let cleanup = () => {}
    ws.on('close', () => cleanup())

    void fastify.userFromToken(ticket).then(async (user) => {
      if (!user) { ws.send(JSON.stringify({ error: 'unauthorized' })); ws.close(); return }
      if (ws.readyState !== 1) return
      let vis = await visibleFor(user)
      const feed = fastify.monitor.feed
      const send = (data: unknown) => { if (ws.readyState === 1) ws.send(JSON.stringify(data)) }
      const sendProblems = (list: Problem[]) => send({ type: 'problems', problems: list.filter((p) => canSee(vis, p)) })
      const onEvent = (e: FeedEvent) => { if (canSee(vis, e)) send({ type: 'event', event: e }) }

      sendProblems(feed.list())
      feed.on('problems', sendProblems)
      feed.on('event', onEvent)
      // Los permisos pueden cambiar mientras la pestaña sigue abierta
      const permTimer = setInterval(() => {
        void visibleFor(user).then((v) => { vis = v }).catch(() => {})
      }, 60_000)
      // Latido para que proxies y Cloudflare no corten la conexión
      const ping = setInterval(() => send({ type: 'ping' }), 30_000)
      cleanup = () => {
        feed.off('problems', sendProblems)
        feed.off('event', onEvent)
        clearInterval(permTimer)
        clearInterval(ping)
      }
    })
  })
}
