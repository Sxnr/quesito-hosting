// =========================================================
// TEAMSPEAK MANAGER — Crea, instala y gestiona servidores de
// voz TeamSpeak 3 (un proceso por servidor).
// ---------------------------------------------------------
//   <serversDir>/<folder>/server/   binarios + datos del servidor
// La configuración (nombre, slots, contraseña, bienvenida) vive en
// la base del panel y se aplica por ServerQuery al encender o al
// guardar con el servidor encendido.
// =========================================================

import { inMaintenance } from '../utils/maintenance'
import { removeLogs } from '../utils/diskLog'
import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import axios from 'axios'
import { spawn } from 'child_process'
import type { Pool } from 'pg'
import { TS_CONFIG } from '../config/teamspeak'
import { MC_CONFIG } from '../config/minecraft'
import { TeamSpeakInstance, type TsClient } from './TeamSpeakInstance'
import { withQuery, cmd, tsEscape, type Exec, type TsRow } from './query'
import { hostListeningPorts } from '../utils/ports'
import { CrashGuard } from '../utils/crashGuard'
import { isReservedSubdomain, subdomainTaken } from '../services/subdomains'
import { cloudflareService, normalizeSubdomain } from '../services/cloudflare'
import { encrypt, decrypt, isEncrypted } from '../utils/secretBox'

export interface TeamSpeakRow {
  id: number
  name: string
  description: string | null
  version: string
  voice_port: number
  file_port: number
  query_port: number
  max_clients: number
  password: string | null
  welcome: string | null
  query_password: string
  admin_token: string | null
  folder_name: string
  subdomain: string | null
  dns_created: boolean
  public_listed: boolean
  auto_restart: boolean
  installed: boolean
  last_status: string
  created_at: string
}

export interface TsChannel {
  cid: number
  pid: number
  name: string
  order: number
  clients: number
  maxClients: number
  hasPassword: boolean
  permanent: boolean
  isDefault: boolean
}

const UA = 'QuesitoHosting/0.3'
const bad = (m: string, statusCode = 400) => Object.assign(new Error(m), { statusCode })
const clean = (s: string | null | undefined, max: number) => (s ?? '').replace(/[\r\n\t]/g, ' ').trim().slice(0, max)

function run(bin: string, args: string[], cwd: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { cwd, stdio: 'ignore' })
    p.on('error', reject)
    p.on('close', (c) => (c === 0 ? resolve() : reject(new Error(`${bin} terminó con código ${c}`))))
  })
}

function clamp(n: unknown, min: number, max: number) {
  const v = Math.round(Number(n))
  return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : min
}

export class TeamSpeakManager {
  private instances = new Map<number, TeamSpeakInstance>()
  private pollers = new Map<number, NodeJS.Timeout>()
  private crashGuard = new CrashGuard()
  public onCrash: (id: number, code: number | string | null) => void = () => {}
  public onAutoRestartGaveUp: (id: number, crashes: number, windowMin: number) => void = () => {}

  constructor(private db: Pool) {}

  async init(): Promise<void> {
    fs.mkdirSync(TS_CONFIG.serversDir, { recursive: true })
    fs.mkdirSync(TS_CONFIG.cacheDir, { recursive: true })
    const { rows } = await this.db.query<TeamSpeakRow>('SELECT * FROM teamspeak_instances ORDER BY id')
    for (const r of rows) {
      // Secretos antiguos en texto plano → se cifran una vez
      if (!isEncrypted(r.query_password) || (r.admin_token && !isEncrypted(r.admin_token))) {
        await this.db.query('UPDATE teamspeak_instances SET query_password = $1, admin_token = $2 WHERE id = $3', [
          isEncrypted(r.query_password) ? r.query_password : encrypt(r.query_password),
          r.admin_token && !isEncrypted(r.admin_token) ? encrypt(r.admin_token) : r.admin_token, r.id])
      }
      this.track(r.id)
    }
    console.log(`✅ TeamSpeakManager: ${rows.length} servidores cargados`)
  }

