// =========================================================
// MINECRAFT MANAGER — Singleton que gestiona todas las
// instancias. Punto de entrada para el resto del backend.
// =========================================================

import { inMaintenance } from '../utils/maintenance'
import { StatsService } from './stats'
import { removeLogs } from '../utils/diskLog'
import { CrashGuard } from '../utils/crashGuard'
import crypto from 'crypto'
import path from 'path'
import fs   from 'fs'
import { execSync, execFileSync } from 'child_process'
import type { Pool } from 'pg'
import { MinecraftInstance, type InstanceStatus } from './MinecraftInstance'
import { MC_CONFIG } from '../config/minecraft'
import { cloudflareService, normalizeSubdomain } from '../services/cloudflare'
import { isReservedSubdomain, subdomainTaken } from '../services/subdomains'
import { extractToTemp } from '../utils/fileManager'
import { isInside } from '../utils/safePath'
import {
  detectServerLayout, listJavaRuntimes, pickJava, requiredJava,
  type ServerLayout, type JavaRuntime,
} from './serverLayout'
import { asError, errMsg } from '../utils/errors'
import { hostListeningPorts, pickFreePort } from '../utils/ports'
import { JarDownloader, isValidJar } from './jars'
import { installPack, type PackSource } from './modpacks'
import { attachWelcome } from './branding'
import { attachPregen } from './pregen'
import { attachMap } from './bluemap'
import { checkVersionChange, copyServer, wizardProperties, type WizardSettings } from './manage'
import { PlayersError, writeProperties } from './players'
import { encodeProp, normalizeMotd } from './branding'
import {
  ProxyError, backendHealth, proxyJava, backendProblem, ensureSecret, isProxy, linkBackend, serverKey, unlinkBackend, validKey, writeVelocityConfig,
} from './proxy'


interface InstanceRow {
  id:            number
  name:          string
  description:   string | null
  software:      string
  version:       string
  edition:       string
  port:          number
  allocated_port: number | null
  subdomain:     string | null
  dns_created:   boolean
  last_status:   string
  ram_mb:        number
  java_flags:    string
  folder_name:   string
  properties:    Record<string, unknown>
  created_at:    string
  updated_at:    string
  launch_type?:    'jar' | 'args' | 'install' | null
  launch_target?:  string | null
  java_path?:      string | null
  tcpshield_target?: string | null
  loader_version?: string | null
  source?:         string
  auto_restart?:   boolean
  expires_at?:     string | null
  cloned_from?:    number | null
}


export interface ImportableFolder {
  name:   string
  path:   string
  sizeMb: number | null
  layout: ServerLayout
  java:   JavaRuntime | null
}

export interface ModpackJob {
  id: string
  source: PackSource
  name: string
  status: 'running' | 'done' | 'error'
  step: string
  done: number
  total: number
  notes: string[]
  instanceId: number | null
  message: string | null
  updatedAt: number
}

export class MinecraftManager {
  // Devuelve la IP pública conocida (la inyecta el servicio DDNS)
  public getPublicIp: () => string | null = () => MC_CONFIG.publicIp || null
  // Aviso cuando un servidor se cae solo (lo usa el monitor para alertar)
  public onCrash: (id: number, code: number | string | null) => void = () => {}
  // Aviso cuando el reinicio automático se rinde (demasiadas caídas seguidas)
  public onAutoRestartGaveUp: (id: number, crashes: number, windowMin: number) => void = () => {}
  // Puerto del enrutador por dominio (minecraft/routerService.ts) o null
  public routerPort: number | null = null
  private crashGuard = new CrashGuard()
  // Estabilidad (minecraft/stability.ts): se engancha a cada instancia,
  // suelta el puerto antes de encender y puede encargarse de una caída
  // (arranque seguro) en vez del reinicio automático
  public onTracked: (id: number, instance: MinecraftInstance) => void = () => {}
  public beforeStart: (id: number) => Promise<void> = async () => {}
  public crashHandled: (id: number) => Promise<boolean> = async () => false
  public onDeleted: (id: number) => void = () => {}

  private _track(id: number, folderName: string): MinecraftInstance {
    const instance = new MinecraftInstance(id, folderName)
    instance.on('crash', (code: number | string | null) => {
      this.db.query("UPDATE minecraft_instances SET last_status = 'offline' WHERE id = $1", [id]).catch(() => {})
      this.onCrash(id, code)
      void this.crashHandled(id).catch(() => false).then((handled) => {
        if (!handled) void this._autoRestart(id, instance)
      })
    })
    const dir = path.join(MC_CONFIG.serversDir, folderName)
    attachWelcome(instance, dir)
    attachPregen(instance)
    attachMap(instance, dir)
    this.instances.set(id, instance)
    this.onTracked(id, instance)
    return instance
  }

  // Instancias en memoria (id → instancia)
  entries(): Array<[number, MinecraftInstance]> {
    return [...this.instances.entries()]
  }

  private db:               Pool
  private instances:        Map<number, MinecraftInstance> = new Map()
  private jars = new JarDownloader()

  // TPS, RAM y CPU de cada servidor encendido, cada minuto (24 h en memoria)
  readonly stats = new StatsService({
    ids:      () => this.runningIds(),
    pid:      (id) => this.instances.get(id)?.pid ?? null,
    software: async (id) => {
      const { rows } = await this.db.query<{ software: string }>('SELECT software FROM minecraft_instances WHERE id = $1', [id])
      return rows[0]?.software ?? null
    },
    probeTps: (id, cmd) => this.instances.get(id)?.probeTps(cmd) ?? Promise.resolve(null),
  })

  constructor(db: Pool) {
    this.db = db
  }

  // ── Inicializar ───────────────────────────────────────
  async init(): Promise<void> {
    fs.mkdirSync(MC_CONFIG.serversDir, { recursive: true })
    fs.mkdirSync(MC_CONFIG.jarsDir,    { recursive: true })

    const { rows } = await this.db.query<InstanceRow>(
      'SELECT * FROM minecraft_instances ORDER BY id ASC'
    )

    for (const row of rows) {
      this._track(row.id, row.folder_name)
    }

    console.log(`✅ MinecraftManager: ${rows.length} instancias cargadas`)

    // Servidores temporales: se revisan cada minuto
    setInterval(() => { void this.sweepExpired() }, 60_000).unref()
  }

  // ── CRUD ──────────────────────────────────────────────

  async createInstance(opts: {
    name:         string
    description?: string
    software:     string
    version:      string
    edition:      string
    port?:        number
    ramMb?:       number
    createdBy?:   number
    settings?:    WizardSettings
    expiresAt?:   Date | null
  }): Promise<InstanceRow> {
    // Se valida antes de crear nada
    const extra = wizardProperties(opts.settings)
    if (opts.settings?.motd) extra.motd = encodeProp(normalizeMotd(opts.settings.motd))
    const folderName = opts.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      + '-' + Date.now()

    // Puerto de red: usa el solicitado si se dio, o asigna el primero libre
    // escaneando los puertos TCP realmente en uso del host + los de la DB.
    if (opts.port) await this.assertPortAvailable(opts.port)
    const allocated = opts.port || await this._nextAvailablePort()
    const port = allocated

    // Un proxy no usa server.properties más que para recordar su puerto
    const properties = isProxy(opts.software)
      ? { 'server-port': port }
      : { ...MC_CONFIG.defaultProperties, ...extra, 'server-port': port }

    const { rows } = await this.db.query<InstanceRow>(
      `INSERT INTO minecraft_instances
        (name, description, software, version, edition, port, allocated_port, ram_mb, folder_name, properties, created_by, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       RETURNING *`,
      [
        opts.name,
        opts.description || null,
        opts.software,
        opts.version,
        opts.edition,
        port,
        allocated,
        opts.ramMb || 1024,
        folderName,
        JSON.stringify(properties),
        opts.createdBy || null,
        opts.expiresAt ?? null,
      ]
    )

    const row = rows[0]

    const instanceDir = path.join(MC_CONFIG.serversDir, folderName)
    fs.mkdirSync(instanceDir, { recursive: true })
    this._writeServerProperties(instanceDir, properties)

    this._track(row.id, folderName)

    return row
  }

