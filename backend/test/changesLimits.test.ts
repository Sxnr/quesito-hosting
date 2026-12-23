// Bitácora con deshacer y límites por servidor
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { diff, ChangeLog } from '../src/services/changes'
import { parseCores, wrapCommand, LimitsService, _resetLimitsCache } from '../src/services/limits'

test('diff muestra qué cambió y oculta secretos', () => {
  const d = diff({ a: 1, n: { x: true }, discordWebhook: 'https://x/1' }, { a: 2, n: { x: true }, discordWebhook: 'https://x/2' })
  assert.deepEqual(d, [{ key: 'a', from: 1, to: 2 }, { key: 'discordWebhook', from: '(oculto)', to: '(oculto)' }])
})

/** BD falsa que entiende solo lo que usa la bitácora */
function fakeDb() {
  const rows: Record<string, unknown>[] = []
  return {
    rows,
    query: async (sql: string, p: unknown[] = []) => {
      if (sql.startsWith('INSERT INTO change_log')) {
        const undoOf = p[7] ?? null
        rows.push({ id: rows.length + 1, user_id: p[0], username: p[1], area: p[2], target: p[3], label: p[4], before: JSON.parse(p[5] as string), after: JSON.parse(p[6] as string), undo_of: undoOf, undone_at: null })
        return { rows: [] }
      }
      if (sql.startsWith('SELECT * FROM change_log')) return { rows: rows.filter((r) => r.id === p[0]) }
      if (sql.startsWith('UPDATE change_log')) { const r = rows.find((x) => x.id === p[0])!; r.undone_at = 'ahora'; r.undone_by = p[1]; return { rows: [] } }
      return { rows: [] }
    },
  }
}

test('anota el cambio y lo deshace', async () => {
  const db = fakeDb()
  const log = new ChangeLog(db as never)
  let store = { cpuPct: 90, tempC: 85 }
  log.register('monitor', { label: 'Monitoreo', read: async () => ({ ...store }), write: async (_t, v) => { store = v as typeof store } })
  const user = { id: 1, username: 'admin' }
  await log.track(user, 'monitor', '', async () => { store = { ...store, cpuPct: 70 } })
  await log.track(user, 'monitor', '', async () => { /* sin cambios: no se anota */ })
  assert.equal(db.rows.length, 1)
  await log.undo(1, user)
  assert.equal(store.cpuPct, 90)
  assert.equal(db.rows.length, 2)
  assert.equal(db.rows[1].label, 'Deshacer: Monitoreo')
  await assert.rejects(log.undo(1, user), /ya se deshizo/)
})

test('no deshace si después hubo otro cambio', async () => {
  const db = fakeDb()
  const log = new ChangeLog(db as never)
  let v = { a: 1 }
  log.register('x', { label: 'X', read: async () => ({ ...v }), write: async (_t, n) => { v = n as typeof v } })
  await log.track(null, 'x', '', async () => { v = { a: 2 } })
  await log.track(null, 'x', '', async () => { v = { a: 3 } })
  await assert.rejects(log.undo(1, { id: 1 }), /otra vez después/)
  await log.undo(2, { id: 1 })
  assert.equal(v.a, 2)
  await log.undo(1, { id: 1 })
  assert.equal(v.a, 1)
})

test('núcleos válidos según el equipo', () => {
  assert.deepEqual(parseCores('0-3', 8), [0, 1, 2, 3])
  assert.deepEqual(parseCores('2, 5,6-7', 8), [2, 5, 6, 7])
  assert.equal(parseCores('0-8', 8), null)
  assert.equal(parseCores('3-1', 8), null)
  assert.equal(parseCores('a', 8), null)
  assert.equal(parseCores('0;rm', 8), null)
})

test('límites: prioridad baja envuelve el comando y la RAM avisa a la tercera', async () => {
  _resetLimitsCache()
  const calls: string[] = []
  let rss = 900
  const svc = new LimitsService({ query: async () => ({ rows: [] }) } as never, {
    pidOf: () => 1234, usage: async () => ({ rssMb: rss }),
    restart: async (k, id) => { calls.push(`restart ${k}:${id}`) },
    name: async () => 'Mundo', alert: (k) => { calls.push(`alert ${k}`) }, log: () => {},
  })
  assert.deepEqual(wrapCommand('terraria', 1, '/srv/t', ['-x']), ['/srv/t', ['-x']])
  await svc.set('terraria', 1, { lowPriority: true, maxRamMb: 800, ramAction: 'restart' })
  assert.deepEqual(wrapCommand('terraria', 1, '/srv/t', ['-x']), ['nice', ['-n', '10', '/srv/t', '-x']])
  await svc.check(); await svc.check()
  assert.deepEqual(calls, [])
  await svc.check()
  assert.deepEqual(calls, ['alert ram_limit', 'restart terraria:1'])
  rss = 500; calls.length = 0
  await svc.check(); await svc.check(); await svc.check()
  assert.deepEqual(calls, [])
  await assert.rejects(svc.set('terraria', 1, { cores: '0-999' }), /Núcleos no válidos/)
  await svc.set('terraria', 1, { lowPriority: false, maxRamMb: null })
  assert.deepEqual(wrapCommand('terraria', 1, '/srv/t', []), ['/srv/t', []])
})
