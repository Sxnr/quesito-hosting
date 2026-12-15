import { test } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import Fastify from 'fastify'

process.env.PANEL_SECRET_KEY = crypto.randomBytes(32).toString('hex')
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { default: routes, validSignature } = require('../src/routes/botWebhook') as typeof import('../src/routes/botWebhook')

const sign = (secret: string, body: string) => 'sha256=' + crypto.createHmac('sha256', secret).update(body).digest('hex')

async function app() {
  const f = Fastify()
  const metas: Record<number, any> = { 1: { id: 1, name: 'bot', source: 'git' } }
  const deploys: Array<{ id: number; startAfter: boolean }> = []
  f.decorate('requireServer', () => async () => {})
  f.decorate('bots', {
    getMeta: (id: number) => metas[id],
    setWebhook: (id: number, h: unknown) => { if (h) metas[id].webhook = h; else delete metas[id].webhook },
    gitHead: () => ({ branch: 'main', commit: 'abc1234' }),
    isRunning: () => true,
    runRedeploy: async (id: number, o: { startAfter: boolean }) => { deploys.push({ id, ...o }); return true },
  } as never)
  await f.register(routes)
  return { f, metas, deploys }
}

test('firma HMAC', () => {
  const body = Buffer.from('{"a":1}')
  assert.ok(validSignature('s', body, sign('s', '{"a":1}')))
  assert.ok(!validSignature('otro', body, sign('s', '{"a":1}')))
  assert.ok(!validSignature('s', body, undefined))
  assert.ok(!validSignature('s', body, 'sha256=corta'))
})

test('activar entrega el secreto una vez y lo guarda cifrado', async () => {
  const { f, metas } = await app()
  const r = await f.inject({ method: 'POST', url: '/api/bots/1/webhook', payload: {} })
  const { secret, path } = r.json()
  assert.equal(path, '/api/hooks/github/bots/1')
  assert.match(secret, /^[0-9a-f]{48}$/)
  assert.ok(!JSON.stringify(metas[1].webhook).includes(secret))
  const st = await f.inject({ method: 'GET', url: '/api/bots/1/webhook' })
  assert.equal(st.json().enabled, true)
  assert.ok(!st.body.includes(secret))
})

test('push firmado a la rama seguida → redeploy; otra rama o firma mala → nada', async () => {
  const { f, deploys } = await app()
  const { secret } = (await f.inject({ method: 'POST', url: '/api/bots/1/webhook', payload: {} })).json()
  const push = (ref: string, sig?: string, event = 'push') => {
    const body = JSON.stringify({ ref, after: 'deadbeefcafe', head_commit: { message: 'arreglo\nmás' } })
    return f.inject({ method: 'POST', url: '/api/hooks/github/bots/1', payload: body,
      headers: { 'content-type': 'application/json', 'x-github-event': event, 'x-hub-signature-256': sig ?? sign(secret, body) } })
  }
  assert.equal((await push('refs/heads/main', 'sha256=' + '0'.repeat(64))).statusCode, 401)
  assert.equal((await push('refs/heads/dev')).json().ignored.includes('dev'), true)
  assert.equal(deploys.length, 0)
  const ok = await push('refs/heads/main')
  assert.equal(ok.statusCode, 202)
  assert.deepEqual(deploys, [{ id: 1, startAfter: true }])
  assert.equal((await push('refs/heads/main', undefined, 'ping')).json().message, 'pong')
})

test('sin webhook activo → 404', async () => {
  const { f } = await app()
  const r = await f.inject({ method: 'POST', url: '/api/hooks/github/bots/1', payload: '{}', headers: { 'content-type': 'application/json' } })
  assert.equal(r.statusCode, 404)
})