  // ── Red de servidores (proxy Velocity) ────────────────

  async proxyLinks(proxyId: number): Promise<Array<{
    backend_id: number; server_key: string; position: number; name: string; software: string; version: string
    status: string; port: number; issues: string[]
  }>> {
    const proxy = await this.getInstance(proxyId)
    if (!proxy) return []
    const secret = ensureSecret(path.join(MC_CONFIG.serversDir, proxy.folder_name))
    const { rows } = await this.db.query<InstanceRow & { server_key: string; position: number; backend_id: number }>(
      `SELECT l.server_key, l.position, l.backend_id, m.* FROM minecraft_proxy_links l
         JOIN minecraft_instances m ON m.id = l.backend_id WHERE l.proxy_id = $1 ORDER BY l.position, l.created_at`, [proxyId])
    return rows.map((r) => ({
      backend_id: r.backend_id, server_key: r.server_key, position: r.position, name: r.name, software: r.software, version: r.version,
      status: this.instances.get(r.backend_id)?.status ?? 'offline',
      port: this.configuredPort(r),
      issues: backendHealth(path.join(MC_CONFIG.serversDir, r.folder_name), secret),
    }))
  }

  // Proxy al que pertenece un servidor (o null)
  async proxyOf(backendId: number): Promise<{ proxy_id: number; server_key: string; name: string } | null> {
    const { rows } = await this.db.query<{ proxy_id: number; server_key: string; name: string }>(
      `SELECT l.proxy_id, l.server_key, m.name FROM minecraft_proxy_links l JOIN minecraft_instances m ON m.id = l.proxy_id
        WHERE l.backend_id = $1`, [backendId])
    return rows[0] ?? null
  }

  // Escribe velocity.toml y forwarding.secret con los servidores de la red
  async prepareProxy(row: InstanceRow): Promise<void> {
    const dir = path.join(MC_CONFIG.serversDir, row.folder_name)
    ensureSecret(dir)
    const links = await this.proxyLinks(row.id)
    writeVelocityConfig(dir, { port: this.configuredPort(row), servers: links.map((l) => ({ key: l.server_key, port: l.port })) })
  }

  // Reescribe la configuración y, si el proxy está encendido, la recarga
  async refreshProxy(proxyId: number): Promise<boolean> {
    const row = await this.getInstance(proxyId)
    if (!row) return false
    await this.prepareProxy(row)
    const inst = this.instances.get(proxyId)
    if (inst?.status === 'online') { inst.sendCommand('velocity reload'); return true }
    return false
  }

  async linkToProxy(proxyId: number, backendId: number, key?: string): Promise<{ server_key: string; reloaded: boolean }> {
    const proxy = await this.getInstance(proxyId)
    const backend = await this.getInstance(backendId)
    if (!proxy || !isProxy(proxy.software)) throw new ProxyError('Proxy no encontrado', 404)
    if (!backend) throw new ProxyError('Servidor no encontrado', 404)
    const problem = backendProblem(backend)
    if (problem) throw new ProxyError(problem)
    if (this.instances.get(backendId)?.isRunning) throw new ProxyError(`Apaga "${backend.name}" antes de conectarlo a la red`, 409)
    const already = await this.proxyOf(backendId)
    if (already) throw new ProxyError(already.proxy_id === proxyId ? 'Ya está en esta red' : `Ya está en la red "${already.name}"`, 409)
    const { rows: taken } = await this.db.query<{ server_key: string; n: number }>(
      'SELECT server_key FROM minecraft_proxy_links WHERE proxy_id = $1', [proxyId])
    const keys = taken.map((t) => t.server_key)
    const serverKeyName = key ? validKey(key) : serverKey(backend.name, keys)
    if (keys.includes(serverKeyName)) throw new ProxyError(`Ya hay un servidor llamado "${serverKeyName}" en esta red`, 409)
    const secret = ensureSecret(path.join(MC_CONFIG.serversDir, proxy.folder_name))
    const prev = linkBackend(path.join(MC_CONFIG.serversDir, backend.folder_name), secret)
    await this.db.query(
      `INSERT INTO minecraft_proxy_links (proxy_id, backend_id, server_key, position, prev_online_mode, prev_server_ip)
       VALUES ($1, $2, $3, COALESCE((SELECT MAX(position) + 1 FROM minecraft_proxy_links WHERE proxy_id = $1), 0), $4, $5)`,
      [proxyId, backendId, serverKeyName, prev.onlineMode, prev.serverIp])
    this.getInstance_mem(backendId).log(`[Panel] Conectado a la red "${proxy.name}" como "${serverKeyName}": ahora solo se entra por el proxy`)
    return { server_key: serverKeyName, reloaded: await this.refreshProxy(proxyId) }
  }

  async unlinkFromProxy(backendId: number, opts: { force?: boolean } = {}): Promise<{ reloaded: boolean }> {
    const link = await this.proxyOf(backendId)
    if (!link) throw new ProxyError('Ese servidor no está en ninguna red', 404)
    const backend = await this.getInstance(backendId)
    if (!opts.force && this.instances.get(backendId)?.isRunning) throw new ProxyError(`Apaga "${backend?.name}" antes de sacarlo de la red`, 409)
    const { rows: [prev] } = await this.db.query<{ prev_online_mode: string | null; prev_server_ip: string | null }>(
      'DELETE FROM minecraft_proxy_links WHERE backend_id = $1 RETURNING prev_online_mode, prev_server_ip', [backendId])
    if (backend) unlinkBackend(path.join(MC_CONFIG.serversDir, backend.folder_name), { onlineMode: prev?.prev_online_mode ?? null, serverIp: prev?.prev_server_ip ?? null })
    if (backend) this.getInstance_mem(backendId).log('[Panel] Sacado de la red: vuelve a funcionar como servidor normal')
    return { reloaded: await this.refreshProxy(link.proxy_id) }
  }

  // Nuevo orden (el primero es donde entran los jugadores)
  async reorderProxy(proxyId: number, backendIds: number[]): Promise<{ reloaded: boolean }> {
    const links = await this.proxyLinks(proxyId)
    const known = new Set(links.map((l) => l.backend_id))
    if (backendIds.length !== known.size || backendIds.some((b) => !known.has(b))) throw new ProxyError('La lista de servidores no coincide')
    for (const [i, b] of backendIds.entries()) {
      await this.db.query('UPDATE minecraft_proxy_links SET position = $1 WHERE proxy_id = $2 AND backend_id = $3', [i, proxyId, b])
    }
    return { reloaded: await this.refreshProxy(proxyId) }
  }

