// =========================================================
// ENRUTADOR DE MINECRAFT POR DOMINIO
// ---------------------------------------------------------
// Un solo puerto abierto en el router de la casa para todos los
// servidores de Minecraft Java. El jugador escribe
// parkour2.quesitohosting.shop; el cliente manda ese nombre en el
// primer paquete (handshake) y aquí se reenvía la conexión al puerto
// interno del servidor que tiene ese subdominio.
//   - Servidor apagado o dominio desconocido: el jugador ve un mensaje
//     claro en la lista de servidores y al intentar entrar.
//   - Los registros SRV de cada subdominio apuntan al puerto del
//     enrutador mientras está activo.
// Nota: los servidores ven las conexiones como 127.0.0.1 (los baneos
// por IP no sirven); los baneos por nombre/UUID funcionan igual.
// =========================================================

import net from 'net'

// ── Protocolo (lo justo para leer el handshake) ──────────

export function readVarInt(buf: Buffer, offset: number): { value: number; size: number } | null {
  let value = 0
  for (let i = 0; i < 5; i++) {
    if (offset + i >= buf.length) return null
    const b = buf[offset + i]
    value |= (b & 0x7f) << (7 * i)
    if ((b & 0x80) === 0) return { value: value | 0, size: i + 1 }
  }
  throw new Error('VarInt demasiado largo')
}

export function writeVarInt(n: number): Buffer {
  const out: number[] = []
  let v = n >>> 0
  do {
    let b = v & 0x7f
    v >>>= 7
    if (v !== 0) b |= 0x80
    out.push(b)
  } while (v !== 0)
  return Buffer.from(out)
}

function packet(id: number, ...parts: Buffer[]): Buffer {
  const body = Buffer.concat([writeVarInt(id), ...parts])
  return Buffer.concat([writeVarInt(body.length), body])
}

function mcString(s: string): Buffer {
  const b = Buffer.from(s, 'utf8')
  return Buffer.concat([writeVarInt(b.length), b])
}

export interface Handshake {
  protocol: number
  host: string          // en minúsculas, sin punto final ni datos de Forge
  port: number
  nextState: number     // 1 = estado (lista de servidores), 2 = entrar
  length: number        // bytes que ocupó el paquete completo
}

// Devuelve null si todavía faltan bytes; lanza error si no es Minecraft
export function parseHandshake(buf: Buffer): Handshake | null {
  if (buf.length > 0 && buf[0] === 0xfe) throw new Error('ping antiguo (cliente < 1.7)')
  const len = readVarInt(buf, 0)
  if (!len) return null
  if (len.value <= 0 || len.value > 1024) throw new Error('handshake inválido')
  // El id del paquete viene enseguida y tiene que ser 0: así se descarta
  // al tiro lo que no es Minecraft (HTTP, escáneres) sin esperar más bytes
  if (buf.length > len.size && buf[len.size] !== 0x00) throw new Error('el primer paquete no es handshake')
  if (buf.length < len.size + len.value) return null
  let o = len.size
  const id = readVarInt(buf, o)!; o += id.size
  if (id.value !== 0) throw new Error('el primer paquete no es handshake')
  const proto = readVarInt(buf, o)!; o += proto.size
  const strLen = readVarInt(buf, o)!; o += strLen.size
  if (strLen.value > 255 + 64) throw new Error('nombre de host demasiado largo')
  const rawHost = buf.subarray(o, o + strLen.value).toString('utf8'); o += strLen.value
  const port = buf.readUInt16BE(o); o += 2
  const next = readVarInt(buf, o)!
  const host = rawHost.split('\0')[0].replace(/\.$/, '').toLowerCase()
  return { protocol: proto.value, host, port, nextState: next.value, length: len.size + len.value }
}

// Respuesta para la lista de servidores (estado) cuando no hay a quién reenviar
export function statusResponse(protocol: number, motd: string): Buffer {
  const json = JSON.stringify({
    version: { name: 'Quesito Hosting', protocol },
    players: { max: 0, online: 0 },
    description: { text: motd },
  })
  return packet(0x00, mcString(json))
}

// Mensaje al intentar entrar (estado login)
export function loginDisconnect(message: string): Buffer {
  return packet(0x00, mcString(JSON.stringify({ text: message })))
}

// ── Enrutador ────────────────────────────────────────────

export interface Route { port: number; name: string; online: boolean }
export type Resolver = (host: string) => Promise<Route | null>

export interface RouterOptions {
  port: number
  host?: string
  resolve: Resolver
  log?: (msg: string) => void
  maxPerIp?: number
  handshakeTimeoutMs?: number
}

export class MinecraftRouter {
  private server: net.Server | null = null
  private perIp = new Map<string, number>()
  private sockets = new Set<net.Socket>()
  stats = { routed: 0, rejected: 0 }

