// =========================================================
// CONSOLA SQL, IMPORTAR Y EXPORTAR — Bases de datos del panel
// ---------------------------------------------------------
// PostgreSQL se consulta con el driver "pg"; MariaDB/MySQL con su
// cliente de línea de comandos en modo batch (sin dependencias nuevas).
// Cada consulta queda en un historial por instancia.
// =========================================================

import fs from 'fs'
import path from 'path'
import os from 'os'
import zlib from 'zlib'
import { spawn } from 'child_process'
import { pipeline } from 'stream/promises'
import { Client, types as pgTypes } from 'pg'
import type { Pool } from 'pg'
import { DB_MODULE_CONFIG } from '../config/databases'
import type { DatabaseInstance } from './databases'

export const MAX_ROWS = 1000
const QUERY_TIMEOUT_MS = 30_000
const KEEP_HISTORY = 300
export const DB_NAME = /^[A-Za-z_][A-Za-z0-9_$-]{0,62}$/

export interface ResultSet {
  command: string
  columns: string[]
  rows: (string | null)[][]
  rowCount: number | null
  truncated: boolean
}
export interface QueryResult { results: ResultSet[]; durationMs: number }

// Fechas y horas tal como las guarda Postgres (sin pasar por Date de JS)
const RAW_TIME_OIDS = new Set([1082, 1083, 1114, 1184, 1266])
const pgTypeParsers = {
  getTypeParser: ((oid: number, format?: 'text' | 'binary') =>
    RAW_TIME_OIDS.has(oid) ? (v: string) => v : pgTypes.getTypeParser(oid, format as 'text')) as typeof pgTypes.getTypeParser,
}

export function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function err(message: string, statusCode = 400) { return Object.assign(new Error(message), { statusCode }) }

/** Celda a texto para la tabla (fechas en ISO, JSON y binario legibles) */
export function cellText(v: unknown): string | null {
  if (v === null || v === undefined) return null
  if (v instanceof Date) return isNaN(v.getTime()) ? String(v) : v.toISOString()
  if (Buffer.isBuffer(v)) return v.length > 64 ? `\\x${v.subarray(0, 64).toString('hex')}… (${v.length} bytes)` : `\\x${v.toString('hex')}`
  if (typeof v === 'object') return JSON.stringify(v)
  return String(v)
}

/**
 * Salida "--batch" de mariadb/mysql (tabulada, con encabezado) a resultados.
 * Varias consultas en una: cada SELECT trae su propio encabezado; sin -s no hay
 * forma segura de separar, así que se usa --xml cuando hay más de una.
 */
export function parseMysqlXml(xml: string): ResultSet[] {
  const sets: ResultSet[] = []
  const decode = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&amp;/g, '&')
  const rsRe = /<resultset statement="([\s\S]*?)"[^>]*?(\/>|>([\s\S]*?)<\/resultset>)/g
  let m: RegExpExecArray | null
  while ((m = rsRe.exec(xml))) {
    const body = m[3] ?? ''
    const columns: string[] = []
    const rows: (string | null)[][] = []
    const rowRe = /<row>([\s\S]*?)<\/row>/g
    let r: RegExpExecArray | null
    let first = true
    while ((r = rowRe.exec(body))) {
      const row: (string | null)[] = []
      const fRe = /<field name="([^"]*)"(?: xsi:nil="true"\s*\/>|\s*\/>|>([\s\S]*?)<\/field>)/g
      let f: RegExpExecArray | null
      while ((f = fRe.exec(r[1]))) {
        if (first) columns.push(decode(f[1]))
        const nil = f[0].includes('xsi:nil')
        row.push(nil ? null : decode(f[2] ?? ''))
      }
      first = false
      if (rows.length < MAX_ROWS) rows.push(row)
      else break
    }
    const total = (body.match(/<row>/g) || []).length
    const stmt = decode(m[1]).trim()
    sets.push({ command: (stmt.split(/\s+/)[0] || 'SQL').toUpperCase(), columns, rows, rowCount: total, truncated: total > MAX_ROWS })
  }
  return sets
}