  // Cambia el nombre dentro del proxy (/server <nombre>)
  async renameInProxy(backendId: number, key: string): Promise<{ reloaded: boolean }> {
    const link = await this.proxyOf(backendId)
    if (!link) throw new ProxyError('Ese servidor no está en ninguna red', 404)
    const k = validKey(key)
    try {
      await this.db.query('UPDATE minecraft_proxy_links SET server_key = $1 WHERE backend_id = $2', [k, backendId])
    } catch {
      throw new ProxyError(`Ya hay un servidor llamado "${k}" en esta red`, 409)
    }
    return { reloaded: await this.refreshProxy(link.proxy_id) }
  }

  // ── Clonar, cambiar versión, temporales ───────────────

  // Copia un servidor (con o sin mundo) a uno nuevo con su propio puerto.
  // Si el original está encendido se pausa el guardado mientras se copia.
  async cloneInstance(id: number, opts: { name: string; withWorld: boolean; expiresAt?: Date | null; createdBy?: number }): Promise<InstanceRow> {
    const src = await this.getInstance(id)
    if (!src) throw new PlayersError('Servidor no encontrado', 404)
    const name = opts.name.replace(/[\r\n]/g, ' ').trim().slice(0, 60)
    if (!name) throw new PlayersError('Ponle un nombre a la copia')
    if (this.installing.has(id)) throw new PlayersError('Ese servidor se está instalando, espera a que termine')

    const folderName = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-' + Date.now()
    const srcDir = path.join(MC_CONFIG.serversDir, src.folder_name)
    const dstDir = path.join(MC_CONFIG.serversDir, folderName)
    const port = await this._nextAvailablePort()

    const inst = this.instances.get(id)
    const live = inst?.status === 'online'
    if (live && opts.withWorld) {
      inst!.log('[Panel] Copiando este servidor: el guardado automático se pausa un momento…')
      await inst!.capture(['save-off', 'save-all flush'], (t) => /Saved the game|Automatic saving is now disabled|Saving/i.test(t), { timeoutMs: 15_000, settleMs: 1500, hide: false })
    }
    try {
      await copyServer(srcDir, dstDir, opts.withWorld)
    } catch (err) {
      fs.rmSync(dstDir, { recursive: true, force: true })
      throw err
    } finally {
      if (live && opts.withWorld) inst!.sendCommand('save-on')
    }

    const properties = { ...(src.properties || {}), 'server-port': port }
    writeProperties(dstDir, { 'server-port': String(port) })
    // La copia de un servidor que estaba en una red queda normal (fuera del proxy)
    const { rows: linked } = await this.db.query<{ prev_online_mode: string | null; prev_server_ip: string | null }>(
      'SELECT prev_online_mode, prev_server_ip FROM minecraft_proxy_links WHERE backend_id = $1', [id])
    if (linked.length) unlinkBackend(dstDir, { onlineMode: linked[0].prev_online_mode, serverIp: linked[0].prev_server_ip })

    let rows: InstanceRow[]
    try {
    ;({ rows } = await this.db.query<InstanceRow>(
      `INSERT INTO minecraft_instances
        (name, description, software, version, edition, port, allocated_port, ram_mb, java_flags, folder_name, properties, created_by,
         launch_type, launch_target, java_path, loader_version, source, expires_at, cloned_from)
       VALUES ($1, $2, $3, $4, $5, $6, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, COALESCE($16, 'download'), $17, $18)
       RETURNING *`,
      [
        name, src.description, src.software, src.version, src.edition, port, src.ram_mb, src.java_flags ?? '', folderName,
        JSON.stringify(properties), opts.createdBy ?? null,
        src.launch_type ?? null, src.launch_target ?? null, src.java_path ?? null, src.loader_version ?? null, src.source ?? null,
        opts.expiresAt ?? null, id,
      ],
    ))
    } catch (err) {
      fs.rmSync(dstDir, { recursive: true, force: true })
      throw err
    }
    this._track(rows[0].id, folderName)
    return rows[0]
  }

  // Cambia la versión o el software. El servidor tiene que estar apagado;
  // el jar nuevo se descarga solo y se usa en el próximo encendido.
  async changeVersion(id: number, to: { software: string; version: string; force?: boolean }): Promise<{ warnings: string[] }> {
    const row = await this.getInstance(id)
    if (!row) throw new PlayersError('Servidor no encontrado', 404)
    if (row.launch_type) throw new PlayersError('Este servidor viene de un modpack: para cambiar de versión instala la versión nueva del pack.')
    if (row.edition !== 'java') throw new PlayersError('Solo para servidores Java')
    if (this.instances.get(id)?.isRunning) throw new PlayersError('Apaga el servidor antes de cambiar la versión', 409)
    const check = checkVersionChange(row, to)
    if (!check.ok) throw new PlayersError(check.error ?? 'Cambio no permitido')
    if (check.downgrade && !to.force) throw new PlayersError('Bajar de versión puede romper el mundo: confírmalo si de verdad quieres hacerlo', 409)

    await this.db.query('UPDATE minecraft_instances SET software = $1, version = $2, updated_at = NOW() WHERE id = $3', [to.software, to.version, id])
    fs.rmSync(path.join(MC_CONFIG.serversDir, row.folder_name, 'server.jar'), { force: true })
    this.downloadJar(to.software, to.version).catch((err) => console.error(`Error descargando JAR: ${(err as Error).message}`))
    this.instances.get(id)?.log(`[Panel] Versión cambiada: ${row.software} ${row.version} → ${to.software} ${to.version}`)
    return { warnings: check.warnings }
  }

  async setExpiry(id: number, expiresAt: Date | null): Promise<void> {
    await this.db.query('UPDATE minecraft_instances SET expires_at = $1 WHERE id = $2', [expiresAt, id])
  }

  // Avisa 5 minutos antes y borra los temporales vencidos
  private expiryWarned = new Set<number>()
  async sweepExpired(): Promise<void> {
    let rows: Array<{ id: number; name: string; expires_at: Date }> = []
    try {
      ({ rows } = await this.db.query("SELECT id, name, expires_at FROM minecraft_instances WHERE expires_at IS NOT NULL AND expires_at < NOW() + INTERVAL '5 minutes'"))
    } catch { return }
    for (const r of rows) {
      const left = new Date(r.expires_at).getTime() - Date.now()
      const inst = this.instances.get(r.id)
      if (left > 0) {
        if (!this.expiryWarned.has(r.id) && inst?.status === 'online') {
          inst.sendCommand(`say Este servidor es temporal y se borra en ${Math.max(1, Math.ceil(left / 60000))} minutos.`)
          this.expiryWarned.add(r.id)
        }
        continue
      }
      try {
        await this.deleteInstance(r.id)
        this.expiryWarned.delete(r.id)
        console.log(`🗑️  Servidor temporal "${r.name}" (#${r.id}) borrado al vencer`)
        this.onTemporaryDeleted(r.id, r.name)
      } catch (err) {
        console.error(`No se pudo borrar el servidor temporal ${r.id}: ${(err as Error).message}`)
      }
    }
  }
  public onTemporaryDeleted: (id: number, name: string) => void = () => {}

  // ── Red y Dominio ─────────────────────────────────────

