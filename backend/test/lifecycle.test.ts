import { test } from 'node:test'
import assert from 'node:assert/strict'

process.env.RESUME_GAP_MS = '0'
// eslint-disable-next-line @typescript-eslint/no-require-imports
const lc = require('../src/services/lifecycle') as typeof import('../src/services/lifecycle')

// Base de datos falsa: guarda las filas de resume_on_boot en memoria
function fakeDb() {
  let rows: Array<{ game: string; server_id: number }> = []
  return {
    rows: () => rows,
    query: async (sql: string, params: unknown[] = []) => {
      if (sql.startsWith('DELETE FROM resume_on_boot RETURNING')) { const r = rows; rows = []; return { rows: r } }
      if (sql.startsWith('DELETE')) { rows = []; return { rows: [] } }
      if (sql.startsWith('INSERT')) { rows.push({ game: params[0] as string, server_id: params[1] as number }); return { rows: [] } }
      throw new Error(sql)
    },
  }
}

function svc(game: string, running: number[], started: string[]) {
  return {
    game,
    running: () => running,
    shutdown: async () => {},
    start: async (id: number) => { started.push(`${game}#${id}`) },
  }
}

test('anota lo encendido y lo reenciende (bases de datos primero)', async () => {
  const db = fakeDb()
  const started: string[] = []
  const services = [svc('minecraft', [2, 1], started), svc('teamspeak', [], started), svc('database', [5], started)]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const n = await lc.saveRunning(db as any, services)
  assert.equal(n, 3)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await lc.resumeRunning(db as any, services, () => {})
  assert.deepEqual(started, ['database#5', 'minecraft#1', 'minecraft#2'])
  assert.equal(db.rows().length, 0, 'la lista se vacía para no reencender dos veces')
})

test('un servidor que falla al prender no frena a los demás', async () => {
  const db = fakeDb()
  const started: string[] = []
  const bad = { ...svc('terraria', [1], started), start: async () => { throw new Error('no instalado') } }
  const services = [bad, svc('minecraft', [3], started)]
  const msgs: string[] = []
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await lc.saveRunning(db as any, services)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await lc.resumeRunning(db as any, services, (m) => msgs.push(m))
  assert.deepEqual(started, ['minecraft#3'])
  assert.ok(msgs.some((m) => m.includes('terraria #1')))
})

test('apaga juegos antes que bases de datos', async () => {
  const order: string[] = []
  const mk = (game: string, ms: number) => ({ game, running: () => [], start: async () => {},
    shutdown: async () => { await new Promise((r) => setTimeout(r, ms)); order.push(game) } })
  await lc.shutdownAll([mk('minecraft', 30), mk('terraria', 10)], [mk('database', 0)], () => {})
  assert.deepEqual(order, ['terraria', 'minecraft', 'database'])
})
