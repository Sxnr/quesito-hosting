// =========================================================
// CONSOLA SQL e IMPORTAR/EXPORTAR .sql (solo admin)
// =========================================================

import type { FastifyInstance, FastifyReply } from 'fastify'
import { DbConsole, isDangerous } from '../services/dbConsole'
import type { DatabaseInstance } from '../services/databases'

function fail(reply: FastifyReply, e: unknown) {
  const x = e as Error & { statusCode?: number }
  return reply.status(x.statusCode || 500).send({ error: 'db_error', message: x.message })
}

export default async function dbConsoleRoutes(fastify: FastifyInstance) {
  const con = new DbConsole(fastify.db)
  const admin = { preHandler: [fastify.requireAdmin] }

  const instOf = (reply: FastifyReply, raw: string): DatabaseInstance | null => {
    const id = parseInt(raw)
    try { return fastify.databases.getInstance(id) } catch { reply.status(404).send({ error: 'not_found' }); return null }
  }

  fastify.get<{ Params: { id: string } }>('/api/databases/:id/schemas', admin, async (request, reply) => {
    const inst = instOf(reply, request.params.id); if (!inst) return
    try { return { databases: await con.databases(inst), default: inst.engine === 'postgresql' ? inst.creds.user : null } }
    catch (e) { return fail(reply, e) }
  })

  fastify.post<{ Params: { id: string }; Body: { name?: string } }>('/api/databases/:id/schemas', admin, async (request, reply) => {
    const inst = instOf(reply, request.params.id); if (!inst) return
    try { await con.createDatabase(inst, String(request.body?.name ?? '').trim()); return { success: true } }
    catch (e) { return fail(reply, e) }
  })

  fastify.get<{ Params: { id: string }; Querystring: { database?: string } }>('/api/databases/:id/tables', admin, async (request, reply) => {
    const inst = instOf(reply, request.params.id); if (!inst) return
    try { return { tables: await con.tables(inst, request.query.database || null) } }
    catch (e) { return fail(reply, e) }
  })

  // ── Ejecutar ────────────────────────────────────────────
  fastify.post<{ Params: { id: string }; Body: { sql?: string; database?: string | null; readOnly?: boolean; confirm?: boolean } }>(
    '/api/databases/:id/query', { ...admin, config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (request, reply) => {
      const inst = instOf(reply, request.params.id); if (!inst) return
      const sql = String(request.body?.sql ?? '')
      const database = request.body?.database || null
      const readOnly = !!request.body?.readOnly
      if (!readOnly && !request.body?.confirm && isDangerous(sql)) {
        return reply.status(428).send({ error: 'confirm', message: 'Esta consulta borra datos (DROP/TRUNCATE o DELETE/UPDATE sin WHERE). ¿Seguro?' })
      }
      const user = request.user as { id?: number; username?: string }
      try {
        const res = await con.execute(inst, database, sql, { readOnly })
        const rows = res.results.reduce((n, r) => n + (r.rowCount ?? 0), 0)
        await con.record(inst.id, user, database, sql, { ok: true, rows, durationMs: res.durationMs }).catch(() => {})
        return res
      } catch (e) {
        const msg = (e as Error).message
        await con.record(inst.id, user, database, sql, { ok: false, error: msg }).catch(() => {})
        return fail(reply, e)
      }
    })

  // ── Historial ───────────────────────────────────────────
  fastify.get<{ Params: { id: string }; Querystring: { q?: string; starred?: string } }>('/api/databases/:id/history', admin, async (request, reply) => {
    const inst = instOf(reply, request.params.id); if (!inst) return
    return { history: await con.history(inst.id, request.query.q, request.query.starred === '1') }
  })

  fastify.put<{ Params: { id: string; hid: string }; Body: { starred?: boolean } }>('/api/databases/:id/history/:hid', admin, async (request, reply) => {
    const inst = instOf(reply, request.params.id); if (!inst) return
    await con.star(inst.id, parseInt(request.params.hid), !!request.body?.starred)
    return { success: true }
  })

  fastify.delete<{ Params: { id: string }; Querystring: { hid?: string } }>('/api/databases/:id/history', admin, async (request, reply) => {
    const inst = instOf(reply, request.params.id); if (!inst) return
    await con.deleteHistory(inst.id, request.query.hid ? parseInt(request.query.hid) : undefined)
    return { success: true }
  })

  // ── Exportar .sql (descarga) ────────────────────────────
  fastify.get<{ Params: { id: string }; Querystring: { database?: string } }>('/api/databases/:id/export', admin, async (request, reply) => {
    const inst = instOf(reply, request.params.id); if (!inst) return
    let child
    try { child = con.exportStream(inst, request.query.database || null) } catch (e) { return fail(reply, e) }
    // Si el volcado falla antes de mandar nada, se responde con el error
    let errText = ''
    child.stderr.on('data', (d: Buffer) => { if (errText.length < 4000) errText += d.toString() })
    const first = await new Promise<Buffer | null>((resolve) => {
      child.stdout.once('data', (d: Buffer) => resolve(d))
      child.once('close', () => resolve(null))
    })
    if (!first) return reply.status(500).send({ error: 'export_error', message: errText.trim() || 'El volcado no produjo datos' })
    child.stdout.pause()
    child.stdout.unshift(first)
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')
    const name = `${(request.query.database || inst.creds.user).replace(/[^\w.-]/g, '_')}-${stamp}.sql`
    reply.header('content-type', 'application/sql; charset=utf-8')
    reply.header('content-disposition', `attachment; filename="${name}"`)
    request.raw.on('close', () => { if (child.exitCode === null) child.kill('SIGTERM') })
    return reply.send(child.stdout)
  })

  // ── Importar .sql / .sql.gz ─────────────────────────────
  fastify.post<{ Params: { id: string }; Querystring: { database?: string } }>('/api/databases/:id/import', admin, async (request, reply) => {
    const inst = instOf(reply, request.params.id); if (!inst) return
    const data = await request.file()
    if (!data) return reply.status(400).send({ error: 'missing_file', message: 'Falta el archivo' })
    try {
      const message = await con.importFile(inst, request.query.database || null, data.file, data.filename, () => data.file.truncated)
      return { success: true, message }
    } catch (e) {
      data.file.resume()
      return fail(reply, e)
    }
  })
}
