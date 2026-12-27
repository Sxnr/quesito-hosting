import { test } from 'node:test'
import assert from 'node:assert/strict'
import { TpsMonitor, tpsLevel, KEEP_MS } from '../src/minecraft/tpsMonitor'

const fakeSrc = { runningIds: () => [], getInstance: async () => null, getInstance_mem: () => { throw new Error('no') } }

test('avisa tras 3 minutos seguidos bajo 18 TPS y avisa cuando se resuelve', () => {
  const m = new TpsMonitor(fakeSrc as never)
  const sent: string[] = []
  m.alert = (_k, level) => { sent.push(level) }
  const at = Date.now()
  const pt = (tps: number, i: number) => ({ at: at + i * 60_000, tps, mspt: 60, msptMax: 90, players: 10 })
  m.record(1, pt(15, 0)); m.record(1, pt(14, 1))
  assert.deepEqual(sent, [])
  m.record(1, pt(16, 2))
  assert.deepEqual(sent, ['alert'])
  m.record(1, pt(12, 3)) // no repite
  assert.deepEqual(sent, ['alert'])
  m.record(1, pt(20, 4))
  assert.deepEqual(sent, ['alert', 'resolved'])
})

test('un minuto bueno corta la racha', () => {
  const m = new TpsMonitor(fakeSrc as never)
  const sent: string[] = []
  m.alert = (_k, level) => { sent.push(level) }
  const at = Date.now()
  for (const [i, t] of [15, 15, 20, 15, 15].entries()) m.record(2, { at: at + i, tps: t, mspt: 50, msptMax: 50, players: 0 })
  assert.deepEqual(sent, [])
})

test('historial de 24 h, resumen y nivel', () => {
  const m = new TpsMonitor(fakeSrc as never)
  const now = Date.now()
  m.record(3, { at: now - KEEP_MS - 60_000, tps: 5, mspt: 200, msptMax: 300, players: 1 })
  m.record(3, { at: now - 60_000, tps: 20, mspt: 20, msptMax: 30, players: 4 })
  m.record(3, { at: now, tps: 17, mspt: 58, msptMax: 90, players: 9 })
  assert.equal(m.historyOf(3).length, 2) // la de hace más de 24 h se borra
  const s = m.summary(3)!
  assert.equal(s.avgTps, 18.5); assert.equal(s.minTps, 17); assert.equal(s.lagMinutes, 1); assert.equal(s.peakPlayers, 9)
  assert.equal(m.latest(3)?.tps, 17)
  assert.equal(tpsLevel({ tps: 20, mspt: 20 }), 'good')
  assert.equal(tpsLevel({ tps: 18.5, mspt: 52 }), 'warn')
  assert.equal(tpsLevel({ tps: 12, mspt: 80 }), 'bad')
  assert.equal(tpsLevel(null), 'unknown')
})

test('lee el informe "tps" de Folia (la región más lenta manda)', async () => {
  const { parseFoliaTps, isFoliaTpsLine } = await import('../src/minecraft/tpsMonitor')
  const lines = ['Server Health Report', ' - Online Players: 37', ' - Total regions: 5', ' - Utilisation: 41.2% / 100.0%',
    ' - Lowest Region TPS: 16.40', ' - Median Region TPS: 19.90', ' - Highest Region TPS: 20.00', 'Highest 3 utilisation regions',
    " - Region around block [w:'world',120,64,-40]:", '    61.0% util at 58.20 MSPT at 16.40 TPS', '    Chunks: 400 Players: 20 Entities: 900',
    " - Region around block [w:'world',-900,70,300]:", '    12.0% util at 9.10 MSPT at 20.00 TPS']
  assert.ok(lines.every(isFoliaTpsLine))
  const r = parseFoliaTps(lines)
  assert.equal(r.tps, 16.4); assert.equal(r.mspt, 58.2); assert.equal(r.players, 37)
})

test('respaldo sin Spark: lee el "tps" de Paper/Spigot', async () => {
  const { parsePlainTps, isPlainTpsLine } = await import('../src/minecraft/tpsMonitor')
  assert.equal(parsePlainTps(['TPS from last 1m, 5m, 15m: *20.0, *20.0, 19.9']), 20)
  assert.equal(parsePlainTps(['§6TPS from last 1m, 5m, 15m: §a17.42, §a18.1, §a19.9']), 17.42)
  assert.equal(parsePlainTps(['otra cosa']), null)
  assert.ok(isPlainTpsLine('TPS from last 1m, 5m, 15m: 20.0, 20.0, 20.0'))
})
