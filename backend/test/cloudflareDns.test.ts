// ensureDns / deleteDns contra una API de Cloudflare simulada en memoria
// (no sale nada a internet).
import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import axios, { type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios'

process.env.CLOUDFLARE_API_TOKEN = 'token-de-prueba'
process.env.CLOUDFLARE_ZONE_ID = 'zona1'
process.env.MC_DOMAIN = 'ejemplo.cl'
process.env.PUBLIC_IP = '190.100.20.3'
process.env.EDGE_IP = ''
process.env.MC_NETWORK_MODE = 'public_ip'

interface Rec { id: string; type: string; name: string; content?: string; proxied?: boolean; data?: Record<string, unknown>; ttl?: number }

const records = new Map<string, Rec>()
const calls: string[] = []
let nextId = 1

// Responde como la API v4: GET lista filtrando por type+name, POST crea,
// PUT reemplaza, DELETE borra. Siempre exige el token y la zona.
const fakeCloudflare: AxiosAdapter = async (config: InternalAxiosRequestConfig) => {
  const method = (config.method ?? 'get').toUpperCase()
  const url = config.url ?? ''
  calls.push(`${method} ${url}`)
  const ok = (data: unknown, status = 200) => ({ data, status, statusText: 'OK', headers: {}, config })
  assert.equal(config.headers.Authorization, 'Bearer token-de-prueba')
  assert.match(url, /^\/?zones\/zona1\/dns_records/)

  const idMatch = url.match(/dns_records\/([^/?]+)$/)
  if (method === 'GET') {
    const { type, name } = (config.params ?? {}) as { type?: string; name?: string }
    const result = [...records.values()].filter((r) => (!type || r.type === type) && (!name || r.name === name))
    return ok({ success: true, result, result_info: { total_pages: 1 } })
  }
  const body = typeof config.data === 'string' ? JSON.parse(config.data) : config.data
  if (method === 'POST') {
    const rec = { ...body, id: `r${nextId++}` }
    records.set(rec.id, rec)
    return ok({ success: true, result: rec })
  }
  if (method === 'PUT' && idMatch) {
    assert.ok(records.has(idMatch[1]), 'PUT a un registro que no existe')
    records.set(idMatch[1], { ...body, id: idMatch[1] })
    return ok({ success: true, result: records.get(idMatch[1]) })
  }
  if (method === 'DELETE' && idMatch) {
    records.delete(idMatch[1])
    return ok({ success: true, result: { id: idMatch[1] } })
  }
  throw new Error(`Llamada inesperada: ${method} ${url}`)
}

let cf: typeof import('../src/services/cloudflare')['cloudflareService']

before(async () => {
  cf = (await import('../src/services/cloudflare')).cloudflareService
  ;(cf as unknown as { client: unknown }).client = axios.create({
    baseURL: 'https://api.cloudflare.com/client/v4',
    headers: { Authorization: 'Bearer token-de-prueba' },
    adapter: fakeCloudflare,
  })
})

const find = (type: string, name: string) => [...records.values()].filter((r) => r.type === type && r.name === name)

test('ensureDns crea un registro A sin proxy y el SRV con el puerto', async () => {
  const res = await cf.ensureDns('survival', 25566)
  assert.deepEqual(res, {
    fqdn: 'survival.ejemplo.cl',
    srv: '_minecraft._tcp.survival.ejemplo.cl',
    connection: 'survival.ejemplo.cl',
    viaTunnel: false,
  })
  const [a] = find('A', 'survival.ejemplo.cl')
  assert.equal(a.content, '190.100.20.3')
  assert.equal(a.proxied, false, 'con la nube naranja Minecraft no conecta')
  const [srv] = find('SRV', '_minecraft._tcp.survival.ejemplo.cl')
  assert.equal(srv.data?.port, 25566)
  assert.equal(srv.data?.target, 'survival.ejemplo.cl')
  assert.equal('proxied' in srv, false, 'un SRV no lleva proxied')
  assert.equal(records.size, 2)
})

test('ensureDns es idempotente: actualiza en vez de duplicar', async () => {
  await cf.ensureDns('survival', 25570)
  assert.equal(find('A', 'survival.ejemplo.cl').length, 1)
  const srvs = find('SRV', '_minecraft._tcp.survival.ejemplo.cl')
  assert.equal(srvs.length, 1)
  assert.equal(srvs[0].data?.port, 25570)
  assert.ok(calls.some((c) => c.startsWith('PUT ')))
})

test('ensureDns quita el CNAME que dejó el modo túnel antiguo', async () => {
  records.set('viejo', { id: 'viejo', type: 'CNAME', name: 'lobby.ejemplo.cl', content: 'x.cfargotunnel.com', proxied: true })
  await cf.ensureDns('lobby', 25567)
  assert.equal(find('CNAME', 'lobby.ejemplo.cl').length, 0)
  assert.equal(find('A', 'lobby.ejemplo.cl').length, 1)
})

test('deleteDns borra A, SRV y CNAME del subdominio y deja los demás', async () => {
  await cf.deleteDns('survival')
  assert.equal(find('A', 'survival.ejemplo.cl').length, 0)
  assert.equal(find('SRV', '_minecraft._tcp.survival.ejemplo.cl').length, 0)
  assert.equal(find('A', 'lobby.ejemplo.cl').length, 1)
})

test('ensureARecord (Terraria) y ensureWebRecord (sitios con nube naranja)', async () => {
  assert.equal(await cf.ensureARecord('terra'), 'terra.ejemplo.cl')
  assert.equal(find('A', 'terra.ejemplo.cl')[0].proxied, false)
  assert.equal(find('SRV', '_minecraft._tcp.terra.ejemplo.cl').length, 0)
  assert.equal(await cf.ensureWebRecord('web'), 'web.ejemplo.cl')
  assert.equal(find('A', 'web.ejemplo.cl')[0].proxied, true)
})

test('TCPShield: el dominio pasa a ser un CNAME sin proxy y se borran el A y el SRV', async () => {
  await cf.ensureDns('pvp', 25568)
  assert.equal(find('A', 'pvp.ejemplo.cl').length, 1)
  const r = await cf.ensureProxyCname('pvp', 'abc123.tcpshield.com')
  assert.deepEqual(r, { fqdn: 'pvp.ejemplo.cl', connection: 'pvp.ejemplo.cl' })
  assert.equal(find('A', 'pvp.ejemplo.cl').length, 0, 'el A dejaría la IP de casa a la vista')
  assert.equal(find('SRV', '_minecraft._tcp.pvp.ejemplo.cl').length, 0)
  const [cname] = find('CNAME', 'pvp.ejemplo.cl')
  assert.equal(cname.content, 'abc123.tcpshield.com')
  assert.equal(cname.proxied, false)
  // Volver al modo directo quita el CNAME
  await cf.ensureDns('pvp', 25568)
  assert.equal(find('CNAME', 'pvp.ejemplo.cl').length, 0)
  assert.equal(find('A', 'pvp.ejemplo.cl').length, 1)
})