  constructor(private opts: RouterOptions) {}

  get port(): number { return this.opts.port }
  get listening(): boolean { return !!this.server?.listening }

  start(): Promise<void> {
    return new Promise((resolve, reject) => {
      const srv = net.createServer((s) => this.handle(s))
      srv.once('error', reject)
      srv.listen(this.opts.port, this.opts.host ?? '0.0.0.0', () => {
        srv.off('error', reject)
        srv.on('error', (e) => this.opts.log?.(`[Enrutador] ${e.message}`))
        this.server = srv
        resolve()
      })
    })
  }

  stop(): Promise<void> {
    for (const s of this.sockets) s.destroy()
    this.sockets.clear()
    const srv = this.server
    this.server = null
    return new Promise((resolve) => (srv ? srv.close(() => resolve()) : resolve()))
  }

  private handle(client: net.Socket): void {
    const ip = client.remoteAddress ?? '?'
    const max = this.opts.maxPerIp ?? 8
    const count = (this.perIp.get(ip) ?? 0) + 1
    if (count > max) { this.stats.rejected++; client.destroy(); return }
    this.perIp.set(ip, count)
    this.sockets.add(client)
    let released = false
    const release = () => {
      if (released) return
      released = true
      this.sockets.delete(client)
      const n = (this.perIp.get(ip) ?? 1) - 1
      if (n <= 0) this.perIp.delete(ip); else this.perIp.set(ip, n)
    }
    client.on('close', release)
    client.on('error', () => client.destroy())
    client.setNoDelay(true)

    let buf = Buffer.alloc(0)
    const timer = setTimeout(() => { this.stats.rejected++; client.destroy() }, this.opts.handshakeTimeoutMs ?? 5000)
    const onData = (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk])
      let hs: Handshake | null
      try { hs = parseHandshake(buf) } catch { clearTimeout(timer); this.stats.rejected++; client.destroy(); return }
      if (!hs) { if (buf.length > 2048) client.destroy(); return }
      clearTimeout(timer)
      client.off('data', onData)
      client.pause()
      void this.route(client, hs, buf)
    }
    client.on('data', onData)
  }

  private async route(client: net.Socket, hs: Handshake, buffered: Buffer): Promise<void> {
    let route: Route | null = null
    try { route = await this.opts.resolve(hs.host) } catch { route = null }
    if (!route || !route.online) {
      this.stats.rejected++
      const msg = !route
        ? `No hay ningún servidor en ${hs.host || 'esta dirección'}`
        : `${route.name} está apagado. Enciéndelo desde el panel de Quesito Hosting.`
      this.reply(client, hs, buffered, msg)
      return
    }
    const upstream = net.connect({ host: '127.0.0.1', port: route.port })
    this.sockets.add(upstream)
    upstream.setNoDelay(true)
    let connected = false
    upstream.once('connect', () => {
      connected = true
      this.stats.routed++
      upstream.write(buffered)
      client.pipe(upstream)
      upstream.pipe(client)
      client.resume()
    })
    const close = () => { client.destroy(); upstream.destroy(); this.sockets.delete(upstream) }
    upstream.on('error', () => {
      if (!connected) {
        this.sockets.delete(upstream)
        this.reply(client, hs, buffered, `${route!.name} no responde todavía. Prueba en unos segundos.`)
      } else close()
    })
    upstream.on('close', () => { if (connected) close() })
    client.on('close', close)
  }

  // Contesta nosotros (lista de servidores o mensaje al entrar) y cierra
  private reply(client: net.Socket, hs: Handshake, buffered: Buffer, message: string): void {
    if (hs.nextState === 2) {
      client.end(loginDisconnect(message))
      return
    }
    // Estado: el cliente manda "status request" y después un ping que hay que devolver
    let rest = buffered.subarray(hs.length)
    let sentStatus = false
    const handle = () => {
      while (rest.length > 0) {
        let len
        try { len = readVarInt(rest, 0) } catch { client.destroy(); return }
        if (!len || rest.length < len.size + len.value) return
        const body = rest.subarray(len.size, len.size + len.value)
        rest = rest.subarray(len.size + len.value)
        const id = readVarInt(body, 0)
        if (!id) { client.destroy(); return }
        if (id.value === 0x00 && !sentStatus) { sentStatus = true; client.write(statusResponse(hs.protocol, message)) }
        else if (id.value === 0x01) { client.end(packet(0x01, body.subarray(id.size))); return }
      }
    }
    client.on('data', (c: Buffer) => { rest = Buffer.concat([rest, c]); handle() })
    client.resume()
    handle()
    setTimeout(() => client.destroy(), 5000).unref()
  }
}
