// =========================================================
// ENCENDER AL ENTRAR
// ---------------------------------------------------------
// Mientras el servidor está apagado, el panel escucha en su puerto y
// habla lo mínimo del protocolo de Minecraft (Java):
//   - En la lista de servidores aparece "Dormido: entra para encenderlo"
//   - Al intentar entrar, se le dice al jugador que vuelva en un rato y
//     se enciende el servidor.
// Antes de encender se suelta el puerto. Acepta el encabezado PROXY
// (TCPShield / enrutador) y descarta todo lo que no entienda.
// =========================================================

import net from 'net'

export interface WakeHandlers {
  motd: () => { text: string; version: string; favicon?: string | null }
  // Alguien quiso entrar: devuelve el mensaje que verá (y enciende o no)
  onLogin: (name: string, ip: string | null) => string
}

const MAX_PACKET = 4096

export function encodeVarint(n: number): Buffer {
  const out: number[] = []
  let v = n >>> 0
  do {
    let b = v & 0x7f
    v >>>= 7
    if (v) b |= 0x80
    out.push(b)
  } while (v)
  return Buffer.from(out)
}

function readVarint(b: Buffer, pos: number): [number, number] | null {
  let result = 0
  for (let i = 0; i < 5; i++) {
    if (pos + i >= b.length) return null
    const byte = b[pos + i]
    result |= (byte & 0x7f) << (7 * i)
    if (!(byte & 0x80)) return [result >>> 0, pos + i + 1]
  }
  throw new Error('varint inválido')
}

function readString(b: Buffer, pos: number): [string, number] {
  const r = readVarint(b, pos)
  if (!r) throw new Error('string cortado')
  const [len, p] = r
  if (len > 1024 || p + len > b.length) throw new Error('string inválido')
  return [b.subarray(p, p + len).toString('utf8'), p + len]
}

const str = (s: string) => { const b = Buffer.from(s, 'utf8'); return Buffer.concat([encodeVarint(b.length), b]) }
export function packet(id: number, body: Buffer): Buffer {
  const data = Buffer.concat([encodeVarint(id), body])
  return Buffer.concat([encodeVarint(data.length), data])
}

// Quita el encabezado PROXY v1/v2 si viene
function stripProxy(b: Buffer): { rest: Buffer; ip: string | null } | null {
  if (b.subarray(0, 6).toString('latin1') === 'PROXY ') {
    const end = b.indexOf('\r\n')
    if (end < 0) return b.length > 108 ? { rest: Buffer.alloc(0), ip: null } : null
    const ip = b.subarray(0, end).toString('latin1').split(' ')[2] ?? null
    return { rest: b.subarray(end + 2), ip }
  }
  const sig = Buffer.from([0x0d, 0x0a, 0x0d, 0x0a, 0x00, 0x0d, 0x0a, 0x51, 0x55, 0x49, 0x54, 0x0a])
  if (b.length >= 12 && b.subarray(0, 12).equals(sig)) {
    if (b.length < 16) return null
    const len = b.readUInt16BE(14)
    if (b.length < 16 + len) return null
    const fam = b[13] >> 4
    const ip = fam === 1 && len >= 12 ? [...b.subarray(16, 20)].join('.') : null
    return { rest: b.subarray(16 + len), ip }
  }
  return { rest: b, ip: null }
}

export class WakeListener {
  private server: net.Server | null = null
  private sockets = new Set<net.Socket>()

  constructor(private handlers: WakeHandlers) {}

  get listening() { return !!this.server?.listening }

  listen(port: number, host?: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const srv = net.createServer((s) => this.handle(s))
      srv.maxConnections = 50
      srv.once('error', reject)
      srv.listen({ port, host: host || undefined, exclusive: true }, () => {
        srv.off('error', reject)
        srv.on('error', () => { /* conexiones raras: se ignoran */ })
        this.server = srv
        resolve()
      })
    })
  }

  close(): Promise<void> {
    const srv = this.server
    this.server = null
    for (const s of this.sockets) s.destroy()
    this.sockets.clear()
    if (!srv) return Promise.resolve()
    return new Promise((resolve) => srv.close(() => resolve()))
  }

  private handle(sock: net.Socket) {
    this.sockets.add(sock)
    sock.setTimeout(8000, () => sock.destroy())
    sock.on('close', () => this.sockets.delete(sock))
    sock.on('error', () => sock.destroy())

    let buf: Buffer = Buffer.alloc(0)
    let proxied = false
    let ip: string | null = sock.remoteAddress?.replace(/^::ffff:/, '') ?? null
    let state: 'handshake' | 'status' | 'login' = 'handshake'
    let protocol = 0

    sock.on('data', (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk])
      if (buf.length > MAX_PACKET * 4) return sock.destroy()
      try {
        if (!proxied) {
          const p = stripProxy(buf)
          if (!p) return
          proxied = true
          buf = p.rest
          if (p.ip) ip = p.ip
        }
        // Ping viejo (1.6 y antes): no se contesta
        if (state === 'handshake' && buf[0] === 0xfe) return sock.destroy()
        for (;;) {
          const h = readVarint(buf, 0)
          if (!h) return
          const [len, start] = h
          if (len <= 0 || len > MAX_PACKET) return sock.destroy()
          if (buf.length < start + len) return
          const body = buf.subarray(start, start + len)
          buf = buf.subarray(start + len)
          const id = readVarint(body, 0)
          if (!id) return sock.destroy()
          const [pid, p] = id

          if (state === 'handshake') {
            if (pid !== 0x00) return sock.destroy()
            const pv = readVarint(body, p); if (!pv) return sock.destroy()
            protocol = pv[0]
            const [, afterHost] = readString(body, pv[1])
            const next = readVarint(body, afterHost + 2); if (!next) return sock.destroy()
            state = next[0] === 1 ? 'status' : 'login'
            continue
          }
          if (state === 'status') {
            if (pid === 0x00) {
              const m = this.handlers.motd()
              const json = JSON.stringify({
                version: { name: m.version, protocol },
                players: { max: 0, online: 0 },
                description: { text: m.text },
                ...(m.favicon ? { favicon: m.favicon } : {}),
              })
              sock.write(packet(0x00, str(json)))
            } else if (pid === 0x01) {
              sock.write(packet(0x01, body.subarray(p, p + 8)))
              sock.end()
            }
            continue
          }
          // login: Login Start → nombre del jugador
          if (pid === 0x00) {
            let name = ''
            try { name = readString(body, p)[0] } catch { /* sin nombre */ }
            name = /^[A-Za-z0-9_.*-]{1,25}$/.test(name) ? name : ''
            const reason = this.handlers.onLogin(name, ip)
            sock.end(packet(0x00, str(JSON.stringify({ text: reason }))))
            return
          }
          return sock.destroy()
        }
      } catch {
        sock.destroy()
      }
    })
  }
}