/** ¿Borra o cambia mucho? (DROP/TRUNCATE, o DELETE/UPDATE sin WHERE): la UI pide confirmar */
export function isDangerous(sql: string): boolean {
  const clean = sql.replace(/--.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/'(?:[^']|'')*'/g, "''")
  return clean.split(';').some((st) => {
    const s = st.trim()
    if (/^(drop|truncate)\b/i.test(s)) return true
    if (/^(delete\s+from|update)\b/i.test(s) && !/\bwhere\b/i.test(s)) return true
    return false
  })
}

function run(cmd: string, args: string[], env: NodeJS.ProcessEnv, opts: { stdin?: string; stdinFile?: string; timeout?: number } = {}): Promise<{ out: string; err: string; code: number }> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] })
    let out = ''; let e = ''
    const t = opts.timeout ? setTimeout(() => p.kill('SIGKILL'), opts.timeout) : null
    p.stdout.on('data', (d: Buffer) => { if (out.length < 50 * 1024 * 1024) out += d.toString() })
    p.stderr.on('data', (d: Buffer) => { if (e.length < 64 * 1024) e += d.toString() })
    p.on('error', (x) => { if (t) clearTimeout(t); reject(x) })
    p.on('close', (code) => { if (t) clearTimeout(t); resolve({ out, err: e, code: code ?? -1 }) })
    p.stdin.on('error', () => { /* el cliente cerró antes (error de SQL) */ })
    if (opts.stdinFile) fs.createReadStream(opts.stdinFile).pipe(p.stdin)
    else if (opts.stdin !== undefined) p.stdin.end(opts.stdin)
    else p.stdin.end()
  })
}

function mysqlArgs(inst: DatabaseInstance, database?: string | null): string[] {
  return ['-u', inst.creds.user, '-h', '127.0.0.1', '-P', String(inst.port), ...(database ? [database] : [])]
}
// La contraseña va por variable de entorno (no se ve en "ps")
const mysqlEnv = (inst: DatabaseInstance) => ({ MYSQL_PWD: inst.creds.password })
const pgEnv = (inst: DatabaseInstance) => ({ PGPASSWORD: inst.creds.password })

export class DbConsole {
  constructor(private db: Pool) {}

  private ensureOnline(inst: DatabaseInstance) {
    if (inst.status !== 'online') throw err('La base de datos está apagada: enciéndela primero', 409)
  }

  private bins(inst: DatabaseInstance) { return DB_MODULE_CONFIG.binaries[inst.engine] as Record<string, string> }

  private pgClient(inst: DatabaseInstance, database?: string | null) {
    return new Client({
      host: '127.0.0.1', port: inst.port, user: inst.creds.user, password: inst.creds.password,
      database: database || inst.creds.user, statement_timeout: QUERY_TIMEOUT_MS, connectionTimeoutMillis: 5000,
      application_name: 'quesito-consola', types: pgTypeParsers,
    })
  }

  /** Bases de datos dentro de la instancia */
  async databases(inst: DatabaseInstance): Promise<string[]> {
    this.ensureOnline(inst)
    if (inst.engine === 'postgresql') {
      const c = this.pgClient(inst, 'postgres')
      await c.connect()
      try {
        const { rows } = await c.query<{ datname: string }>('SELECT datname FROM pg_database WHERE NOT datistemplate ORDER BY datname')
        return rows.map(r => r.datname)
      } finally { await c.end().catch(() => {}) }
    }
    const r = await run(this.bins(inst).client, [...mysqlArgs(inst), '-N', '-B', '-e', 'SHOW DATABASES'], mysqlEnv(inst), { timeout: 10_000 })
    if (r.code !== 0) throw err(r.err.trim() || 'No se pudo listar las bases')
    return r.out.split('\n').map(s => s.trim()).filter(Boolean)
  }

