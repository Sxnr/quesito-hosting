// =========================================================
// MINECRAFT MANAGER — Singleton que gestiona todas las
// instancias. Punto de entrada para el resto del backend.
// =========================================================

import { StatsService } from './stats'
import { removeLogs } from '../utils/diskLog'
import { CrashGuard } from '../utils/crashGuard'
import path from 'path'
import fs   from 'fs'
import axios from 'axios'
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

// Fill v3 (PaperMC) exige un User-Agent identificable
const PAPER_UA = 'CompletosHosting/0.2 (https://quesitohosting.shop)'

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
  tunnel_address?: string
  launch_type?:    'jar' | 'args' | 'install' | null
  launch_target?:  string | null
  java_path?:      string | null
  loader_version?: string | null
  source?:         string
  auto_restart?:   boolean
}


interface MojangVersion { id: string; type: string; url: string }
export interface ImportableFolder {
  name:   string
  path:   string
  sizeMb: number | null
  layout: ServerLayout
  java:   JavaRuntime | null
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

  private _track(id: number, folderName: string): MinecraftInstance {
    const instance = new MinecraftInstance(id, folderName)
    instance.on('crash', (code: number | string | null) => {
      this.db.query("UPDATE minecraft_instances SET last_status = 'offline' WHERE id = $1", [id]).catch(() => {})
      this.onCrash(id, code)
      void this._autoRestart(id, instance)
    })
    this.instances.set(id, instance)
    return instance
  }

