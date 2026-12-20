// =========================================================
// MÁS JUEGOS — Sección "Próximamente"
// GET  /api/games/upcoming            → catálogo + votos
// POST /api/games/upcoming/:game/vote → marca o quita "Me interesa"
// Cualquier usuario con sesión puede votar; solo el admin ve quiénes.
// =========================================================

import type { FastifyInstance } from 'fastify'
import { UPCOMING_GAMES, UPCOMING_IDS } from '../games/upcoming'

interface SessionUser { id: number; username: string; role: string }

export default async function gamesRoutes(fastify: FastifyInstance) {
  fastify.get('/api/games/upcoming', { preHandler: [fastify.authenticate] }, async (request) => {
    const user = request.user as SessionUser
    const { rows } = await fastify.db.query(
      `SELECT w.game, w.user_id, u.username
         FROM game_wishes w JOIN users u ON u.id = w.user_id
        ORDER BY w.created_at`,
    )
    const isAdmin = user.role === 'admin'
    const games = UPCOMING_GAMES.map((g) => {
      const votes = rows.filter((r) => r.game === g.id)
      return {
        ...g,
        votes: votes.length,
        mine: votes.some((r) => r.user_id === user.id),
        // Los nombres solo los ve el admin
        voters: isAdmin ? votes.map((r) => r.username as string) : undefined,
      }
    })
    return { games }
  })

  fastify.post<{ Params: { game: string } }>('/api/games/upcoming/:game/vote', {
    preHandler: [fastify.authenticate],
    config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    const user = request.user as SessionUser
    const game = request.params.game
    if (!UPCOMING_IDS.has(game)) return reply.status(404).send({ error: 'not_found', message: 'Ese juego no está en la lista' })
    const del = await fastify.db.query('DELETE FROM game_wishes WHERE user_id = $1 AND game = $2', [user.id, game])
    if (!del.rowCount) {
      await fastify.db.query(
        'INSERT INTO game_wishes (user_id, game) VALUES ($1, $2) ON CONFLICT DO NOTHING', [user.id, game])
    }
    const { rows } = await fastify.db.query('SELECT COUNT(*)::int AS n FROM game_wishes WHERE game = $1', [game])
    return { game, mine: !del.rowCount, votes: rows[0].n as number }
  })
}
