// =========================================================
// SERVERQUERY — Cliente mínimo del protocolo "raw" de TeamSpeak 3
// ---------------------------------------------------------
// El puerto de query de cada servidor escucha solo en 127.0.0.1 y
// la contraseña la genera el panel: nadie de fuera puede usarlo.
// =========================================================

import net from 'net'

const ESC: Record<string, string> = {
  '\\': '\\\\', '/': '\\/', ' ': '\\s', '|': '\\p', '\x07': '\\a',
  '\b': '\\b', '\f': '\\f', '\n': '\\n', '\r': '\\r', '\t': '\\t', '\v': '\\v',
}
const UNESC: Record<string, string> = {
  '\\': '\\', '/': '/', s: ' ', p: '|', a: '\x07', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v',
}

export const tsEscape = (s: string) => s.replace(/[\\/ |\x07\b\f\n\r\t\v]/g, (c) => ESC[c])
export const tsUnescape = (s: string) => s.replace(/\\(.)/g, (_m, c: string) => UNESC[c] ?? c)

export type TsRow = Record<string, string>

export function parseRows(body: string): TsRow[] {
  if (!body.trim()) return []
  return body.trim().split('|').map((item) => {
    const o: TsRow = {}
    for (const kv of item.split(' ')) {
      if (!kv) continue
      const i = kv.indexOf('=')
      if (i < 0) o[kv] = ''
      else o[kv.slice(0, i)] = tsUnescape(kv.slice(i + 1))
    }
    return o
  })
}

export class TsQueryError extends Error {
  constructor(public id: number, message: string) {
    super(message)
  }
}

// Arma un comando: cmd('serveredit', { virtualserver_name: 'Hola' })
export function cmd(name: string, params: Record<string, string | number | boolean | null | undefined> = {}, flags: string[] = []): string {
  const parts = [name]
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue
    parts.push(`${k}=${tsEscape(String(typeof v === 'boolean' ? Number(v) : v))}`)
  }
  for (const f of flags) parts.push(`-${f}`)
  return parts.join(' ')
}

export type Exec = (command: string) => Promise<TsRow[]>

// Abre una sesión, entra como serveradmin al servidor virtual y ejecuta `fn`
export function withQuery<T>(
  opts: { port: number; password: string; voicePort: number; timeoutMs?: number },
  fn: (q: Exec) => Promise<T>,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const sock = net.createConnection({ host: '127.0.0.1', port: opts.port })
    sock.setEncoding('utf8')
    let buf = ''
    let greeted = false
    let body: string[] = []
    let waiter: ((r: { body: string; id: number; msg: string }) => void) | null = null
    let onGreet: (() => void) | null = null
    let done = false

    const finish = (err: Error | null, val?: T) => {
      if (done) return
      done = true
      clearTimeout(timer)
      if (!sock.destroyed) { sock.write('quit\n'); sock.end() }
      if (err) reject(err)
      else resolve(val as T)
    }
    const timer = setTimeout(() => {
      sock.destroy()
      finish(new Error('El servidor de TeamSpeak no respondió a tiempo'))
    }, opts.timeoutMs ?? 10_000)

    const handle = (line: string) => {
      if (!greeted) {
        if (line.startsWith('Welcome')) { greeted = true; onGreet?.() }
        return
      }
      const m = line.match(/^error id=(\d+) msg=(\S*)/)
      if (m) {
        const w = waiter
        waiter = null
        const b = body.join('\n')
        body = []
        w?.({ body: b, id: Number(m[1]), msg: tsUnescape(m[2]) })
      } else if (!line.startsWith('notify')) {
        body.push(line)
      }
    }

    sock.on('data', (d: string) => {
      buf += d
      let i: number
      while ((i = buf.search(/\n\r?/)) >= 0) {
        const line = buf.slice(0, i).replace(/\r$/, '')
        buf = buf.slice(i + (buf[i + 1] === '\r' ? 2 : 1))
        if (line.trim()) handle(line.replace(/^\r/, ''))
      }
    })
    sock.on('error', (err: NodeJS.ErrnoException) =>
      finish(err.code === 'ECONNREFUSED' ? new Error('El servidor de TeamSpeak está apagado') : err))
    sock.on('close', () => finish(new Error('Se cortó la conexión con el servidor de TeamSpeak')))

    const exec: Exec = (command) => new Promise<TsRow[]>((res, rej) => {
      if (done) return rej(new Error('Sesión cerrada'))
      waiter = (r) => {
        // 1281 = "database empty result set": lista vacía, no es error
        if (r.id === 0 || r.id === 1281) res(parseRows(r.body))
        else rej(new TsQueryError(r.id, r.msg))
      }
      sock.write(command.replace(/[\r\n]/g, ' ') + '\n')
    })

    onGreet = () => {
      void (async () => {
        await exec(cmd('login', { client_login_name: 'serveradmin', client_login_password: opts.password }))
        await exec(cmd('use', { port: opts.voicePort }))
        return fn(exec)
      })().then((v) => finish(null, v), (e) => finish(e as Error))
    }
  })
}