  /** Tablas (y columnas) de una base, para el panel lateral de la consola */
  async tables(inst: DatabaseInstance, database: string | null): Promise<{ name: string; columns: string[] }[]> {
    this.ensureOnline(inst)
    const q = inst.engine === 'postgresql'
      ? `SELECT table_schema || '.' || table_name AS t, column_name AS c FROM information_schema.columns
           WHERE table_schema NOT IN ('pg_catalog','information_schema') ORDER BY table_schema, table_name, ordinal_position`
      : `SELECT table_name AS t, column_name AS c FROM information_schema.columns WHERE table_schema = DATABASE()
           ORDER BY table_name, ordinal_position`
    const res = await this.execute(inst, database, q, { readOnly: true })
    const map = new Map<string, string[]>()
    for (const [t, c] of res.results[0]?.rows ?? []) {
      const name = (t ?? '').replace(/^public\./, '')
      if (!map.has(name)) map.set(name, [])
      map.get(name)!.push(c ?? '')
    }
    return [...map.entries()].map(([name, columns]) => ({ name, columns }))
  }

  /** Ejecuta SQL (una o varias sentencias) */
  async execute(inst: DatabaseInstance, database: string | null, sql: string, opts: { readOnly?: boolean } = {}): Promise<QueryResult> {
    this.ensureOnline(inst)
    if (database && !DB_NAME.test(database)) throw err('Nombre de base no válido')
    if (!sql.trim()) throw err('Escribe una consulta')
    if (sql.length > 200_000) throw err('La consulta es demasiado larga: usa Importar .sql')
    const started = Date.now()
    if (inst.engine === 'postgresql') {
      const c = this.pgClient(inst, database)
      await c.connect()
      try {
        if (opts.readOnly) await c.query('SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY')
        const raw = await c.query({ text: sql, rowMode: 'array' } as never) as unknown
        const list = (Array.isArray(raw) ? raw : [raw]) as { command: string; fields?: { name: string }[]; rows?: unknown[][]; rowCount: number | null }[]
        return {
          durationMs: Date.now() - started,
          results: list.map(r => ({
            command: r.command ?? 'SQL',
            columns: (r.fields ?? []).map(f => f.name),
            rows: (r.rows ?? []).slice(0, MAX_ROWS).map(row => row.map(cellText)),
            rowCount: r.rowCount,
            truncated: (r.rows?.length ?? 0) > MAX_ROWS,
          })),
        }
      } catch (e) {
        const pe = e as Error & { position?: string; hint?: string }
        throw err([pe.message, pe.hint ? `Pista: ${pe.hint}` : ''].filter(Boolean).join('\n'))
      } finally { await c.end().catch(() => {}) }
    }
    const prefix = opts.readOnly ? 'SET SESSION TRANSACTION READ ONLY;\n' : ''
    const r = await run(this.bins(inst).client, [...mysqlArgs(inst, database), '--xml', '--batch', '--show-warnings'],
      mysqlEnv(inst), { stdin: prefix + sql, timeout: QUERY_TIMEOUT_MS })
    if (r.code !== 0) throw err(r.err.replace(/^.*Using a password.*\n?/m, '').trim() || `El cliente terminó con código ${r.code}`)
    const results = parseMysqlXml(r.out)
    return { durationMs: Date.now() - started, results: results.length ? results : [{ command: 'OK', columns: [], rows: [], rowCount: null, truncated: false }] }
  }

  async createDatabase(inst: DatabaseInstance, name: string) {
    if (!DB_NAME.test(name) || name.includes('-')) throw err('Nombre no válido: letras, números y _ (empieza con letra)')
    await this.execute(inst, null, inst.engine === 'postgresql' ? `CREATE DATABASE "${name}"` : `CREATE DATABASE \`${name}\``)
  }