  // Datos de red de una instancia ya configurada
  async getNetworkInfo(id: number): Promise<{
    allocated_port: number
    subdomain: string | null
    dns_created: boolean
    fqdn: string | null
    srv: string | null
    connection: string | null
    tcpshield: { target: string | null; origin: string | null }
  } | null> {
    const row = await this.getInstance(id)
    if (!row) return null

    const base = MC_CONFIG.domain
    const fqdn = row.subdomain ? `${row.subdomain}.${base}` : null
    const port = row.allocated_port ?? row.port
    const ip = this.getPublicIp()
    return {
      allocated_port: port,
      subdomain: row.subdomain,
      dns_created: row.dns_created,
      fqdn,
      srv: fqdn && !row.tcpshield_target ? `_minecraft._tcp.${fqdn}` : null,
      connection: fqdn,
      // Origen que se pega en TCPShield (Backend Set): IP pública:puerto propio
      tcpshield: { target: row.tcpshield_target ?? null, origin: ip ? `${ip}:${this.configuredPort(row)}` : null },
    }
  }

  // Publica los registros DNS de un servidor según su modo:
  //  - directo: A a la IP pública + SRV al puerto (o al del enrutador)
  //  - TCPShield: CNAME al destino de TCPShield, sin A ni SRV
  async publishDns(row: InstanceRow, subdomain: string): Promise<{ fqdn: string; srv: string | null; connection: string; viaTunnel: boolean }> {
    if (row.tcpshield_target) {
      const r = await cloudflareService.ensureProxyCname(subdomain, row.tcpshield_target)
      return { ...r, srv: null, viaTunnel: false }
    }
    return cloudflareService.ensureDns(subdomain, this.routerPort ?? this.configuredPort(row))
  }

  // Activa (target) o quita (null) TCPShield en un servidor. Si ya tiene
  // dominio publicado, rehace sus registros DNS en el momento.
  async setTcpShield(id: number, targetInput: string | null): Promise<void> {
    const row = await this.getInstance(id)
    if (!row) throw Object.assign(new Error('Instancia no encontrada'), { statusCode: 404 })
    const target = targetInput === null ? null : normalizeProxyTarget(targetInput)
    if (row.edition !== 'java') throw Object.assign(new Error('TCPShield solo sirve para Minecraft Java'), { statusCode: 400 })
    await this.db.query('UPDATE minecraft_instances SET tcpshield_target = $1 WHERE id = $2', [target, id])
    if (row.subdomain && row.dns_created) {
      try {
        if (!target) await cloudflareService.deleteDns(row.subdomain) // quita el CNAME
        await this.publishDns({ ...row, tcpshield_target: target }, row.subdomain)
      } catch (err) {
        await this.db.query('UPDATE minecraft_instances SET tcpshield_target = $1 WHERE id = $2', [row.tcpshield_target ?? null, id])
        throw Object.assign(new Error(`No se pudo cambiar el DNS: ${errMsg(err)}`), { statusCode: 502 })
      }
    }
  }

  // Publica el subdominio + DNS (CNAME/SRV) + ingress del túnel para la
  // instancia. Valida que el subdominio no esté tomado por OTRA instancia.
  // Devuelve la info de conexión actualizada.
  async provisionNetwork(
    id: number,
    subdomainInput: string,
  ): Promise<NonNullable<Awaited<ReturnType<MinecraftManager['getNetworkInfo']>>>> {
    const row = await this.getInstance(id)
    if (!row) throw new Error(`Instancia ${id} no encontrada`)

    const subdomain = normalizeSubdomain(subdomainInput)
    if (!subdomain) {
      throw Object.assign(new Error('Subdominio inválido'), { code: 'INVALID_SUBDOMAIN' })
    }

    if (isReservedSubdomain(subdomain)) {
      throw Object.assign(new Error(`El subdominio "${subdomain}" está reservado`), { code: 'INVALID_SUBDOMAIN' })
    }
    // Validación de unicidad: ¿alguien más (juego o sitio web) usa este subdominio?
    if (await subdomainTaken(this.db, subdomain, { kind: 'minecraft', id })) {
      throw Object.assign(
        new Error(`El subdominio "${subdomain}" ya está en uso por otra instancia o sitio`),
        { code: 'SUBDOMAIN_TAKEN' },
      )
    }

    // Puerto de red de esta instancia
    const allocatedPort = row.allocated_port ?? row.port

    // 1) Registros DNS en Cloudflare
    // Con el enrutador activo el SRV lleva a su puerto (él reparte por dominio)
    const dns = await this.publishDns(row, subdomain)

    // 1b) Si la instancia tenía otro subdominio publicado, borra sus
    // registros para no dejar nombres huérfanos apuntando al servidor.
    if (row.subdomain && row.subdomain !== subdomain && row.dns_created) {
      try {
        await cloudflareService.deleteDns(row.subdomain)
      } catch (err) {
        console.error(`No se pudieron borrar los DNS antiguos de ${row.subdomain}:`, (err as Error).message)
      }
    }

    // 2) Enrutamiento del tráfico hacia la instancia.
    // Con cloudflared en modo --token (remotely-managed) la config local
    // se ignora: el Public Hostname TCP se define en la config remota del
    // túnel vía la API de Zero Trust. Si el túnel está configurado, siempre
    // usamos esa vía remota.
    if (dns.viaTunnel && MC_CONFIG.networkMode === 'tunnel' && MC_CONFIG.cfTunnel) {
      const all = await this.getAllProvisioned(id, subdomain, allocatedPort)
      try {
        await cloudflareService.ensureTunnelPublicHostname(all)
      } catch (err) {
        // Si no se pudo configurar el enrutamiento remoto, la conexión por
        // dominio fallará: lo reportamos de forma explícita.
        throw Object.assign(
          new Error(
            `Dominio publicado pero el túnel no enrutó el tráfico: ${errMsg(err) || err}`,
          ),
          { code: 'NETWORK_ERROR' },
        )
      }
    }

    // 3) Persistir en DB
    await this.db.query(
      `UPDATE minecraft_instances
          SET subdomain = $1,
              allocated_port = $2,
              dns_created = true
        WHERE id = $3`,
      [subdomain, allocatedPort, id],
    )

    // 4) Garantiza que server.properties escuche en el puerto asignado
    try {
      const propsPath = path.join(MC_CONFIG.serversDir, row.folder_name, 'server.properties')
      let props = fs.readFileSync(propsPath, 'utf8')
      props = props.replace(/^server-port=.*$/m, `server-port=${allocatedPort}`)
      fs.writeFileSync(propsPath, props, 'utf8')
    } catch {
      // si aún no existe el archivo, se genera al iniciar desde `properties`
    }

    return (await this.getNetworkInfo(id))!
  }

  // Lista de ingress para reconstruir config.yml (todas las instancias
  // con subdomain, más la que se está creando en este momento).
  private async getAllProvisioned(
    currentId: number,
    currentSub: string,
    currentPort: number,
  ): Promise<Array<{ fqdn: string; port: number }>> {
    const { rows } = await this.db.query<{
      id:            number
      subdomain:     string
      allocated_port: number | null
      dns_created:   boolean
    }>(
      `SELECT id, subdomain, allocated_port, dns_created
         FROM minecraft_instances
        WHERE dns_created = true AND subdomain IS NOT NULL`,
    )
    const entries = rows.map(r => ({
      fqdn: `${r.subdomain}.${MC_CONFIG.domain}`,
      port: r.allocated_port ?? 0,
    }))
    entries.push({ fqdn: `${currentSub}.${MC_CONFIG.domain}`, port: currentPort })
    // Evita duplicados por si esta instancia ya estaba en DB
    return Array.from(
      new Map(entries.map(e => [e.fqdn, e])).values(),
    )
  }

