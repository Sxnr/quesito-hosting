// Sesiones: red, aparato, duración y aviso de red nueva
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { networkOf, deviceOf, parseDuration, SessionService } from '../src/services/sessions'

test('red de una IP', () => {
  assert.equal(networkOf('190.20.30.44'), '190.20.30.x')
  assert.equal(networkOf('::ffff:10.0.0.7'), '10.0.0.x')
  assert.equal(networkOf('2800:150:abcd:12::1'), '2800:150:abcd::/48')
  assert.equal(networkOf(null), null)
})

test('aparato desde el user-agent', () => {
  assert.equal(deviceOf('Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0'), 'Firefox en Windows')
  assert.equal(deviceOf('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36'), 'Chrome en Android')
  assert.equal(deviceOf('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1'), 'Safari en iPhone')
  assert.equal(deviceOf('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36 Edg/131.0'), 'Edge en Linux')
  assert.equal(deviceOf(''), 'Aparato desconocido')
})

test('duración del token', () => {
  assert.equal(parseDuration('8h'), 8 * 3600_000)
  assert.equal(parseDuration('30m'), 30 * 60_000)
  assert.equal(parseDuration('2d'), 2 * 86400_000)
  assert.equal(parseDuration('basura', 5), 5)
})

test('avisa solo si la red es nueva y no es la primera vez', async () => {
  const seen: { network: string | null }[] = []
  const db = {
    query: async (sql: string, p: unknown[]) => {
      if (sql.includes('count(*)')) return { rows: [{ n: seen.length, same: seen.filter((s) => s.network === p[1]).length }] }
      if (sql.startsWith('INSERT INTO sessions')) { seen.push({ network: p[4] as string }); return { rows: [] } }
      return { rows: [] }
    },
  }
  const s = new SessionService(db as never, '8h')
  const alerts: string[] = []
  s.onNewPlace = (_u, x) => alerts.push(x.ip ?? '')
  const u = { id: 1, username: 'a' }
  await s.create(u, '190.20.30.44', 'Firefox')   // primera vez: no avisa
  await s.create(u, '190.20.30.99', 'Firefox')   // misma red: no avisa
  await s.create(u, '200.1.2.3', 'Chrome')       // red nueva: avisa
  assert.deepEqual(alerts, ['200.1.2.3'])
  const sid = await s.create(u, '200.1.2.3', 'Chrome')
  assert.equal(await s.valid(sid, 1), true)      // recién creada: en caché
})
