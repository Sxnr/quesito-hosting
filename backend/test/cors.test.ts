import { test } from 'node:test'
import assert from 'node:assert/strict'
import Fastify from 'fastify'
import cors from '@fastify/cors'
import { corsOptions } from '../src/utils/corsOptions'

// El panel borra con DELETE y guarda con PUT/PATCH desde otro origen:
// el preflight tiene que permitirlos (antes daba "Error al eliminar").
test('CORS: el preflight permite DELETE, PUT y PATCH', async () => {
  const app = Fastify()
  await app.register(cors, corsOptions({ NODE_ENV: 'production' }))
  app.delete('/x', async () => ({ ok: true }))
  for (const method of ['DELETE', 'PUT', 'PATCH']) {
    const res = await app.inject({
      method: 'OPTIONS', url: '/x',
      headers: { origin: 'https://dashboard.quesitohosting.shop', 'access-control-request-method': method },
    })
    assert.equal(res.headers['access-control-allow-origin'], 'https://dashboard.quesitohosting.shop')
    assert.match(String(res.headers['access-control-allow-methods']), new RegExp(`\\b${method}\\b`))
  }
  const evil = await app.inject({
    method: 'OPTIONS', url: '/x',
    headers: { origin: 'https://malo.example', 'access-control-request-method': 'DELETE' },
  })
  assert.equal(evil.headers['access-control-allow-origin'], undefined)
  await app.close()
})