  async deleteInstance(id: number): Promise<void> {
    this.crashGuard.reset(id)
    this.onDeleted(id)
    removeLogs('minecraft', id)
    this.stats.forget(id)
    const instance = this.instances.get(id)
    // Espera a que el proceso cierre: si no, los plugins vuelven a escribir
    // archivos en la carpeta recién borrada
    if (instance?.isRunning) await instance.stopAndWait()

    // Red de servidores: si se borra el proxy, sus servidores vuelven a ser
    // normales; si se borra un servidor de la red, el proxy lo olvida.
    const { rows: asBackend } = await this.db.query<{ proxy_id: number }>('SELECT proxy_id FROM minecraft_proxy_links WHERE backend_id = $1', [id])
    const { rows: asProxy } = await this.db.query<{ backend_id: number }>('SELECT backend_id FROM minecraft_proxy_links WHERE proxy_id = $1', [id])
    for (const b of asProxy) await this.unlinkFromProxy(b.backend_id, { force: true }).catch(() => {})
    await this.db.query('DELETE FROM minecraft_proxy_links WHERE backend_id = $1', [id])
    for (const p of asBackend) await this.refreshProxy(p.proxy_id).catch(() => {})

    const { rows } = await this.db.query<{
      folder_name: string
      subdomain: string | null
      dns_created: boolean
    }>(
      'SELECT folder_name, subdomain, dns_created FROM minecraft_instances WHERE id = $1',
      [id]
    )

    // Borra los registros DNS del subdominio (best-effort: si Cloudflare
    // falla, la instancia igual se elimina y se avisa en el log)
    if (rows[0]?.subdomain && rows[0].dns_created) {
      try {
        await cloudflareService.deleteDns(rows[0].subdomain)
      } catch (err) {
        console.error(`No se pudieron borrar los DNS de ${rows[0].subdomain}:`, (err as Error).message)
      }
    }

    if (rows[0]) {
      const folderPath = path.join(MC_CONFIG.serversDir, rows[0].folder_name)
      if (fs.existsSync(folderPath)) {
        fs.rmSync(folderPath, { recursive: true, force: true })
      }
    }

    await this.db.query('DELETE FROM minecraft_instances WHERE id = $1', [id])
    this.instances.delete(id)
  }

  async getInstance(id: number): Promise<InstanceRow | null> {
    const { rows } = await this.db.query<InstanceRow>(
      'SELECT * FROM minecraft_instances WHERE id = $1',
      [id]
    )
    return rows[0] || null
  }

  async listInstances(): Promise<(InstanceRow & {
    status:          InstanceStatus
    playerCount:     number
    players:         string[]
    fqdn:            string | null
    network_address: string
  })[]> {
    const { rows } = await this.db.query<InstanceRow>(
      'SELECT * FROM minecraft_instances ORDER BY created_at DESC'
    )

    return rows.map(row => {
      const instance = this.instances.get(row.id)
      const fqdn = row.subdomain && row.dns_created
        ? `${row.subdomain}.${MC_CONFIG.domain}`
        : null
      // Sin dominio publicado: IP pública + puerto (si se conoce)
      const ip = this.getPublicIp()
      const port = row.allocated_port ?? row.port
      const ipAddress = ip ? `${ip}:${port}` : `:${port}`
      return {
        ...row,
        status:          instance?.status      || 'offline',
        playerCount:     instance?.playerCount || 0,
        players:         instance?.players     || [],
        fqdn,
        // Dirección preferida para mostrar: el dominio cuando está
        // publicado (dns_created), de lo contrario IP pública:puerto.
        network_address: fqdn ?? ipAddress,
      }
    })
  }

  // Verifica que un archivo JAR sea un ZIP válido (no truncado/corrupto).

  // Reinicio automático tras una caída (si el servidor lo tiene activado)
  private async _autoRestart(id: number, instance: MinecraftInstance): Promise<void> {
    const row = await this.getInstance(id).catch(() => null)
    if (!row?.auto_restart) return
    if (inMaintenance()) return
    const d = this.crashGuard.crashed(id)
    if (d.action === 'give_up') {
      instance.log(`[Panel] Se cayó ${d.crashes} veces en ${d.windowMin} min: se deja apagado. Revisa la consola.`, 'ERROR')
      this.onAutoRestartGaveUp(id, d.crashes, d.windowMin)
      return
    }
    instance.log(`[Panel] El servidor se cayó: se vuelve a encender en ${Math.round(d.delayMs / 1000)} s (intento ${d.attempt}/${d.max})`, 'WARN')
    this.crashGuard.schedule(id, d.delayMs, () => {
      this.startInstance(id, { auto: true }).catch((err) =>
        instance.log(`[Panel] No se pudo reiniciar solo: ${errMsg(err)}`, 'ERROR'),
      )
    })
  }

  stopAutoRestarts() {
    this.crashGuard.stopAll()
  }

  // ── Apagado del panel ─────────────────────────────────
  runningIds(): number[] {
    return [...this.instances.entries()].filter(([, i]) => i.isRunning).map(([id]) => id)
  }

  async shutdownAll(): Promise<void> {
    this.stats.stop()
    await Promise.all([...this.instances.values()].map((i) => i.stopAndWait().catch(() => {})))
  }

  // ── Start / Stop / Restart ────────────────────────────

