import { test } from 'node:test'
import assert from 'node:assert/strict'
import net from 'node:net'
import { MinecraftRouter, parseHandshake, readVarInt, writeVarInt } from '../src/minecraft/router'

function handshake(host: string, next: number, proto = 767, port = 25565): Buffer {
  const h = Buffer.from(host, 'utf8')
  const p = Buffer.alloc(2); p.writeUInt16BE(port)
  const body = Buffer.concat([writeVarInt(0), writeVarInt(proto), writeVarInt(h.length), h, p, writeVarInt(next)])
  return Buffer.concat([writeVarInt(body.length), body])
}
const pkt = (id: number, data = Buffer.alloc(0)) => {
  const body = Buffer.concat([writeVarInt(id), data]); return Buffer.concat([writeVarInt(body.length), body])
}
function readPackets(buf: Buffer) {
  const out: { id: number; data: Buffer }[] = []
  let o = 0
  while (o < buf.length) {
    const l = readVarInt(buf, o)!; const body = buf.subarray(o + l.size, o + l.size + l.value)
    const id = readVarInt(body, 0)!; out.push({ id: id.value, data: body.subarray(id.size) }); o += l.size + l.value
  }
  return out
}
const listenFree = (srv: net.Server) => new Promise<number>((r) => srv.listen(0, '127.0.0.1', () => r((srv.address() as net.AddressInfo).port)))
const freePort = async () => { const s = net.createServer(); const p = await listenFree(s); await new Promise((r) => s.close(r)); return p }

test('VarInt ida y vuelta', () => {
  for (const n of [0, 1, 127, 128, 255, 25565, 2097151, 2147483647, -1]) assert.equal(readVarInt(writeVarInt(n), 0)!.value, n)
})

test('handshake: dominio en minúsculas, sin punto final ni datos de Forge', () => {
  const hs = parseHandshake(handshake('Parkour2.QuesitoHosting.shop.\0FML3\0', 2))!
  assert.equal(hs.host, 'parkour2.quesitohosting.shop')
  assert.equal(hs.nextState, 2)
  assert.equal(parseHandshake(handshake('a.b', 1).subarray(0, 5)), null)
  assert.throws(() => parseHandshake(Buffer.from([0xfe, 0x01])))
})

test('reenvía al servidor del dominio y pasa los bytes intactos', async () => {
  const received: Buffer[] = []
  const backend = net.createServer((s) => { s.on('data', (d) => { received.push(d); s.write('pong:' + d.length) }) })
  const bport = await listenFree(backend)
  const port = await freePort()
  const router = new MinecraftRouter({ port, host: '127.0.0.1',
    resolve: async (h) => (h === 'a.ej.com' ? { port: bport, name: 'A', online: true } : null) })
  await router.start()
  const hs = handshake('a.ej.com', 2)
  const reply = await new Promise<string>((resolve) => {
    const c = net.connect(port, '127.0.0.1', () => c.write(Buffer.concat([hs, pkt(0, Buffer.from('jugador'))])))
    c.on('data', (d) => { resolve(d.toString()); c.destroy() })
  })
  assert.match(reply, /^pong:/)
  assert.deepEqual(Buffer.concat(received), Buffer.concat([hs, pkt(0, Buffer.from('jugador'))]))
  assert.equal(router.stats.routed, 1)
  await router.stop(); backend.close()
})

test('servidor apagado: lista de servidores con mensaje y ping devuelto', async () => {
  const port = await freePort()
  const router = new MinecraftRouter({ port, host: '127.0.0.1',
    resolve: async () => ({ port: 1, name: 'Parkour', online: false }) })
  await router.start()
  const data = await new Promise<Buffer>((resolve) => {
    const chunks: Buffer[] = []
    const c = net.connect(port, '127.0.0.1', () => {
      c.write(handshake('p.ej.com', 1)); c.write(pkt(0))
      const t = Buffer.alloc(8); t.writeBigInt64BE(42n); c.write(pkt(1, t))
    })
    c.on('data', (d) => chunks.push(d))
    c.on('close', () => resolve(Buffer.concat(chunks)))
  })
  const [status, pong] = readPackets(data)
  const json = JSON.parse(status.data.subarray(readVarInt(status.data, 0)!.size).toString())
  assert.match(json.description.text, /Parkour está apagado/)
  assert.equal(json.version.protocol, 767)
  assert.equal(pong.id, 1)
  assert.equal(pong.data.readBigInt64BE(), 42n)
  await router.stop()
})

test('dominio desconocido al entrar: desconecta con mensaje', async () => {
  const port = await freePort()
  const router = new MinecraftRouter({ port, host: '127.0.0.1', resolve: async () => null })
  await router.start()
  const data = await new Promise<Buffer>((resolve) => {
    const chunks: Buffer[] = []
    const c = net.connect(port, '127.0.0.1', () => c.write(handshake('x.ej.com', 2)))
    c.on('data', (d) => chunks.push(d)); c.on('close', () => resolve(Buffer.concat(chunks)))
  })
  const [p] = readPackets(data)
  assert.equal(p.id, 0)
  assert.match(p.data.toString(), /No hay ningún servidor en x\.ej\.com/)
  await router.stop()
})

test('basura en vez de Minecraft: se corta', async () => {
  const port = await freePort()
  const router = new MinecraftRouter({ port, host: '127.0.0.1', resolve: async () => null })
  await router.start()
  const closed = await new Promise<boolean>((resolve) => {
    const c = net.connect(port, '127.0.0.1', () => c.write('GET / HTTP/1.1\r\n\r\n'))
    c.on('close', () => resolve(true)); c.on('error', () => {})
  })
  assert.ok(closed)
  assert.equal(router.stats.rejected, 1)
  await router.stop()
})
