import { test } from 'node:test'
import assert from 'node:assert/strict'
import Fastify from 'fastify'
import adminerRoutes, { _adminerSessions } from '../src/routes/adminer'

async function app(role = 'admin', status = 'online') {
  const f = Fastify()
  const row = { id: 1, name: 'Prueba', engine: 'postgresql', port: 5433, db_user: 'u1', db_password: 'secreto' }
  f.decorate('requireAdmin', async (req: { user?: unknown }) => { req.user = { id: 7 } })
  f.decorate('databases', { getRow: async (id: number) => (id === 1 ? row : null), getInstance: () => ({ status }) } as never)
  f.decorate('db', { query: async () => ({ rows: [{ role }] }) } as never)
  await f.register(adminerRoutes)
  return f
}

const cookieOf = (setCookie: string | string[] | undefined) => String(setCookie).split(';')[0]

test('abre sesión con cookie HttpOnly limitada a /adminer', async () => {
  const f = await app()
  const r = await f.inject({ method: 'POST', url: '/api/databases/1/adminer', headers: { origin: 'https://panel' } })
  assert.equal(r.statusCode, 200)
  const sc = String(r.headers['set-cookie'])
  assert.match(sc, /Path=\/adminer/); assert.match(sc, /HttpOnly/); assert.match(sc, /Secure/); assert.match(sc, /SameSite=Strict/)
  assert.equal(r.json().url, '/adminer/')
})

test('la base tiene que estar encendida', async () => {
  const f = await app('admin', 'offline')
  const r = await f.inject({ method: 'POST', url: '/api/databases/1/adminer' })
  assert.equal(r.statusCode, 409)
})

test('auth: solo desde el bloque interno de Nginx', async () => {
  const f = await app()
  const open = await f.inject({ method: 'POST', url: '/api/databases/1/adminer' })
  const r = await f.inject({ method: 'GET', url: '/api/adminer/auth', headers: { cookie: cookieOf(open.headers['set-cookie']) } })
  assert.equal(r.statusCode, 404)
})

test('auth: cookie válida entrega los datos en cabecera interna', async () => {
  const f = await app()
  const open = await f.inject({ method: 'POST', url: '/api/databases/1/adminer' })
  const r = await f.inject({ method: 'GET', url: '/api/adminer/auth',
    headers: { cookie: 'otra=1; ' + cookieOf(open.headers['set-cookie']), 'x-quesito-auth-request': '1' } })
  assert.equal(r.statusCode, 204)
  const info = JSON.parse(Buffer.from(String(r.headers['x-quesito-db']), 'base64').toString())
  assert.deepEqual(info, { driver: 'pgsql', server: '127.0.0.1:5433', user: 'u1', pass: 'secreto', db: 'postgres', label: 'Prueba' })
})

test('auth: cookie falsa o usuario que dejó de ser admin → 401', async () => {
  const f = await app()
  const bad = await f.inject({ method: 'GET', url: '/api/adminer/auth', headers: { cookie: 'qh_adminer=x', 'x-quesito-auth-request': '1' } })
  assert.equal(bad.statusCode, 401)
  const g = await app('friend')
  const open = await g.inject({ method: 'POST', url: '/api/databases/1/adminer' })
  const r = await g.inject({ method: 'GET', url: '/api/adminer/auth',
    headers: { cookie: cookieOf(open.headers['set-cookie']), 'x-quesito-auth-request': '1' } })
  assert.equal(r.statusCode, 401)
})

test('logout borra las sesiones del usuario', async () => {
  const f = await app()
  await f.inject({ method: 'POST', url: '/api/databases/1/adminer' })
  assert.ok([..._adminerSessions.values()].some(s => s.userId === 7))
  await f.inject({ method: 'POST', url: '/api/adminer/logout' })
  assert.ok(![..._adminerSessions.values()].some(s => s.userId === 7))
})