  // ── Historial ───────────────────────────────────────────
  async record(instanceId: number, user: { id?: number; username?: string }, database: string | null, sql: string,
    out: { ok: boolean; rows?: number | null; durationMs?: number; error?: string }) {
    await this.db.query(
      `INSERT INTO db_query_history (instance_id, user_id, username, database, sql, ok, rows, duration_ms, error)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [instanceId, user.id ?? null, user.username ?? null, database, sql.slice(0, 20_000), out.ok, out.rows ?? null,
        out.durationMs ?? null, out.error?.slice(0, 2000) ?? null])
    // Se guardan las últimas KEEP_HISTORY por instancia (las marcadas con ★ no se borran)
    await this.db.query(
      `DELETE FROM db_query_history WHERE instance_id = $1 AND NOT starred AND id NOT IN
         (SELECT id FROM db_query_history WHERE instance_id = $1 ORDER BY id DESC LIMIT ${KEEP_HISTORY})`, [instanceId])
  }

  async history(instanceId: number, q?: string, starred = false) {
    const vals: unknown[] = [instanceId]
    let where = 'instance_id = $1'
    if (q?.trim()) { vals.push(`%${q.trim().replace(/[\\%_]/g, '\\$&')}%`); where += ` AND sql ILIKE $${vals.length}` }
    if (starred) where += ' AND starred'
    const { rows } = await this.db.query(
      `SELECT id, username, database, sql, ok, rows, duration_ms, error, starred, created_at
         FROM db_query_history WHERE ${where} ORDER BY starred DESC, id DESC LIMIT 100`, vals)
    return rows
  }

  async star(instanceId: number, id: number, starred: boolean) {
    await this.db.query('UPDATE db_query_history SET starred = $1 WHERE id = $2 AND instance_id = $3', [starred, id, instanceId])
  }

  async deleteHistory(instanceId: number, id?: number) {
    if (id) await this.db.query('DELETE FROM db_query_history WHERE id = $1 AND instance_id = $2', [id, instanceId])
    else await this.db.query('DELETE FROM db_query_history WHERE instance_id = $1 AND NOT starred', [instanceId])
  }

  // ── Exportar (.sql) ─────────────────────────────────────
  /** Lanza el volcado y devuelve el proceso; su stdout es el .sql */
  exportStream(inst: DatabaseInstance, database: string | null) {
    this.ensureOnline(inst)
    if (database && !DB_NAME.test(database)) throw err('Nombre de base no válido')
    const bins = this.bins(inst)
    const args = inst.engine === 'postgresql'
      ? ['-h', '127.0.0.1', '-p', String(inst.port), '-U', inst.creds.user, '--no-owner', '--no-privileges', '--clean', '--if-exists',
        database || inst.creds.user]
      : [...mysqlArgs(inst), '--single-transaction', '--routines', '--triggers', '--events',
        ...(database ? ['--databases', database] : ['--all-databases'])]
    return spawn(bins.dump, args, {
      env: { ...process.env, ...(inst.engine === 'postgresql' ? pgEnv(inst) : mysqlEnv(inst)) },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  }

  // ── Importar (.sql o .sql.gz) ───────────────────────────
  async importFile(inst: DatabaseInstance, database: string | null, file: NodeJS.ReadableStream, filename: string,
    truncated: () => boolean = () => false): Promise<string> {
    this.ensureOnline(inst)
    if (database && !DB_NAME.test(database)) throw err('Nombre de base no válido')
    if (!/\.sql(\.gz)?$/i.test(filename)) throw err('Sube un archivo .sql o .sql.gz')
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quesito-import-'))
    const tmp = path.join(dir, 'import.sql')
    try {
      if (/\.gz$/i.test(filename)) await pipeline(file, zlib.createGunzip(), fs.createWriteStream(tmp))
      else await pipeline(file, fs.createWriteStream(tmp))
      if (truncated()) throw err('El archivo supera el máximo permitido (1 GB): no se importó nada', 413)
      const size = fs.statSync(tmp).size
      if (!size) throw err('El archivo está vacío')
      const bins = this.bins(inst)
      const r = inst.engine === 'postgresql'
        ? await run(bins.client, ['-h', '127.0.0.1', '-p', String(inst.port), '-U', inst.creds.user, '-v', 'ON_ERROR_STOP=1',
          '-q', '-d', database || inst.creds.user, '-f', tmp], pgEnv(inst), { timeout: 60 * 60_000 })
        : await run(bins.client, [...mysqlArgs(inst, database), '--batch'], mysqlEnv(inst),
          { stdinFile: tmp, timeout: 60 * 60_000 })
      if (r.code !== 0) throw err(`La importación se detuvo: ${r.err.trim().split('\n').slice(-3).join(' ')}`)
      return `Importado (${humanSize(size)})`
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }
}