  private track(id: number): TeamSpeakInstance {
    const inst = new TeamSpeakInstance(id)
    inst.on('status', (s: string) => {
      if (s === 'online' || s === 'offline') {
        this.db.query('UPDATE teamspeak_instances SET last_status = $1 WHERE id = $2', [s, id]).catch(() => {})
      }
      if (s === 'online') void this.onOnline(id)
      if (s === 'offline') this.stopPolling(id)
    })
    // Llave de administrador del primer arranque
    inst.on('token', (token: string) => {
      this.db.query('UPDATE teamspeak_instances SET admin_token = $1 WHERE id = $2 AND admin_token IS NULL', [encrypt(token), id]).catch(() => {})
    })
    inst.on('crash', (code: number | string | null) => {
      this.onCrash(id, code)
      void this.autoRestart(id, inst)
    })
    this.instances.set(id, inst)
    return inst
  }

  mem(id: number): TeamSpeakInstance {
    const i = this.instances.get(id)
    if (!i) throw bad('Servidor no encontrado', 404)
    return i
  }

  /** PID del proceso (para medir CPU y RAM) */
  pidOf(id: number): number | null { return this.instances.get(id)?.pid ?? null }

  memStats() {
    return [...this.instances.entries()].map(([id, i]) => ({ id, status: i.status, players: i.playerCount }))
  }

  dir(row: Pick<TeamSpeakRow, 'folder_name'>) {
    return path.join(TS_CONFIG.serversDir, row.folder_name)
  }

  async get(id: number): Promise<TeamSpeakRow | null> {
    const { rows } = await this.db.query<TeamSpeakRow>('SELECT * FROM teamspeak_instances WHERE id = $1', [id])
    return rows[0] ? this.open(rows[0]) : null
  }

  // Descifra los secretos de una fila leída de la base
  private open(r: TeamSpeakRow): TeamSpeakRow {
    return { ...r, query_password: decrypt(r.query_password), admin_token: decrypt(r.admin_token) }
  }

  async list() {
    const { rows } = await this.db.query<TeamSpeakRow>('SELECT * FROM teamspeak_instances ORDER BY id')
    return rows.map((r) => this.withRuntime(r))
  }

  // Lo que ve el frontend: nunca la contraseña de query ni la llave de admin
  withRuntime(r: TeamSpeakRow) {
    const i = this.instances.get(r.id)
    const fqdn = r.dns_created && r.subdomain ? `${r.subdomain}.${MC_CONFIG.domain}` : null
    const host = fqdn ?? (MC_CONFIG.edgeIp || MC_CONFIG.publicIp || 'IP-del-servidor')
    return {
      id: r.id,
      name: r.name,
      description: r.description,
      version: r.version,
      voice_port: r.voice_port,
      file_port: r.file_port,
      max_clients: r.max_clients,
      welcome: r.welcome,
      has_password: !!r.password,
      has_token: !!r.admin_token,
      subdomain: r.subdomain,
      dns_created: r.dns_created,
      public_listed: r.public_listed,
      auto_restart: r.auto_restart,
      installed: r.installed,
      created_at: r.created_at,
      status: i?.status ?? 'offline',
      players: i?.players ?? [],
      playerCount: i?.playerCount ?? 0,
      fqdn,
      // El puerto por defecto (9987) no hace falta escribirlo en el cliente
      address: r.voice_port === 9987 ? host : `${host}:${r.voice_port}`,
    }
  }

  // ── Crear / instalar ──────────────────────────────────