  async startInstance(id: number, opts: { auto?: boolean } = {}): Promise<void> {
    // Un encendido a mano cancela el reinicio automático pendiente
    if (!opts.auto) this.crashGuard.reset(id)
    const instance = this.getInstance_mem(id)
    const row      = await this.getInstance(id)
    if (!row) throw new Error(`Instancia ${id} no encontrada`)

    // Límite de instancias simultáneas corriendo
    const running = [...this.instances.values()].filter(i => i.isRunning).length
    if (running >= MC_CONFIG.maxRunningInstances) {
      throw new Error(
        `Límite alcanzado: máximo ${MC_CONFIG.maxRunningInstances} instancias corriendo a la vez`,
      )
    }

    // Suelta el puerto si el panel lo tenía escuchando ("encender al entrar")
    await this.beforeStart(id)

    // El puerto tiene que estar libre: si otro servidor (o un proceso que
    // quedó suelto) ya lo usa, Minecraft "arranca" pero nadie puede entrar
    await this._assertPortFree(row)

    // Instancias importadas (modpacks): arrancan según lo detectado
    if (row.launch_type) {
      await this._startImported(row, instance)
      await this.db.query(
        "UPDATE minecraft_instances SET last_status = 'online' WHERE id = $1",
        [id]
      )
      return
    }

    const jarInInstance = path.join(MC_CONFIG.serversDir, row.folder_name, 'server.jar')
    const jarInCache    = path.join(MC_CONFIG.jarsDir, row.software, `${row.version}.jar`)

    // Si la carpeta del servidor no está (disco sin montar, carpeta movida o
    // borrada), se avisa claro. No se crea una vacía: eso haría un mundo nuevo
    // y escondería el problema.
    const serverDir = path.dirname(jarInInstance)
    if (!fs.existsSync(serverDir)) {
      const base = fs.existsSync(MC_CONFIG.serversDir)
        ? 'La carpeta de servidores existe pero falta la de este.'
        : `Tampoco existe ${MC_CONFIG.serversDir}: ¿el disco está montado?`
      throw new Error(`No se encuentra la carpeta del servidor (${serverDir}). ${base}`)
    }

    // Limpia jars corruptos/incompletos para no reutilizarlos: si el de la
    // instancia está dañado, se re-copiará desde el cache; si el del cache
    // está dañado, se re-descargará abajo.
    if (fs.existsSync(jarInInstance) && !isValidJar(jarInInstance)) {
      fs.unlinkSync(jarInInstance)
    }
    if (fs.existsSync(jarInCache) && !isValidJar(jarInCache)) {
      fs.unlinkSync(jarInCache)
    }

    let jarFile: string

    if (fs.existsSync(jarInInstance)) {
      jarFile = jarInInstance
    } else if (fs.existsSync(jarInCache)) {
      fs.copyFileSync(jarInCache, jarInInstance)
      jarFile = jarInInstance
    } else {
      this.downloadJar(row.software, row.version)
        .catch(err => console.error(`Error descargando JAR: ${err.message}`))

      throw Object.assign(
        new Error(`JAR no encontrado. Descargando ${row.software} ${row.version}...`),
        { code: 'JAR_DOWNLOADING' }
      )
    }

    const proxy = isProxy(row.software)
    let javaPath: string | undefined
    if (proxy) {
      await this.prepareProxy(row)
      if (row.java_path) javaPath = row.java_path
      else {
        const need = proxyJava(row.version)
        const java = pickJava(need, listJavaRuntimes(MC_CONFIG.javaExecutable))
        if (!java) {
          throw new Error(
            `Velocity ${row.version} necesita Java ${need} y no está instalado. Instala Temurin ${need} ` +
            `o, en Administrar → Cambiar versión, elige Velocity 3.5 (funciona con Java 21).`)
        }
        javaPath = java.path
      }
    }

    await instance.start({
      jarFile,
      ramMb:     row.ram_mb,
      javaFlags: row.java_flags || '',
      javaPath,
      proxy,
    })

    await this.db.query(
      "UPDATE minecraft_instances SET last_status = 'online' WHERE id = $1",
      [id]
    )
  }

  // ── Modpacks / servidores importados ──────────────────

  private installing = new Set<number>()

  // Java a usar para una instancia: el fijado a mano o el adecuado a su versión
  resolveJava(row: Pick<InstanceRow, 'java_path' | 'version'>, instance?: MinecraftInstance): string {
    if (row.java_path) return row.java_path
    const need = requiredJava(row.version === 'desconocida' ? null : row.version)
    const runtimes = listJavaRuntimes(MC_CONFIG.javaExecutable)
    const java = pickJava(need, runtimes)
    if (!java) {
      instance?.log(
        `[Panel] Este servidor necesita Java ${need} y no está instalado. ` +
        `Instálalo con: apt install openjdk-${need}-jre-headless (o Temurin ${need}). ` +
        `Se intentará con el Java por defecto.`, 'WARN')
      return MC_CONFIG.javaExecutable
    }
    return java.path
  }

  listJava(): JavaRuntime[] {
    return listJavaRuntimes(MC_CONFIG.javaExecutable)
  }

  private async _startImported(row: InstanceRow, instance: MinecraftInstance): Promise<void> {
    if (this.installing.has(row.id)) throw new Error('El modpack se está instalando, espera a que termine')
    const dir = path.join(MC_CONFIG.serversDir, row.folder_name)
    let launchType = row.launch_type!
    let target = row.launch_target || ''
    const java = this.resolveJava(row, instance)

    // Solo trae el instalador: se instala primero (en segundo plano)
    if (launchType === 'install') {
      const installer = path.join(dir, target)
      if (!isInside(dir, installer) || !fs.existsSync(installer)) {
        throw new Error(`No se encontró el instalador ${target}`)
      }
      this.installing.add(row.id)
      instance.log(`[Panel] Instalando ${target} (puede tardar unos minutos)...`)
      instance.runTask(java, ['-jar', installer, '--installServer'])
        .then(async (code) => {
          if (code !== 0) throw new Error(`el instalador terminó con código ${code}`)
          const layout = detectServerLayout(dir)
          if (!layout.launchType || layout.launchType === 'install') {
            throw new Error('después de instalar no se encontró cómo arrancar el servidor')
          }
          await this.db.query(
            `UPDATE minecraft_instances
             SET launch_type = $1, launch_target = $2,
                 loader_version = COALESCE($3, loader_version),
                 version = CASE WHEN version = 'desconocida' AND $4::text IS NOT NULL THEN $4 ELSE version END
             WHERE id = $5`,
            [layout.launchType, layout.launchTarget, layout.loaderVersion, layout.mcVersion, row.id],
          )
          // Borra el instalador y su log: ya no sirven
          fs.rmSync(installer, { force: true })
          fs.rmSync(installer + '.log', { force: true })
          instance.log('[Panel] Instalación completa. Arrancando el servidor...')
          this.installing.delete(row.id)
          await this.startInstance(row.id)
        })
        .catch((err) => {
          instance.log(`[Panel] Falló la instalación: ${err.message}`, 'ERROR')
        })
        .finally(() => this.installing.delete(row.id))
      return
    }

    // Comprueba que lo detectado sigue existiendo (pudieron borrarlo a mano)
    const targetPath = path.join(dir, target)
    if (!target || !isInside(dir, targetPath) || !fs.existsSync(targetPath)) {
      const layout = detectServerLayout(dir)
      if (!layout.launchType) throw new Error('No se encontró cómo arrancar el servidor (falta el .jar)')
      launchType = layout.launchType
      target = layout.launchTarget!
      await this.db.query(
        'UPDATE minecraft_instances SET launch_type = $1, launch_target = $2 WHERE id = $3',
        [launchType, target, row.id],
      )
      if (launchType === 'install') return this._startImported({ ...row, launch_type: launchType, launch_target: target }, instance)
    }

    await instance.start({
      ...(launchType === 'args' ? { argsFile: target } : { jarFile: path.join(dir, target) }),
      ramMb:     row.ram_mb,
      javaFlags: row.java_flags || '',
      javaPath:  java,
    })
  }

  // Subcarpetas de las carpetas de importación (ej. /mc/<modpack>)
  listImportable(): ImportableFolder[] {
    const runtimes = listJavaRuntimes(MC_CONFIG.javaExecutable)
    const out: ImportableFolder[] = []
    for (const root of MC_CONFIG.importDirs) {
      let entries: fs.Dirent[] = []
      try { entries = fs.readdirSync(root, { withFileTypes: true }) } catch { continue }
      for (const e of entries) {
        if (!e.isDirectory() || e.name.startsWith('.')) continue
        const full = path.join(root, e.name)
        const layout = detectServerLayout(full)
        out.push({
          name: e.name,
          path: full,
          sizeMb: dirSizeMb(full),
          layout,
          java: pickJava(layout.javaMajor, runtimes),
        })
      }
    }
    return out
  }

