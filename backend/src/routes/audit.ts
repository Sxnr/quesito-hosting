// =========================================================
// AUDITORÍA — GET /api/audit (solo admin)
//   ?limit=50&before=<id>&user=<id>&kind=minecraft&target=<id>&failed=1&q=texto
// =========================================================

import type { FastifyInstance } from 'fastify'

export default async function auditRoutes(fastify: FastifyInstance) {
  fastify.get<{
    Querystring: { limit?: string; before?: string; user?: string; kind?: string; target?: string; failed?: string; q?: string }
  }>('/api/audit', { preHandler: [fastify.requireAdmin] }, async (request) => {
    const q = request.query
    const where: string[] = []
    const args: unknown[] = []
    const param = (v: unknown) => { args.push(v); return `$${args.length}` }
    if (q.before && /^\d+$/.test(q.before)) where.push(`id < ${param(q.before)}`)
    if (q.user && /^\d+$/.test(q.user)) where.push(`user_id = ${param(Number(q.user))}`)
    if (q.kind && /^[a-z]{2,20}$/.test(q.kind)) where.push(`target_kind = ${param(q.kind)}`)
    if (q.target && /^\d+$/.test(q.target)) where.push(`target_id = ${param(Number(q.target))}`)
    if (q.failed === '1') where.push('status >= 400')
    if (q.q && q.q.trim()) {
      const p = param(`%${q.q.trim().slice(0, 100)}%`)
      where.push(`(title ILIKE ${p} OR detail ILIKE ${p} OR target_name ILIKE ${p} OR username ILIKE ${p} OR ip ILIKE ${p})`)
    }
    const limit = Math.min(Math.max(parseInt(q.limit ?? '50') || 50, 1), 200)
    const { rows } = await fastify.db.query(
      `SELECT id, at, user_id, username, ip, method, route, target_kind, target_id, target_name, title, detail, status
         FROM audit_log ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
        ORDER BY id DESC LIMIT ${limit + 1}`,
      args,
    )
    return { entries: rows.slice(0, limit), more: rows.length > limit }
  })
}