  async create(opts: {
    name: string; description?: string; maxClients?: number; password?: string; welcome?: string; createdBy?: number
  }): Promise<TeamSpeakRow> {
    const name = clean(opts.name, 80)
    if (!name) throw bad('Falta el nombre')
    const slot = await this.nextSlot()
    const folder = (name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'teamspeak') + '-' + Date.now()
    const { rows } = await this.db.query<TeamSpeakRow>(
      `INSERT INTO teamspeak_instances
         (name, description, version, voice_port, file_port, query_port, max_clients, password, welcome,
          query_password, folder_name, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
      [
        name, clean(opts.description, 500) || null, TS_CONFIG.version,
        TS_CONFIG.voiceBase + slot, TS_CONFIG.fileBase + slot, TS_CONFIG.queryBase + slot,
        clamp(opts.maxClients ?? 32, 1, TS_CONFIG.maxSlots), clean(opts.password, 100) || null,
        clean(opts.welcome, 1000) || null,
        encrypt(crypto.randomBytes(18).toString('base64url')), folder, opts.createdBy ?? null,
      ],
    )
    const row = this.open(rows[0])
    fs.mkdirSync(this.dir(row), { recursive: true })
    const inst = this.track(row.id)
    void this.install(row).catch((err) => inst.log(`[Panel] Falló la instalación: ${(err as Error).message}`, 'ERROR'))
    return row
  }

  // Descarga (o usa la caché) y copia los binarios. Los datos del servidor
  // (ts3server.sqlitedb, files/, logs/) no se tocan: sirve para actualizar.
  async install(row: TeamSpeakRow): Promise<void> {
    const inst = this.mem(row.id)
    if (inst.isRunning) throw bad('Apaga el servidor antes de reinstalar')
    inst.setInstalling(true)
    try {
      const archive = path.join(TS_CONFIG.cacheDir, `teamspeak3-server-${TS_CONFIG.version}.tar.bz2`)
      if (!fs.existsSync(archive)) {
        inst.log(`[Panel] Descargando TeamSpeak ${TS_CONFIG.version}...`)
        await this.download(TS_CONFIG.downloadUrl, archive, (pct) => inst.log(`[Panel] Descarga: ${pct}%`))
      }
      if (TS_CONFIG.sha256) {
        const sum = await new Promise<string>((resolve, reject) => {
          const h = crypto.createHash('sha256')
          fs.createReadStream(archive).on('data', (c) => h.update(c)).on('end', () => resolve(h.digest('hex'))).on('error', reject)
        })
        if (sum !== TS_CONFIG.sha256) {
          fs.rmSync(archive, { force: true })
          throw new Error('La descarga no coincide con la huella oficial (posible archivo alterado). Se borró; intenta de nuevo.')
        }
      }
      const tmp = path.join(TS_CONFIG.cacheDir, `_extract-${row.id}-${Date.now()}`)
      fs.mkdirSync(tmp, { recursive: true })
      try {
        inst.log('[Panel] Descomprimiendo...')
        await run('tar', ['-xjf', archive, '-C', tmp, '--no-same-owner'], tmp)
        const src = path.join(tmp, 'teamspeak3-server_linux_amd64')
        if (!fs.existsSync(path.join(src, 'ts3server'))) throw new Error('El paquete no trae ts3server')
        const dest = path.join(this.dir(row), 'server')
        fs.mkdirSync(dest, { recursive: true })
        fs.cpSync(src, dest, { recursive: true, force: true })
        fs.chmodSync(path.join(dest, 'ts3server'), 0o755)
        // Solo el panel (localhost) puede usar ServerQuery
        fs.writeFileSync(path.join(dest, 'query_ip_allowlist.txt'), '127.0.0.1\n::1\n')
      } finally {
        fs.rmSync(tmp, { recursive: true, force: true })
      }
      await this.db.query('UPDATE teamspeak_instances SET installed = TRUE, version = $1 WHERE id = $2', [TS_CONFIG.version, row.id])
      inst.log('[Panel] Instalación lista. Ya puedes encender el servidor.')
    } finally {
      inst.setInstalling(false)
    }
  }

  private async download(url: string, dest: string, onPct: (n: number) => void) {
    const part = dest + '.part'
    const res = await axios.get(url, { responseType: 'stream', timeout: 60_000, maxRedirects: 5, headers: { 'User-Agent': UA } })
    const total = Number(res.headers['content-length']) || 0
    let got = 0
    let last = 0
    await new Promise<void>((resolve, reject) => {
      const out = fs.createWriteStream(part)
      res.data.on('data', (c: Buffer) => {
        got += c.length
        if (total) {
          const pct = Math.floor((got / total) * 100)
          if (pct >= last + 25) { last = pct; onPct(pct) }
        }
      })
      res.data.on('error', reject)
      out.on('error', reject)
      out.on('finish', () => resolve())
      res.data.pipe(out)
    }).catch((err) => { fs.rmSync(part, { force: true }); throw err })
    fs.renameSync(part, dest)
  }

  // Primer índice con los tres puertos libres
  private async nextSlot(): Promise<number> {
    const { rows } = await this.db.query<{ voice_port: number; file_port: number; query_port: number }>(
      'SELECT voice_port, file_port, query_port FROM teamspeak_instances')
    const used = new Set(rows.flatMap((r) => [r.voice_port, r.file_port, r.query_port]))
    const listening = hostListeningPorts()
    for (let i = 0; i < TS_CONFIG.maxServers; i++) {
      const v = TS_CONFIG.voiceBase + i, f = TS_CONFIG.fileBase + i, q = TS_CONFIG.queryBase + i
      if (!used.has(v) && !used.has(f) && !used.has(q) && !listening.has(f) && !listening.has(q)) return i
    }
    throw bad(`Se alcanzó el máximo de ${TS_CONFIG.maxServers} servidores de TeamSpeak`)
  }

  // ── Arrancar / apagar ─────────────────────────────────

  async start(id: number, opts: { auto?: boolean } = {}): Promise<void> {
    if (!opts.auto) this.crashGuard.reset(id)
    const row = await this.get(id)
    if (!row) throw bad('Servidor no encontrado', 404)
    const inst = this.mem(id)
    if (inst.status === 'installing') throw bad('Todavía se está instalando')
    if (!row.installed) throw bad('El servidor no está instalado (usa "Reinstalar")')
    const cwd = path.join(this.dir(row), 'server')
    // La configuración va en un .ini privado (0600) FUERA de la carpeta que
    // ve el administrador de archivos: así la clave de ServerQuery no queda
    // a la vista en la lista de procesos (ps) ni para los amigos.
    const ini = path.join(this.dir(row), '.quesito.ini')
    const conf = [
      'license_accepted=1',
      `default_voice_port=${row.voice_port}`,
      'voice_ip=0.0.0.0',
      `filetransfer_port=${row.file_port}`,
      'filetransfer_ip=0.0.0.0',
      `query_port=${row.query_port}`,
      'query_ip=127.0.0.1',
      'query_protocols=raw',
      `serveradmin_password=${row.query_password}`,
      'logappend=1',
      '',
    ].join('\n')
    fs.writeFileSync(ini, conf, { mode: 0o600 })
    fs.chmodSync(ini, 0o600)
    inst.start({
      bin: path.join(cwd, 'ts3server'),
      cwd,
      args: [`inifile=${ini}`],
    })
  }

  async stop(id: number): Promise<void> {
    this.crashGuard.reset(id)
    await this.mem(id).stop()
  }

  async restart(id: number): Promise<void> {
    await this.stop(id)
    await this.start(id)
  }

  private async autoRestart(id: number, inst: TeamSpeakInstance): Promise<void> {
    const row = await this.get(id).catch(() => null)
    if (!row?.auto_restart) return
    if (inMaintenance()) return
    const d = this.crashGuard.crashed(id)
    if (d.action === 'give_up') {
      inst.log(`[Panel] Se cayó ${d.crashes} veces en ${d.windowMin} min: se deja apagado. Revisa el registro.`, 'ERROR')
      this.onAutoRestartGaveUp(id, d.crashes, d.windowMin)
      return
    }
    inst.log(`[Panel] El servidor se cayó: se vuelve a encender en ${Math.round(d.delayMs / 1000)} s (intento ${d.attempt}/${d.max})`, 'WARN')
    this.crashGuard.schedule(id, d.delayMs, () => {
      this.start(id, { auto: true }).catch((err) => inst.log(`[Panel] No se pudo reiniciar solo: ${(err as Error).message}`, 'ERROR'))
    })
  }

  // Al quedar en línea: aplicar ajustes del panel y vigilar los usuarios
  private async onOnline(id: number) {
    const inst = this.instances.get(id)
    try {
      const row = await this.get(id)
      if (!row) return
      await this.query(row, (q) => this.applySettings(q, row))
      inst?.log('[Panel] Ajustes del panel aplicados (nombre, slots, contraseña, bienvenida).')
    } catch (err) {
      inst?.log(`[Panel] No se pudieron aplicar los ajustes: ${(err as Error).message}`, 'WARN')
    }
    this.stopPolling(id)
    const tick = () => { void this.refreshClients(id) }
    tick()
    this.pollers.set(id, setInterval(tick, TS_CONFIG.pollMs))
  }

  private stopPolling(id: number) {
    const t = this.pollers.get(id)
    if (t) clearInterval(t)
    this.pollers.delete(id)
  }

  private applySettings(q: Exec, row: TeamSpeakRow) {
    return q(cmd('serveredit', {
      virtualserver_name: row.name,
      virtualserver_maxclients: row.max_clients,
      // Reservar slots para admins no tiene sentido en servidores chicos
      virtualserver_reserved_slots: 0,
      virtualserver_password: row.password ?? '',
      virtualserver_welcomemessage: row.welcome ?? '',
    }))
  }

  query<T>(row: TeamSpeakRow, fn: (q: Exec) => Promise<T>): Promise<T> {
    if (this.mem(row.id).status !== 'online') throw bad('El servidor está apagado', 409)
    return withQuery({ port: row.query_port, password: row.query_password, voicePort: row.voice_port }, fn)
  }

  // Canales, grupos y permisos en texto (para guardarlo junto al backup)
  async snapshot(id: number): Promise<string> {
    const row = await this.get(id)
    if (!row) throw bad('Servidor no encontrado', 404)
    const rows = await this.query(row, (q) => q('serversnapshotcreate'))
    return rows.map((r) => Object.entries(r).map(([k, v]) => (v === '' ? k : `${k}=${tsEscape(v)}`)).join(' ')).join('|')
  }

  // Mensaje a todos los conectados (avisos de las tareas programadas)
  async broadcast(id: number, msg: string): Promise<void> {
    const row = await this.get(id)
    if (!row || this.mem(id).status !== 'online') return
    await this.query(row, (q) => q(cmd('gm', { msg: msg.slice(0, 500) }))).catch(() => {})
  }

  async refreshClients(id: number): Promise<TsClient[]> {
    const row = await this.get(id)
    const inst = this.instances.get(id)
    if (!row || !inst || inst.status !== 'online') return []
    try {
      const list = await this.query(row, (q) => q(cmd('clientlist', {}, ['away', 'voice', 'times', 'country'])))
      const clients = list
        .filter((c) => c.client_type === '0')
        .map((c: TsRow) => ({
          clid: Number(c.clid),
          nickname: c.client_nickname ?? '?',
          channelId: Number(c.cid),
          idleSec: Math.round(Number(c.client_idle_time ?? 0) / 1000),
          away: c.client_away === '1',
          muted: c.client_input_muted === '1' || c.client_output_muted === '1',
          country: c.client_country || null,
        }))
      inst.setClients(clients)
      return clients
    } catch {
      return inst.clients
    }
  }

  // Canales + quién está en cada uno
  async overview(id: number) {
    const row = await this.get(id)
    if (!row) throw bad('Servidor no encontrado', 404)
    const inst = this.mem(id)
    if (inst.status !== 'online') return { online: false, channels: [] as TsChannel[], clients: [] as TsClient[], info: null }
    const [chs, info] = await this.query(row, async (q) => [
      await q(cmd('channellist', {}, ['flags', 'limits'])),
      (await q('serverinfo'))[0] ?? {},
    ] as const)
    const clients = await this.refreshClients(id)
    const channels: TsChannel[] = chs.map((c) => ({
      cid: Number(c.cid),
      pid: Number(c.pid),
      name: c.channel_name ?? '',
      order: Number(c.channel_order ?? 0),
      // Solo personas (total_clients cuenta también la sesión de query del panel)
      clients: clients.filter((x) => x.channelId === Number(c.cid)).length,
      maxClients: Number(c.channel_maxclients ?? -1),
      hasPassword: c.channel_flag_password === '1',
      permanent: c.channel_flag_permanent === '1',
      isDefault: c.channel_flag_default === '1',
    }))
    return {
      online: true,
      channels,
      clients,
      info: {
        uptimeSec: Number(info.virtualserver_uptime ?? 0),
        version: info.virtualserver_version?.split(' ')[0] ?? row.version,
        packetLoss: Number(info.virtualserver_total_packetloss_total ?? 0),
        ping: Number(info.virtualserver_total_ping ?? 0),
      },
    }
  }

  async kick(id: number, clid: number, reason: string, fromServer: boolean) {
    const row = await this.get(id)
    if (!row) throw bad('Servidor no encontrado', 404)
    await this.query(row, (q) => q(cmd('clientkick', { clid, reasonid: fromServer ? 5 : 4, reasonmsg: clean(reason, 80) || undefined })))
    await this.refreshClients(id)
  }

  async ban(id: number, clid: number, minutes: number, reason: string) {
    const row = await this.get(id)
    if (!row) throw bad('Servidor no encontrado', 404)
    await this.query(row, (q) => q(cmd('banclient', { clid, time: clamp(minutes, 0, 525600) * 60, banreason: clean(reason, 80) || undefined })))
    await this.refreshClients(id)
  }

  async bans(id: number) {
    const row = await this.get(id)
    if (!row) throw bad('Servidor no encontrado', 404)
    const list = await this.query(row, (q) => q('banlist'))
    return list.map((b) => ({
      id: Number(b.banid),
      name: b.lastnickname || b.name || null,
      ip: b.ip || null,
      reason: b.reason || null,
      created: Number(b.created ?? 0),
      durationSec: Number(b.duration ?? 0),
    }))
  }

  async unban(id: number, banid: number) {
    const row = await this.get(id)
    if (!row) throw bad('Servidor no encontrado', 404)
    await this.query(row, (q) => q(cmd('bandel', { banid })))
  }

  async createChannel(id: number, p: { name: string; parent?: number; password?: string; maxClients?: number }) {
    const row = await this.get(id)
    if (!row) throw bad('Servidor no encontrado', 404)
    const name = clean(p.name, 40)
    if (!name) throw bad('Falta el nombre del canal')
    const max = p.maxClients && p.maxClients > 0 ? clamp(p.maxClients, 1, TS_CONFIG.maxSlots) : undefined
    await this.query(row, (q) => q(cmd('channelcreate', {
      channel_name: name,
      channel_flag_permanent: 1,
      cpid: p.parent && p.parent > 0 ? p.parent : undefined,
      channel_password: clean(p.password, 50) || undefined,
      channel_maxclients: max,
      channel_flag_maxclients_unlimited: max ? 0 : undefined,
    })))
  }

  async deleteChannel(id: number, cid: number) {
    const row = await this.get(id)
    if (!row) throw bad('Servidor no encontrado', 404)
    await this.query(row, (q) => q(cmd('channeldelete', { cid, force: 1 })))
  }

  // Llave de "Server Admin" para reclamar permisos desde el cliente
  async adminToken(id: number, regenerate: boolean): Promise<string> {
    const row = await this.get(id)
    if (!row) throw bad('Servidor no encontrado', 404)
    if (row.admin_token && !regenerate) return row.admin_token
    const token = await this.query(row, async (q) => {
      const groups = await q('servergrouplist')
      // type=1 → grupo normal (no de query); se busca el de más permisos
      const admin = groups.find((g) => g.type === '1' && g.name === 'Server Admin') ?? groups.find((g) => g.type === '1')
      if (!admin) throw bad('No encontré el grupo "Server Admin"')
      const r = await q(cmd('privilegekeyadd', { tokentype: 0, tokenid1: admin.sgid, tokenid2: 0, tokendescription: 'Creada desde Quesito Hosting' }))
      return r[0]?.token
    })
    if (!token) throw bad('TeamSpeak no devolvió la llave')
    await this.db.query('UPDATE teamspeak_instances SET admin_token = $1 WHERE id = $2', [encrypt(token), id])
    return token
  }

  // ── Editar / borrar ───────────────────────────────────

  async update(id: number, p: Partial<{
    name: string; description: string | null; maxClients: number; password: string | null
    welcome: string | null; publicListed: boolean; autoRestart: boolean
  }>): Promise<{ row: TeamSpeakRow; applied: boolean }> {
    const row = await this.get(id)
    if (!row) throw bad('Servidor no encontrado', 404)
    const v = {
      name: p.name !== undefined ? clean(p.name, 80) || row.name : row.name,
      description: p.description !== undefined ? clean(p.description, 500) || null : row.description,
      max_clients: p.maxClients !== undefined ? clamp(p.maxClients, 1, TS_CONFIG.maxSlots) : row.max_clients,
      password: p.password !== undefined ? clean(p.password, 100) || null : row.password,
      welcome: p.welcome !== undefined ? clean(p.welcome, 1000) || null : row.welcome,
      public_listed: p.publicListed !== undefined ? !!p.publicListed : row.public_listed,
      auto_restart: p.autoRestart !== undefined ? !!p.autoRestart : row.auto_restart,
    }
    const { rows } = await this.db.query<TeamSpeakRow>(
      `UPDATE teamspeak_instances SET name=$1, description=$2, max_clients=$3, password=$4, welcome=$5,
         public_listed=$6, auto_restart=$7, updated_at=NOW() WHERE id=$8 RETURNING *`,
      [v.name, v.description, v.max_clients, v.password, v.welcome, v.public_listed, v.auto_restart, id],
    )
    const updated = this.open(rows[0])
    let applied = false
    if (this.mem(id).status === 'online') {
      await this.query(updated, (q) => this.applySettings(q, updated))
      applied = true
    }
    return { row: updated, applied }
  }

  async remove(id: number): Promise<void> {
    this.crashGuard.reset(id)
    removeLogs('teamspeak', id)
    this.stopPolling(id)
    const row = await this.get(id)
    if (!row) return
    const inst = this.instances.get(id)
    if (inst?.isRunning) await inst.stop()
    if (row.subdomain && row.dns_created) {
      await cloudflareService.deleteDns(row.subdomain).catch((err) =>
        console.error(`No se pudieron borrar los DNS de ${row.subdomain}:`, (err as Error).message))
    }
    fs.rmSync(this.dir(row), { recursive: true, force: true })
    await this.db.query('DELETE FROM teamspeak_instances WHERE id = $1', [id])
    this.instances.delete(id)
  }

  // ── Dominio ───────────────────────────────────────────

  async setSubdomain(id: number, input: string | null): Promise<TeamSpeakRow> {
    const row = await this.get(id)
    if (!row) throw bad('Servidor no encontrado', 404)
    if (!cloudflareService.isConfigured()) throw bad('Cloudflare no está configurado en el .env')
    if (!input) {
      if (row.subdomain && row.dns_created) await cloudflareService.deleteDns(row.subdomain)
      const { rows } = await this.db.query<TeamSpeakRow>(
        'UPDATE teamspeak_instances SET subdomain = NULL, dns_created = FALSE WHERE id = $1 RETURNING *', [id])
      return rows[0]
    }
    const sub = normalizeSubdomain(input)
    if (!sub || sub.length < 2) throw bad('Subdominio no válido')
    if (isReservedSubdomain(sub)) throw bad('Ese subdominio está reservado')
    if (await subdomainTaken(this.db, sub, { kind: 'teamspeak', id })) throw bad('Ese subdominio ya lo usa otro servidor o sitio')
    if (row.subdomain && row.subdomain !== sub && row.dns_created) await cloudflareService.deleteDns(row.subdomain)
    await cloudflareService.ensureARecord(sub)
    const { rows } = await this.db.query<TeamSpeakRow>(
      'UPDATE teamspeak_instances SET subdomain = $1, dns_created = TRUE WHERE id = $2 RETURNING *', [sub, id])
    return rows[0]
  }

  stopAutoRestarts() {
    this.crashGuard.stopAll()
  }

  runningIds(): number[] {
    return [...this.instances.entries()].filter(([, i]) => i.isRunning).map(([id]) => id)
  }

  // Apagado del panel: espera a que cada servidor guarde y cierre
  async stopAll(): Promise<void> {
    for (const id of this.pollers.keys()) this.stopPolling(id)
    await Promise.all([...this.instances.values()].map((i) => i.stop().catch(() => {})))
  }
}