  // Importa una carpeta del host MOVIÉNDOLA a la carpeta de servidores
  async importFolder(opts: {
    name: string; srcPath: string; ramMb?: number; createdBy?: number; copy?: boolean
  }): Promise<InstanceRow> {
    const src = path.resolve(opts.srcPath)
    const root = MC_CONFIG.importDirs.find((r) => isInside(path.resolve(r), src))
    if (!root || path.resolve(root) === src) {
      throw Object.assign(new Error('La carpeta debe estar dentro de ' + MC_CONFIG.importDirs.join(', ')), { statusCode: 400 })
    }
    if (!fs.existsSync(src) || !fs.lstatSync(src).isDirectory()) { // lstat: rechaza enlaces simbólicos
      throw Object.assign(new Error('La carpeta no existe'), { statusCode: 400 })
    }
    const folderName = this._folderName(opts.name)
    const dest = path.join(MC_CONFIG.serversDir, folderName)
    if (opts.copy) {
      fs.cpSync(src, dest, { recursive: true })
    } else {
      try {
        fs.renameSync(src, dest)
      } catch (err) {
        const e = asError(err)
        if (e.code !== 'EXDEV') throw err
        // Distinto disco/partición: copia y luego borra el original
        fs.cpSync(src, dest, { recursive: true })
        fs.rmSync(src, { recursive: true, force: true })
      }
    }
    return this._registerImported(opts.name, folderName, opts.ramMb, opts.createdBy)
  }

