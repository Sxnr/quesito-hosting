// =========================================================
// REGISTROS EN DISCO — La consola de cada servidor y bot se guarda
// en <LOGS_DIR>/<tipo>/<id>.log, con rotación: al pasar de
// LOG_MAX_MB se renombra a .1, .2… y se conservan LOG_KEEP archivos.
// Escribe en bloques cada segundo para no frenar al servidor.
// =========================================================

import fs from 'fs'
import path from 'path'

export type LogKind = 'minecraft' | 'terraria' | 'teamspeak' | 'bots'

export const LOGS_DIR = path.resolve(process.env.LOGS_DIR || path.join(process.cwd(), '..', 'logs'))
const MAX_BYTES = Math.max(1, Number(process.env.LOG_MAX_MB || 10)) * 1024 * 1024
const KEEP = Math.min(20, Math.max(1, Number(process.env.LOG_KEEP || 5)))
const FLUSH_MS = 1000

class DiskLog {
  private queue: string[] = []
  private timer: NodeJS.Timeout | null = null
  private size = -1
  private writing = Promise.resolve()

  constructor(readonly file: string) {}

  write(line: string) {
    this.queue.push(line.replace(/\r?\n$/, '') + '\n')
    if (!this.timer) this.timer = setTimeout(() => { this.timer = null; void this.flush() }, FLUSH_MS)
  }

  flush(): Promise<void> {
    if (!this.queue.length) return this.writing
    const chunk = this.queue.join('')
    this.queue = []
    this.writing = this.writing.then(async () => {
      try {
        await fs.promises.mkdir(path.dirname(this.file), { recursive: true })
        if (this.size < 0) this.size = await fs.promises.stat(this.file).then((s) => s.size, () => 0)
        if (this.size + chunk.length > MAX_BYTES && this.size > 0) await this.rotate()
        await fs.promises.appendFile(this.file, chunk, { mode: 0o640 })
        this.size += Buffer.byteLength(chunk)
      } catch (err) {
        console.error(`[diskLog] No se pudo escribir ${this.file}: ${(err as Error).message}`)
      }
    })
    return this.writing
  }

  // Al apagar el panel: escribe lo pendiente sin esperar al temporizador
  flushSync() {
    if (this.timer) { clearTimeout(this.timer); this.timer = null }
    if (!this.queue.length) return
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true })
      fs.appendFileSync(this.file, this.queue.join(''), { mode: 0o640 })
    } catch { /* nada que hacer al salir */ }
    this.queue = []
  }

  private async rotate() {
    await fs.promises.rm(`${this.file}.${KEEP}`, { force: true })
    for (let i = KEEP - 1; i >= 1; i--) {
      await fs.promises.rename(`${this.file}.${i}`, `${this.file}.${i + 1}`).catch(() => {})
    }
    await fs.promises.rename(this.file, `${this.file}.1`).catch(() => {})
    this.size = 0
  }
}

const logs = new Map<string, DiskLog>()

export function logFile(kind: LogKind, id: number): string {
  return path.join(LOGS_DIR, kind, `${id}.log`)
}

export function diskLog(kind: LogKind, id: number): DiskLog {
  const key = `${kind}:${id}`
  let l = logs.get(key)
  if (!l) { l = new DiskLog(logFile(kind, id)); logs.set(key, l) }
  return l
}

export function flushAllLogsSync() {
  for (const l of logs.values()) l.flushSync()
}

// Lista el registro actual y los rotados (más nuevo primero)
export function listLogs(kind: LogKind, id: number): Array<{ name: string; size: number; mtime: string }> {
  const base = logFile(kind, id)
  const out: Array<{ name: string; size: number; mtime: string }> = []
  for (let i = 0; i <= KEEP; i++) {
    const f = i === 0 ? base : `${base}.${i}`
    try {
      const st = fs.statSync(f)
      out.push({ name: path.basename(f), size: st.size, mtime: st.mtime.toISOString() })
    } catch { /* no existe */ }
  }
  return out
}

// Ruta de un archivo de la lista (valida el nombre: nada de ../)
export function resolveLog(kind: LogKind, id: number, name: string): string | null {
  const ok = new RegExp(`^${id}\\.log(\\.([1-9]|1[0-9]|20))?$`).test(name)
  return ok ? path.join(LOGS_DIR, kind, name) : null
}

export function removeLogs(kind: LogKind, id: number) {
  logs.delete(`${kind}:${id}`)
  for (let i = 0; i <= KEEP; i++) {
    fs.rmSync(i === 0 ? logFile(kind, id) : `${logFile(kind, id)}.${i}`, { force: true })
  }
}