  private db:               Pool
  private instances:        Map<number, MinecraftInstance> = new Map()
  private downloadProgress: Map<string, {
    percent: number
    status:  'downloading' | 'done' | 'error'
    message: string
  }> = new Map()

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
  }): Promise<InstanceRow> {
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

    const properties = {
      ...MC_CONFIG.defaultProperties,
      'server-port': port,
    }

    const { rows } = await this.db.query<InstanceRow>(
      `INSERT INTO minecraft_instances
        (name, description, software, version, edition, port, allocated_port, ram_mb, folder_name, properties, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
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
      ]
    )

    const row = rows[0]

    const instanceDir = path.join(MC_CONFIG.serversDir, folderName)
    fs.mkdirSync(instanceDir, { recursive: true })
    this._writeServerProperties(instanceDir, properties)

    this._track(row.id, folderName)

    return row
  }

  // ── Red y Dominio ─────────────────────────────────────

  // Datos de red de una instancia ya configurada
  async getNetworkInfo(id: number): Promise<{
    allocated_port: number
    subdomain: string | null
    dns_created: boolean
    fqdn: string | null
    srv: string | null
    connection: string | null
  } | null> {
    const row = await this.getInstance(id)
    if (!row) return null

    const base = MC_CONFIG.domain
    const fqdn = row.subdomain ? `${row.subdomain}.${base}` : null
    const port = row.allocated_port ?? row.port
    return {
      allocated_port: port,
      subdomain: row.subdomain,
      dns_created: row.dns_created,
      fqdn,
      srv: fqdn ? `_minecraft._tcp.${fqdn}` : null,
      connection: fqdn,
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
    const dns = await cloudflareService.ensureDns(subdomain, this.routerPort ?? allocatedPort)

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

    return {
      allocated_port: allocatedPort,
      subdomain,
      dns_created: true,
      fqdn: dns.fqdn,
      srv: dns.srv,
      connection: dns.connection,
    }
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
    removeLogs('minecraft', id)
    this.stats.forget(id)
    const instance = this.instances.get(id)
    if (instance?.isRunning) await instance.stop()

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
    tunnel_address:  string | null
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
        // Se mantiene el campo por compatibilidad con el frontend
        tunnel_address:  ipAddress,
        fqdn,
        // Dirección preferida para mostrar: el dominio cuando está
        // publicado (dns_created), de lo contrario IP pública:puerto.
        network_address: fqdn ?? ipAddress,
      }
    })
  }

  // Verifica que un archivo JAR sea un ZIP válido (no truncado/corrupto).
  // Un JAR/ZIP válido termina en la firma del End Of Central Directory:
  // bytes "PK\x05\x06" (magic 0x06054b50). Si el archivo quedó a medio
  // descargar, esa firma no está al final → devuelve false.
  private _isValidJar(filePath: string): boolean {
    try {
      const fd = fs.openSync(filePath, 'r')
      const size = fs.fstatSync(fd).size
      if (size < 22) { fs.closeSync(fd); return false }
      const tail = Buffer.alloc(22)
      fs.readSync(fd, tail, 0, 22, size - 22)
      fs.closeSync(fd)
      return tail.indexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06])) !== -1
    } catch {
      return false
    }
  }


  // Reinicio automático tras una caída (si el servidor lo tiene activado)
  private async _autoRestart(id: number, instance: MinecraftInstance): Promise<void> {
    const row = await this.getInstance(id).catch(() => null)
    if (!row?.auto_restart) return
    const d = this.crashGuard.crashed(id)
    if (d.action === 'give_up') {
      instance.log(`[Panel] Se cayó ${d.crashes} veces en ${d.windowMin} min: se deja apagado. Revisa la consola.`, 'ERROR')
      this.onAutoRestartGaveUp(id, d.crashes, d.windowMin)
      return
    }
    instance.log(`[Panel] El servidor se cayó: se vuelve a encender en ${Math.round(d.delayMs / 1000)} s (intento ${d.attempt}/${d.max})`, 'WARN')
    this.crashGuard.schedule(id, d.delayMs, () => {
      this.startInstance(id, { auto: true }).catch((err) =>
        instance.log(`[Panel] No se pudo reiniciar solo: ${(err as Error).message}`, 'ERROR'),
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

    // Limpia jars corruptos/incompletos para no reutilizarlos: si el de la
    // instancia está dañado, se re-copiará desde el cache; si el del cache
    // está dañado, se re-descargará abajo.
    if (fs.existsSync(jarInInstance) && !this._isValidJar(jarInInstance)) {
      fs.unlinkSync(jarInInstance)
    }
    if (fs.existsSync(jarInCache) && !this._isValidJar(jarInCache)) {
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

    await instance.start({
      jarFile,
      ramMb:     row.ram_mb,
      javaFlags: row.java_flags || '',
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
  memStats(): { id: number; status: InstanceStatus; players: number }[] {
    return [...this.instances.entries()].map(([id, i]) => ({ id, status: i.status, players: i.playerCount }))
  }

  getInstance_mem(id: number): MinecraftInstance {
    const instance = this.instances.get(id)
    if (!instance) throw new Error(`Instancia ${id} no encontrada en memoria`)
    return instance
  }

  // ── Progreso de descarga ──────────────────────────────

  getDownloadProgress(software: string, version: string) {
    return this.downloadProgress.get(`${software}-${version}`) ?? null
  }

  // ── Descarga de JARs ──────────────────────────────────

  async downloadJar(software: string, version: string): Promise<string> {
    const key      = `${software}-${version}`
    const destDir  = path.join(MC_CONFIG.jarsDir, software)
    const destPath = path.join(destDir, `${version}.jar`)

    if (fs.existsSync(destPath)) {
      this.downloadProgress.set(key, { percent: 100, status: 'done', message: 'JAR ya disponible en caché' })
      // Si el archivo existente está corrupto/incompleto, no reutilizarlo:
      // hay que descargarlo de nuevo (evita el bucle de "JAR inválido").
      if (this._isValidJar(destPath)) return destPath
      fs.unlinkSync(destPath)
    }

    fs.mkdirSync(destDir, { recursive: true })
    this.downloadProgress.set(key, { percent: 0, status: 'downloading', message: 'Obteniendo URL de descarga...' })

    try {
      const url = await this._getDownloadUrl(software, version)
      this.downloadProgress.set(key, { percent: 5, status: 'downloading', message: `Descargando ${software} ${version}...` })

      const response = await axios.get(url, {
        responseType: 'stream',
        timeout:      180_000,
        headers:      { 'User-Agent': PAPER_UA },
      })

      const totalLength = parseInt(String(response.headers['content-length'] ?? '0'), 10)
      let downloaded = 0

      await new Promise<void>((resolve, reject) => {
        const writer = fs.createWriteStream(destPath)

        response.data.on('data', (chunk: Buffer) => {
          downloaded += chunk.length
          if (totalLength > 0) {
            const percent = Math.round((downloaded / totalLength) * 95) + 5
            this.downloadProgress.set(key, {
              percent,
              status:  'downloading',
              message: `Descargando... ${formatBytes(downloaded)} / ${formatBytes(totalLength)}`,
            })
          }
        })

        response.data.pipe(writer)
        writer.on('finish', resolve)
        writer.on('error',  reject)
      })

      // Valida que lo descargado sea un ZIP/JAR íntegro (no truncado).
      // Si falla la validación, se borra y se lanza un error claro para que
      // el siguiente intento vuelva a descargarlo.
      if (!this._isValidJar(destPath)) {
        fs.unlinkSync(destPath)
        throw new Error('JAR descargado incompleto o corrupto')
      }

      this.downloadProgress.set(key, { percent: 100, status: 'done', message: '¡JAR descargado correctamente!' })
      return destPath

    } catch (err) {
      if (fs.existsSync(destPath)) fs.unlinkSync(destPath)
      this.downloadProgress.set(key, { percent: 0, status: 'error', message: errMsg(err) })
      throw err
    }
  }

  // ── Privados ──────────────────────────────────────────

  // Devuelve el primer puerto TCP libre desde MC_CONFIG.basePort.
  // Combina: (1) los puertos reservados en la DB, (2) los puertos
  // realmente en uso/escucha en el host (via /proc/net/tcp) para no
  // chocar con servicios que no estén registrados en el panel.
  private async _nextAvailablePort(): Promise<number> {
    const reserved = await this._dbReservedPorts()
    const listening = this._hostListeningPorts()
    const base = MC_CONFIG.basePort
    const limit = base + MC_CONFIG.portScanLimit

    for (let p = base; p < limit; p++) {
      if (reserved.has(p) || listening.has(p)) continue
      return p
    }
    throw new Error(
      `No se encontró un puerto libre entre ${base} y ${limit}`,
    )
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
    if (!this._hostListeningPorts().has(port)) return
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
    if (reserved.has(port) || this._hostListeningPorts().has(port)) {
      throw Object.assign(new Error(`El puerto ${port} ya está en uso: deja el campo vacío y el panel elige uno libre`), { statusCode: 409 })
    }
  }

  private async _dbReservedPorts(): Promise<Set<number>> {
    const { rows } = await this.db.query<{ allocated_port: number | null }>(
      'SELECT allocated_port FROM minecraft_instances',
    )
    const set = new Set<number>()
    for (const r of rows) {
      if (r.allocated_port != null) set.add(r.allocated_port)
    }
    if (this.routerPort !== null) set.add(this.routerPort)
    return set
  }

  // Lee /proc/net/tcp (y tcp6) para obtener los puertos en estado
  // LISTEN (0A) del namespace de red. Devuelve el puerto local decimal.
  private _hostListeningPorts(): Set<number> {
    const set = new Set<number>()
    for (const file of ['/proc/net/tcp', '/proc/net/tcp6']) {
      try {
        const content = fs.readFileSync(file, 'utf8')
        for (const line of content.split('\n').slice(1)) {
          const parts = line.trim().split(/\s+/)
          if (parts.length < 4) continue
          const state = parts[3]
          if (state !== '0A') continue // solo LISTEN
          const local = parts[1]       // "ADDR:HEXPORT"
          const hexPort = local.split(':').pop()
          if (!hexPort) continue
          const port = parseInt(hexPort, 16)
          if (!Number.isNaN(port)) set.add(port)
        }
      } catch {
        // /proc no disponible (no-Linux o restricciones); fallback a netstat
        try {
          const out = execSync(
            'netstat -tln 2>/dev/null || ss -tln 2>/dev/null',
            { encoding: 'utf-8', timeout: 10_000 },
          )
          for (const line of out.split('\n')) {
            const m = line.match(/:(\d+)\s+\S+\s+LISTEN/)
            if (m) set.add(parseInt(m[1], 10))
          }
        } catch {
          /* sin datos de red: confiamos solo en la DB */
        }
      }
    }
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

  private async _getDownloadUrl(software: string, version: string): Promise<string> {
    switch (software) {
      case 'vanilla': {
        const manifest = await axios.get('https://launchermeta.mojang.com/mc/game/version_manifest.json')
        const ver = (manifest.data.versions as MojangVersion[]).find((v) => v.id === version)
        if (!ver) throw new Error(`Versión vanilla ${version} no encontrada`)
        const verMeta = await axios.get(ver.url)
        return verMeta.data.downloads.server.url
      }

      case 'paper': {
        const res = await axios.get(
          `https://fill.papermc.io/v3/projects/paper/versions/${version}/builds/latest`,
          { headers: { 'User-Agent': PAPER_UA } }
        )
        const url = res.data?.downloads?.["server:default"]?.url
        if (!url) throw new Error(`No se encontró el JAR para Paper ${version}`)
        return url
      }

      case 'purpur':
        return `https://api.purpurmc.org/v2/purpur/${version}/latest/download`

      case 'fabric': {
        const loaderRes       = await axios.get('https://meta.fabricmc.net/v2/versions/loader')
        const latestLoader    = loaderRes.data[0].version
        const installerRes    = await axios.get('https://meta.fabricmc.net/v2/versions/installer')
        const latestInstaller = installerRes.data[0].version
        return `https://meta.fabricmc.net/v2/versions/loader/${version}/${latestLoader}/${latestInstaller}/server/jar`
      }

      default:
        throw new Error(`Descarga automática no soportada para ${software}. Sube el JAR manualmente.`)
    }
  }
}

function formatBytes(b: number): string {
  if (b < 1024 ** 2) return `${(b / 1024).toFixed(0)} KB`
  return `${(b / 1024 ** 2).toFixed(1)} MB`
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