  // Importa un .zip ya subido (lo extrae y aplana una carpeta raíz única)
  async importZip(opts: {
    name: string; zipPath: string; ramMb?: number; createdBy?: number
  }): Promise<InstanceRow> {
    const folderName = this._folderName(opts.name)
    const dest = path.join(MC_CONFIG.serversDir, folderName)
    // unzip/tar (zip64, Deflate64, .tar.gz…) y sin enlaces simbólicos
    const tmp = await extractToTemp(MC_CONFIG.serversDir, opts.zipPath)
    try {
      // Si todo viene dentro de una sola carpeta, se usa su contenido
      const items = fs.readdirSync(tmp)
      const root = items.length === 1 && fs.statSync(path.join(tmp, items[0])).isDirectory() ? path.join(tmp, items[0]) : tmp
      fs.renameSync(root, dest)
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
    return this._registerImported(opts.name, folderName, opts.ramMb, opts.createdBy)
  }

  // ── Modpacks de Modrinth / CurseForge (servidor nuevo) ──
  // Corre en segundo plano: puede bajar cientos de mods. Uno a la vez.
  private packJobs = new Map<string, ModpackJob>()

  getModpackJob(id: string): ModpackJob | null {
    return this.packJobs.get(id) ?? null
  }

  startModpackInstall(opts: {
    source: PackSource; projectId: string; versionId: string; name: string; ramMb?: number; createdBy?: number
  }): ModpackJob {
    if ([...this.packJobs.values()].some((j) => j.status === 'running')) {
      throw Object.assign(new Error('Ya se está instalando un modpack; espera a que termine'), { statusCode: 409 })
    }
    // Los trabajos viejos se olvidan (solo interesa el último rato)
    for (const [k, j] of this.packJobs) if (j.status !== 'running' && Date.now() - j.updatedAt > 3_600_000) this.packJobs.delete(k)

    const folderName = this._folderName(opts.name)
    const dir = path.join(MC_CONFIG.serversDir, folderName)
    const job: ModpackJob = {
      id: crypto.randomUUID(), source: opts.source, name: opts.name, status: 'running',
      step: 'Preparando', done: 0, total: 0, notes: [], instanceId: null, message: null, updatedAt: Date.now(),
    }
    this.packJobs.set(job.id, job)

    void (async () => {
      try {
        const r = await installPack(opts.source, opts.projectId, opts.versionId, dir, MC_CONFIG.javaExecutable, (p) => {
          Object.assign(job, p, { updatedAt: Date.now() })
        })
        job.step = 'Registrando el servidor'
        const row = await this._registerImported(opts.name, folderName, opts.ramMb, opts.createdBy)
        // Lo que dice el pack manda sobre lo que se adivina de los archivos
        const desc = [`Modpack ${r.title} (${r.version})`, ...r.notes].join(' · ').slice(0, 1000)
        await this.db.query(
          `UPDATE minecraft_instances
           SET description = $1,
               version = CASE WHEN $2::text IS NOT NULL THEN $2 ELSE version END,
               software = CASE WHEN $3::text IS NOT NULL AND $3 <> 'vanilla' THEN $3 ELSE software END
           WHERE id = $4`,
          [desc, r.spec?.mc ?? null, r.spec?.loader ?? null, row.id],
        )
        Object.assign(job, { status: 'done', step: 'Listo', instanceId: row.id, notes: r.notes, updatedAt: Date.now() })
      } catch (err) {
        fs.rmSync(dir, { recursive: true, force: true })
        Object.assign(job, { status: 'error', message: errMsg(err), updatedAt: Date.now() })
      }
    })()
    return job
  }

  private _folderName(name: string): string {
    return (name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'server')
      + '-' + Date.now()
  }

  private async _registerImported(
    name: string, folderName: string, ramMb?: number, createdBy?: number,
  ): Promise<InstanceRow> {
    const dir = path.join(MC_CONFIG.serversDir, folderName)
    const layout = detectServerLayout(dir)
    const port = await this._nextAvailablePort()

    // Respeta el server.properties del pack, solo cambia el puerto
    const props: Record<string, string> = {}
    try {
      for (const line of fs.readFileSync(path.join(dir, 'server.properties'), 'utf8').split('\n')) {
        const t = line.trim()
        if (!t || t.startsWith('#')) continue
        const i = t.indexOf('=')
        if (i > 0) props[t.slice(0, i).trim()] = t.slice(i + 1).trim()
      }
    } catch { /* el pack no trae server.properties */ }
    const properties: Record<string, unknown> = Object.keys(props).length
      ? { ...props, 'server-port': port }
      : { ...MC_CONFIG.defaultProperties, 'server-port': port }
    this._writeServerProperties(dir, properties)

    const { rows } = await this.db.query<InstanceRow>(
      `INSERT INTO minecraft_instances
        (name, description, software, version, edition, port, allocated_port, ram_mb, folder_name,
         properties, created_by, launch_type, launch_target, loader_version, source)
       VALUES ($1, $2, $3, $4, 'java', $5, $5, $6, $7, $8, $9, $10, $11, $12, 'import')
       RETURNING *`,
      [
        name,
        layout.notes.join(' · ') || null,
        layout.loader,
        layout.mcVersion || 'desconocida',
        port,
        ramMb || 4096,
        folderName,
        JSON.stringify(properties),
        createdBy || null,
        layout.launchType || 'jar',
        layout.launchTarget,
        layout.loaderVersion,
      ],
    )
    const row = rows[0]
    this._track(row.id, folderName)
    return row
  }

  async stopInstance(id: number): Promise<void> {
    this.crashGuard.reset(id)
    const instance = this.getInstance_mem(id)
    await instance.stop()
    await this.db.query(
      "UPDATE minecraft_instances SET last_status = 'offline' WHERE id = $1",
      [id]
    )
  }

  async restartInstance(id: number): Promise<void> {
    const instance = this.getInstance_mem(id)
    await this.stopInstance(id)
    // Espera a que el proceso termine de verdad antes de volver a encender
    await instance.waitForStatus('offline', MC_CONFIG.stopTimeoutMs + 15_000)
    await this.startInstance(id)
  }

  // ── Acceso en memoria ─────────────────────────────────

  // Estado en memoria de todas las instancias (para el monitor)
  /** PID del proceso (para medir CPU y RAM) */
  pidOf(id: number): number | null { return this.instances.get(id)?.pid ?? null }

  memStats(): { id: number; status: InstanceStatus; players: number }[] {
    return [...this.instances.entries()].map(([id, i]) => ({ id, status: i.status, players: i.playerCount }))
  }

  getInstance_mem(id: number): MinecraftInstance {
    const instance = this.instances.get(id)
    if (!instance) throw new Error(`Instancia ${id} no encontrada en memoria`)
    return instance
  }

  // ── Descarga de JARs (minecraft/jars.ts) ──────────────

  getDownloadProgress(software: string, version: string) {
    return this.jars.progress(software, version)
  }

  downloadJar(software: string, version: string): Promise<string> {
    return this.jars.download(software, version)
  }

  // ── Privados ──────────────────────────────────────────

  // Devuelve el primer puerto TCP libre desde MC_CONFIG.basePort.
  // Combina: (1) los puertos reservados en la DB, (2) los puertos
  // realmente en uso/escucha en el host (via /proc/net/tcp) para no
  // chocar con servicios que no estén registrados en el panel.
  private async _nextAvailablePort(): Promise<number> {
    const base = MC_CONFIG.basePort
    const port = pickFreePort(base, MC_CONFIG.portScanLimit, await this._dbReservedPorts(), hostListeningPorts())
    if (port !== null) return port
    throw Object.assign(new Error(
      `No quedan puertos libres entre ${base} y ${base + MC_CONFIG.portScanLimit - 1}: borra un servidor que no uses ` +
      'o amplía el rango (MC_PORT_SCAN_LIMIT) y ábrelo también en el router',
    ), { statusCode: 409 })
  }

  // Puerto que de verdad usará el servidor (server.properties manda)
  configuredPort(row: Pick<InstanceRow, 'folder_name' | 'allocated_port' | 'port'>): number {
    try {
      const props = fs.readFileSync(path.join(MC_CONFIG.serversDir, row.folder_name, 'server.properties'), 'utf8')
      const m = props.match(/^server-port\s*=\s*(\d+)\s*$/m)
      if (m) return Number(m[1])
    } catch { /* aún no existe: se crea al arrancar */ }
    return row.allocated_port ?? row.port
  }

  // Para el enrutador: a qué servidor va un dominio
  async routeFor(host: string): Promise<{ port: number; name: string; online: boolean } | null> {
    const base = MC_CONFIG.domain.toLowerCase()
    if (!host.endsWith('.' + base)) return null
    const sub = host.slice(0, -(base.length + 1))
    const { rows } = await this.db.query<InstanceRow>(
      'SELECT * FROM minecraft_instances WHERE lower(subdomain) = $1 AND dns_created = true LIMIT 1', [sub])
    const row = rows[0]
    if (!row) return null
    return { port: this.configuredPort(row), name: row.name, online: this.instances.get(row.id)?.status === 'online' }
  }

  // Servidores con dominio publicado (para rehacer sus SRV)
  async publishedInstances(): Promise<InstanceRow[]> {
    const { rows } = await this.db.query<InstanceRow>(
      'SELECT * FROM minecraft_instances WHERE subdomain IS NOT NULL AND dns_created = true ORDER BY id')
    return rows
  }

  private async _assertPortFree(row: InstanceRow): Promise<void> {
    const port = this.configuredPort(row)
    if (this.routerPort === port) {
      throw Object.assign(
        new Error(`No se puede encender: el puerto ${port} es del enrutador por dominio. Cambia el puerto del servidor en Configuración.`),
        { statusCode: 409 },
      )
    }
    if (!hostListeningPorts().has(port)) return
    const { rows } = await this.db.query<InstanceRow>('SELECT * FROM minecraft_instances WHERE id <> $1', [row.id])
    const other = rows.find((o) => this.instances.get(o.id)?.isRunning && this.configuredPort(o) === port)
    const who = other
      ? `lo está usando el servidor "${other.name}"`
      : 'lo está usando otro programa (puede ser un servidor de Minecraft que quedó encendido de antes: revisa con "ss -ltnp | grep ' + port + '")'
    throw Object.assign(
      new Error(`No se puede encender: el puerto ${port} ${who}. Cambia el puerto en Configuración o apaga lo que lo usa.`),
      { statusCode: 409 },
    )
  }

  // Al crear con un puerto elegido a mano, que no choque con otro
  async assertPortAvailable(port: number): Promise<void> {
    if (port < 1024 || port > 65535) throw Object.assign(new Error('El puerto debe estar entre 1024 y 65535'), { statusCode: 400 })
    const reserved = await this._dbReservedPorts()
    if (reserved.has(port) || hostListeningPorts().has(port)) {
      throw Object.assign(new Error(`El puerto ${port} ya está en uso: deja el campo vacío y el panel elige uno libre`), { statusCode: 409 })
    }
  }

  private async _dbReservedPorts(): Promise<Set<number>> {
    // Se reserva tanto el puerto asignado como el de server.properties
    // (se puede cambiar a mano en Configuración)
    const { rows } = await this.db.query<InstanceRow>('SELECT * FROM minecraft_instances')
    const set = new Set<number>()
    for (const r of rows) {
      if (r.allocated_port != null) set.add(r.allocated_port)
      set.add(this.configuredPort(r))
    }
    if (this.routerPort !== null) set.add(this.routerPort)
    return set
  }


  private _writeServerProperties(dir: string, props: Record<string, unknown>): void {
    const lines = [
      '#Minecraft server properties',
      '#Generated by ServerOS Dashboard',
      '',
      ...Object.entries(props).map(([k, v]) => `${k}=${v}`),
    ]
    fs.writeFileSync(path.join(dir, 'server.properties'), lines.join('\n'))
  }
}

// Tamaño aproximado de una carpeta en MB (du es mucho más rápido que recorrerla en JS)
function dirSizeMb(dir: string): number | null {
  try {
    const out = execFileSync('du', ['-sm', dir], { encoding: 'utf8', timeout: 15_000 })
    return parseInt(out.split(/\s/)[0], 10) || 0
  } catch {
    return null
  }
}

// Destino que entrega TCPShield para el CNAME (p. ej. "abc123.tcpshield.com").
// Se acepta cualquier nombre DNS válido fuera de nuestro propio dominio.
export function normalizeProxyTarget(input: string): string {
  const t = String(input ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/:].*$/, '').replace(/\.$/, '')
  const label = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/
  const parts = t.split('.')
  if (!t || t.length > 253 || parts.length < 2 || !parts.every((p) => label.test(p)) || /^\d+$/.test(parts[parts.length - 1])) {
    throw Object.assign(new Error('Escribe el destino del CNAME que te da TCPShield (algo como abc123.tcpshield.com)'), { statusCode: 400 })
  }
  const own = MC_CONFIG.domain.toLowerCase()
  if (t === own || t.endsWith('.' + own)) {
    throw Object.assign(new Error('El destino tiene que ser el de TCPShield, no un nombre de tu propio dominio'), { statusCode: 400 })
  }
  return t
}
