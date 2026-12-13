// =========================================================
// TERRARIA MANAGER — Crea, instala y gestiona servidores de
// Terraria (Vanilla oficial o TShock).
// ---------------------------------------------------------
// Carpeta de cada servidor:
//   <serversDir>/<folder>/server/        binarios (copiados de la descarga)
//   <serversDir>/<folder>/worlds/        mundos .wld
//   <serversDir>/<folder>/tshock/        config y logs de TShock
//   <serversDir>/<folder>/serverconfig.txt  (lo genera el panel al arrancar)
// =========================================================

import { removeLogs } from '../utils/diskLog'
import { syncToServer as syncPlugins } from './plugins'
import fs from 'fs'
import { CrashGuard } from '../utils/crashGuard'
import { MC_CONFIG } from '../config/minecraft'
import path from 'path'
import axios from 'axios'
import AdmZip from 'adm-zip'
import { spawn } from 'child_process'
import type { Pool } from 'pg'
import { TR_CONFIG, type TerrariaFlavor } from '../config/terraria'
import { TerrariaInstance } from './TerrariaInstance'
import { hostListeningPorts } from '../utils/ports'
import { isInside } from '../utils/safePath'
import { cloudflareService, normalizeSubdomain } from '../services/cloudflare'

export interface TerrariaRow {
  id: number
  name: string
  description: string | null
  flavor: TerrariaFlavor
  version: string
  port: number
  max_players: number
  password: string | null
  world_name: string
  world_size: number
  difficulty: number
  seed: string | null
  motd: string | null
  folder_name: string
  subdomain: string | null
  dns_created: boolean
  public_listed: boolean
  auto_restart: boolean
  installed: boolean
  last_status: string
  created_at: string
}

export interface TerrariaVersion {
  id: string          // 1462 | v5.2.4
  label: string       // "1.4.6.2" | "TShock 5.2.4 (Terraria 1.4.4.9)"
  terraria: string    // versión de Terraria que necesita el cliente
  url: string
}

const UA = 'QuesitoHosting/0.3'
const bad = (m: string, statusCode = 400) => Object.assign(new Error(m), { statusCode })

// "1462" → "1.4.6.2"
const vanillaLabel = (v: string) => v.split('').join('.')

// Nombre de archivo seguro para el mundo
export const worldFileName = (name: string) =>
  (name.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'Mundo') + '.wld'

function findFile(dir: string, name: string, depth = 4): string | null {
  if (depth < 0) return null
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name)
    if (e.isFile() && e.name === name) return full
    if (e.isDirectory()) {
      const r = findFile(full, name, depth - 1)
      if (r) return r
    }
  }
  return null
}

function run(bin: string, args: string[], cwd: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { cwd, stdio: 'ignore' })
    p.on('error', reject)
    p.on('close', (c) => (c === 0 ? resolve() : reject(new Error(`${bin} terminó con código ${c}`))))
  })
}

export class TerrariaManager {
  private instances = new Map<number, TerrariaInstance>()
  private versionCache = new Map<TerrariaFlavor, { at: number; list: TerrariaVersion[] }>()
  public onCrash: (id: number, code: number | string | null) => void = () => {}
  public onAutoRestartGaveUp: (id: number, crashes: number, windowMin: number) => void = () => {}
  private crashGuard = new CrashGuard()

  constructor(private db: Pool) {}

  async init(): Promise<void> {
    fs.mkdirSync(TR_CONFIG.serversDir, { recursive: true })
    fs.mkdirSync(TR_CONFIG.cacheDir, { recursive: true })
    const { rows } = await this.db.query<TerrariaRow>('SELECT * FROM terraria_instances ORDER BY id')
    for (const r of rows) this.track(r.id)
    console.log(`✅ TerrariaManager: ${rows.length} servidores cargados`)
  }

  private track(id: number): TerrariaInstance {
    const inst = new TerrariaInstance(id)
    inst.on('status', (s: string) => {
      if (s === 'online' || s === 'offline') {
        this.db.query('UPDATE terraria_instances SET last_status = $1 WHERE id = $2', [s, id]).catch(() => {})
      }
    })
    inst.on('crash', (code: number | string | null) => {
      this.onCrash(id, code)
      void this.autoRestart(id, inst)
    })
    this.instances.set(id, inst)
    return inst
  }

  mem(id: number): TerrariaInstance {
    const i = this.instances.get(id)
    if (!i) throw bad('Servidor no encontrado', 404)
    return i
  }

  memStats() {
    return [...this.instances.entries()].map(([id, i]) => ({ id, status: i.status, players: i.playerCount }))
  }

  dir(row: Pick<TerrariaRow, 'folder_name'>) {
    return path.join(TR_CONFIG.serversDir, row.folder_name)
  }

  async get(id: number): Promise<TerrariaRow | null> {
    const { rows } = await this.db.query<TerrariaRow>('SELECT * FROM terraria_instances WHERE id = $1', [id])
    return rows[0] ?? null
  }

  async list() {
    const { rows } = await this.db.query<TerrariaRow>('SELECT * FROM terraria_instances ORDER BY id')
    return rows.map((r) => this.withRuntime(r))
  }

  withRuntime(r: TerrariaRow) {
    const i = this.instances.get(r.id)
    const fqdn = r.dns_created && r.subdomain ? `${r.subdomain}.${MC_CONFIG.domain}` : null
    return {
      ...r,
      password: undefined,
      has_password: !!r.password,
      status: i?.status ?? 'offline',
      players: i?.players ?? [],
      playerCount: i?.playerCount ?? 0,
      fqdn,
      address: `${fqdn ?? (MC_CONFIG.edgeIp || MC_CONFIG.publicIp || 'IP-del-servidor')}:${r.port}`,
    }
  }

  // ── Versiones disponibles ─────────────────────────────

  async versions(flavor: TerrariaFlavor): Promise<TerrariaVersion[]> {
    const c = this.versionCache.get(flavor)
    if (c && Date.now() - c.at < 10 * 60_000) return c.list
    let list: TerrariaVersion[] = []
    if (flavor === 'vanilla') {
      try {
        const r = await axios.get<string[]>(TR_CONFIG.vanillaListUrl, { timeout: 10_000, headers: { 'User-Agent': UA } })
        const ids = [...new Set((r.data ?? []).map((f) => f.match(/terraria-server-(\d+)\.zip/)?.[1]).filter(Boolean) as string[])]
        list = ids.map((id) => ({ id, label: vanillaLabel(id), terraria: vanillaLabel(id), url: TR_CONFIG.vanillaDownloadUrl(`terraria-server-${id}.zip`) }))
      } catch { /* terraria.org no respondió: se usa la lista de respaldo */ }
      if (!list.length) {
        list = ['1462', '1449'].map((id) => ({ id, label: vanillaLabel(id), terraria: vanillaLabel(id), url: TR_CONFIG.vanillaDownloadUrl(`terraria-server-${id}.zip`) }))
      }
    } else {
      try {
        const r = await axios.get<Array<{ tag_name: string; prerelease: boolean; assets: { name: string; browser_download_url: string }[] }>>(
          TR_CONFIG.tshockReleasesUrl, { timeout: 10_000, headers: { 'User-Agent': UA, Accept: 'application/vnd.github+json' } })
        for (const rel of r.data) {
          const asset = rel.assets.find((a) => /linux.*(amd64|x64)/i.test(a.name) && /\.zip$/i.test(a.name))
          if (!asset) continue
          const terraria = asset.name.match(/Terraria-([\d.]+)/i)?.[1] ?? '?'
          list.push({
            id: rel.tag_name,
            label: `TShock ${rel.tag_name.replace(/^v/, '')} (Terraria ${terraria})${rel.prerelease ? ' · beta' : ''}`,
            terraria,
            url: asset.browser_download_url,
          })
        }
      } catch { /* GitHub no alcanzable */ }
    }
    if (list.length) this.versionCache.set(flavor, { at: Date.now(), list })
    return list
  }

  // ── Crear / instalar ──────────────────────────────────

  async create(opts: {
    name: string; description?: string; flavor: TerrariaFlavor; version: string
    maxPlayers?: number; password?: string; worldName?: string; worldSize?: number
    difficulty?: number; seed?: string; motd?: string; createdBy?: number
  }): Promise<TerrariaRow> {
    const name = opts.name?.trim().slice(0, 100)
    if (!name) throw bad('Falta el nombre')
    if (!['vanilla', 'tshock'].includes(opts.flavor)) throw bad('Tipo de servidor no válido')
    const versions = await this.versions(opts.flavor)
    const version = versions.find((v) => v.id === opts.version)
    if (!version) throw bad('Versión no disponible')

    const port = await this.nextPort()
    const folder = (name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'terraria') + '-' + Date.now()
    const { rows } = await this.db.query<TerrariaRow>(
      `INSERT INTO terraria_instances
         (name, description, flavor, version, port, max_players, password, world_name, world_size,
          difficulty, seed, motd, folder_name, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
      [
        name, opts.description?.trim() || null, opts.flavor, version.id, port,
        clamp(opts.maxPlayers ?? 8, 1, 255), opts.password?.trim() || null,
        (opts.worldName?.trim() || name).slice(0, 100), clamp(opts.worldSize ?? 2, 1, 3),
        clamp(opts.difficulty ?? 0, 0, 3), opts.seed?.trim() || null,
        opts.motd?.trim() || null, folder, opts.createdBy ?? null,
      ],
    )
    const row = rows[0]
    fs.mkdirSync(path.join(this.dir(row), 'worlds'), { recursive: true })
    const inst = this.track(row.id)
    void this.install(row, version).catch((err) => inst.log(`[Panel] Falló la instalación: ${err.message}`, 'ERROR'))
    return row
  }

  // Descarga (o usa la caché) y copia los binarios a <folder>/server
  async install(row: TerrariaRow, version?: TerrariaVersion): Promise<void> {
    const inst = this.mem(row.id)
    if (inst.isRunning) throw bad('Apaga el servidor antes de reinstalar')
    inst.setInstalling(true)
    try {
      const v = version ?? (await this.versions(row.flavor)).find((x) => x.id === row.version)
      if (!v) throw new Error(`No se encontró la descarga de ${row.flavor} ${row.version}`)

      const zipPath = path.join(TR_CONFIG.cacheDir, `${row.flavor}-${v.id}.zip`)
      if (!fs.existsSync(zipPath)) {
        inst.log(`[Panel] Descargando ${v.label}...`)
        await this.download(v.url, zipPath, (pct) => inst.log(`[Panel] Descarga: ${pct}%`))
      }

      const tmp = path.join(TR_CONFIG.cacheDir, `_extract-${row.id}-${Date.now()}`)
      fs.mkdirSync(tmp, { recursive: true })
      try {
        inst.log('[Panel] Descomprimiendo...')
        new AdmZip(zipPath).extractAllTo(tmp, true)
        let srcDir: string
        let exe: string
        if (row.flavor === 'vanilla') {
          // El zip trae <ver>/Linux/TerrariaServer.bin.x86_64
          const bin = findFile(tmp, 'TerrariaServer.bin.x86_64')
          if (!bin) throw new Error('El zip no trae el servidor de Linux')
          srcDir = path.dirname(bin)
          exe = 'TerrariaServer.bin.x86_64'
        } else {
          // Las versiones nuevas de TShock traen un .tar dentro del zip
          const tar = fs.readdirSync(tmp).find((f) => f.endsWith('.tar'))
          if (tar) await run('tar', ['-xf', tar], tmp)
          const bin = findFile(tmp, 'TShock.Server')
          if (!bin) throw new Error('El zip de TShock no trae TShock.Server para Linux')
          srcDir = path.dirname(bin)
          exe = 'TShock.Server'
        }
        const dest = path.join(this.dir(row), 'server')
        fs.rmSync(dest, { recursive: true, force: true })
        fs.cpSync(srcDir, dest, { recursive: true })
        fs.chmodSync(path.join(dest, exe), 0o755)
      } finally {
        fs.rmSync(tmp, { recursive: true, force: true })
      }
      await this.db.query('UPDATE terraria_instances SET installed = TRUE WHERE id = $1', [row.id])
      inst.log('[Panel] Instalación lista. Ya puedes encender el servidor.')
    } catch (err) {
      // Si la descarga quedó a medias, no se reutiliza
      throw err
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
          if (pct >= last + 20) { last = pct; onPct(pct) }
        }
      })
      res.data.on('error', reject)
      out.on('error', reject)
      out.on('finish', () => resolve())
      res.data.pipe(out)
    }).catch((err) => { fs.rmSync(part, { force: true }); throw err })
    fs.renameSync(part, dest)
  }

  private async nextPort(): Promise<number> {
    const { rows } = await this.db.query<{ port: number }>('SELECT port FROM terraria_instances')
    const used = new Set(rows.map((r) => r.port))
    const listening = hostListeningPorts()
    for (let p = TR_CONFIG.basePort; p < TR_CONFIG.basePort + TR_CONFIG.portScanLimit; p++) {
      if (!used.has(p) && !listening.has(p)) return p
    }
    throw bad(`No quedan puertos libres entre ${TR_CONFIG.basePort} y ${TR_CONFIG.basePort + TR_CONFIG.portScanLimit - 1}`)
  }

  // ── Arrancar / apagar ─────────────────────────────────

  private writeConfig(row: TerrariaRow): string {
    const dir = this.dir(row)
    const worlds = path.join(dir, 'worlds')
    fs.mkdirSync(worlds, { recursive: true })
    const clean = (s: string | null) => (s ?? '').replace(/[\r\n]/g, ' ')
    const lines = [
      '# Generado por Quesito Hosting: los cambios se hacen desde el panel',
      `world=${path.join(worlds, worldFileName(row.world_name))}`,
      `autocreate=${row.world_size}`,
      `worldname=${clean(row.world_name)}`,
      `difficulty=${row.difficulty}`,
      `maxplayers=${row.max_players}`,
      `port=${row.port}`,
      `worldpath=${worlds}${path.sep}`,
      // Consola en inglés: el panel reconoce "has joined" / "Server started"
      'language=en-US',
      'upnp=0',
      'npcstream=60',
    ]
    if (row.password) lines.push(`password=${clean(row.password)}`)
    if (row.motd) lines.push(`motd=${clean(row.motd)}`)
    if (row.seed) lines.push(`seed=${clean(row.seed)}`)
    const file = path.join(dir, 'serverconfig.txt')
    fs.writeFileSync(file, lines.join('\n') + '\n')
    return file
  }

  // Reinicio automático tras una caída (si el servidor lo tiene activado)
  private async autoRestart(id: number, inst: TerrariaInstance): Promise<void> {
    const row = await this.get(id).catch(() => null)
    if (!row?.auto_restart) return
    const d = this.crashGuard.crashed(id)
    if (d.action === 'give_up') {
      inst.log(`[Panel] Se cayó ${d.crashes} veces en ${d.windowMin} min: se deja apagado. Revisa la consola.`, 'ERROR')
      this.onAutoRestartGaveUp(id, d.crashes, d.windowMin)
      return
    }
    inst.log(`[Panel] El servidor se cayó: se vuelve a encender en ${Math.round(d.delayMs / 1000)} s (intento ${d.attempt}/${d.max})`, 'WARN')
    this.crashGuard.schedule(id, d.delayMs, () => {
      this.start(id, { auto: true }).catch((err) =>
        inst.log(`[Panel] No se pudo reiniciar solo: ${(err as Error).message}`, 'ERROR'),
      )
    })
  }

  async start(id: number, opts: { auto?: boolean } = {}): Promise<void> {
    if (!opts.auto) this.crashGuard.reset(id)
    const row = await this.get(id)
    if (!row) throw bad('Servidor no encontrado', 404)
    const inst = this.mem(id)
    if (inst.status === 'installing') throw bad('Todavía se está instalando')
    if (!row.installed) throw bad('El servidor no está instalado (usa "Reinstalar")')
    const running = [...this.instances.values()].filter((i) => i.isRunning).length
    if (running >= TR_CONFIG.maxRunning) throw bad(`Máximo ${TR_CONFIG.maxRunning} servidores de Terraria encendidos a la vez`)

    const dir = this.dir(row)
    const cfg = this.writeConfig(row)
    const serverDir = path.join(dir, 'server')
    if (row.flavor === 'vanilla') {
      inst.start({
        bin: path.join(serverDir, 'TerrariaServer.bin.x86_64'),
        args: ['-config', cfg],
        cwd: dir,
        flavor: 'vanilla',
      })
    } else {
      const ts = path.join(dir, 'tshock')
      fs.mkdirSync(path.join(ts, 'logs'), { recursive: true })
      const n = syncPlugins(dir)
      if (n) inst.log(`[Panel] ${n} plugin${n === 1 ? '' : 's'} del panel copiado${n === 1 ? '' : 's'} a ServerPlugins`)
      inst.start({
        bin: path.join(serverDir, 'TShock.Server'),
        args: [
          '-config', cfg,
          '-port', String(row.port),
          '-maxplayers', String(row.max_players),
          '-world', path.join(dir, 'worlds', worldFileName(row.world_name)),
          '-autocreate', String(row.world_size),
          '-worldname', row.world_name,
          '-configpath', ts,
          '-logpath', path.join(ts, 'logs'),
          '-crashdir', path.join(ts, 'crashes'),
        ],
        cwd: serverDir,
        flavor: 'tshock',
        env: { DOTNET_SYSTEM_GLOBALIZATION_INVARIANT: '1' },
      })
    }
  }

  async stop(id: number): Promise<void> {
    this.crashGuard.reset(id)
    await this.mem(id).stop()
  }

  async restart(id: number): Promise<void> {
    await this.stop(id)
    await this.start(id)
  }

  // ── Editar / borrar ───────────────────────────────────

  async update(id: number, p: Partial<{
    name: string; description: string | null; maxPlayers: number; password: string | null
    worldName: string; worldSize: number; difficulty: number; seed: string | null
    motd: string | null; publicListed: boolean; autoRestart: boolean
  }>): Promise<TerrariaRow> {
    const row = await this.get(id)
    if (!row) throw bad('Servidor no encontrado', 404)
    const v = {
      name: p.name !== undefined ? p.name.trim().slice(0, 100) || row.name : row.name,
      description: p.description !== undefined ? (p.description?.trim() || null) : row.description,
      max_players: p.maxPlayers !== undefined ? clamp(p.maxPlayers, 1, 255) : row.max_players,
      // password: undefined = no tocar, "" o null = quitar
      password: p.password !== undefined ? (p.password?.trim() || null) : row.password,
      world_name: p.worldName !== undefined ? p.worldName.trim().slice(0, 100) || row.world_name : row.world_name,
      world_size: p.worldSize !== undefined ? clamp(p.worldSize, 1, 3) : row.world_size,
      difficulty: p.difficulty !== undefined ? clamp(p.difficulty, 0, 3) : row.difficulty,
      seed: p.seed !== undefined ? (p.seed?.trim() || null) : row.seed,
      motd: p.motd !== undefined ? (p.motd?.trim() || null) : row.motd,
      public_listed: p.publicListed !== undefined ? !!p.publicListed : row.public_listed,
      auto_restart: p.autoRestart !== undefined ? !!p.autoRestart : row.auto_restart,
    }
    const { rows } = await this.db.query<TerrariaRow>(
      `UPDATE terraria_instances SET name=$1, description=$2, max_players=$3, password=$4, world_name=$5,
         world_size=$6, difficulty=$7, seed=$8, motd=$9, public_listed=$10, auto_restart=$11, updated_at=NOW()
       WHERE id=$12 RETURNING *`,
      [v.name, v.description, v.max_players, v.password, v.world_name, v.world_size, v.difficulty,
        v.seed, v.motd, v.public_listed, v.auto_restart, id],
    )
    return rows[0]
  }

  async remove(id: number): Promise<void> {
    this.crashGuard.reset(id)
    removeLogs('terraria', id)
    const row = await this.get(id)
    if (!row) return
    const inst = this.instances.get(id)
    if (inst?.isRunning) await inst.stop()
    if (row.subdomain && row.dns_created) {
      await cloudflareService.deleteDns(row.subdomain).catch((err) =>
        console.error(`No se pudieron borrar los DNS de ${row.subdomain}:`, (err as Error).message))
    }
    fs.rmSync(this.dir(row), { recursive: true, force: true })
    await this.db.query('DELETE FROM terraria_instances WHERE id = $1', [id])
    this.instances.delete(id)
  }

  // ── Mundos ────────────────────────────────────────────

  listWorlds(row: TerrariaRow) {
    const dir = path.join(this.dir(row), 'worlds')
    try {
      return fs.readdirSync(dir)
        .filter((f) => f.endsWith('.wld'))
        .map((f) => {
          const st = fs.statSync(path.join(dir, f))
          return { file: f, size: st.size, modified: st.mtime.toISOString(), active: f === worldFileName(row.world_name) }
        })
    } catch {
      return []
    }
  }

  worldPath(row: TerrariaRow, file: string): string {
    const dir = path.join(this.dir(row), 'worlds')
    const p = path.resolve(dir, path.basename(file))
    if (!isInside(dir, p) || !p.endsWith('.wld') || !fs.existsSync(p)) throw bad('Mundo no encontrado', 404)
    return p
  }

  // Sube un .wld y lo deja como mundo activo (el anterior queda como .bak)
  async importWorld(row: TerrariaRow, tmpFile: string, originalName: string): Promise<void> {
    if (this.mem(row.id).isRunning) throw bad('Apaga el servidor antes de cambiar el mundo')
    const buf = Buffer.alloc(8)
    const fd = fs.openSync(tmpFile, 'r')
    try { fs.readSync(fd, buf, 0, 8, 0) } finally { fs.closeSync(fd) }
    // Los .wld empiezan con la versión del formato (int32 little-endian, ~200-300)
    const fmt = buf.length >= 4 ? buf.readInt32LE(0) : 0
    if (fmt < 100 || fmt > 1000) throw bad('El archivo no parece un mundo de Terraria (.wld)')
    const worldName = path.basename(originalName, '.wld').replace(/[_-]+/g, ' ').trim().slice(0, 100) || row.world_name
    const dir = path.join(this.dir(row), 'worlds')
    fs.mkdirSync(dir, { recursive: true })
    const dest = path.join(dir, worldFileName(worldName))
    if (fs.existsSync(dest)) fs.renameSync(dest, `${dest}.${Date.now()}.bak`)
    fs.copyFileSync(tmpFile, dest)
    await this.db.query('UPDATE terraria_instances SET world_name = $1 WHERE id = $2', [worldName, row.id])
  }

  // ── Dominio ───────────────────────────────────────────

  async setSubdomain(id: number, input: string | null): Promise<TerrariaRow> {
    const row = await this.get(id)
    if (!row) throw bad('Servidor no encontrado', 404)
    if (!cloudflareService.isConfigured()) throw bad('Cloudflare no está configurado en el .env')

    if (!input) {
      if (row.subdomain && row.dns_created) await cloudflareService.deleteDns(row.subdomain)
      const { rows } = await this.db.query<TerrariaRow>(
        'UPDATE terraria_instances SET subdomain = NULL, dns_created = FALSE WHERE id = $1 RETURNING *', [id])
      return rows[0]
    }

    const sub = normalizeSubdomain(input)
    if (!sub || sub.length < 2) throw bad('Subdominio no válido')
    if (['www', 'dashboard', 'panel', 'api', 'mail', 'menu', MC_CONFIG.baseRecord].includes(sub)) throw bad('Ese subdominio está reservado')
    const taken = await this.db.query(
      `SELECT 1 FROM minecraft_instances WHERE subdomain = $1
       UNION SELECT 1 FROM terraria_instances WHERE subdomain = $1 AND id <> $2
       UNION SELECT 1 FROM teamspeak_instances WHERE subdomain = $1`, [sub, id])
    if (taken.rowCount) throw bad('Ese subdominio ya lo usa otro servidor')

    if (row.subdomain && row.subdomain !== sub && row.dns_created) await cloudflareService.deleteDns(row.subdomain)
    // Terraria no entiende registros SRV: basta un A (sin proxy) a la IP pública
    await cloudflareService.ensureARecord(sub)
    const { rows } = await this.db.query<TerrariaRow>(
      'UPDATE terraria_instances SET subdomain = $1, dns_created = TRUE WHERE id = $2 RETURNING *', [sub, id])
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
    await Promise.all([...this.instances.values()].map((i) => i.stop().catch(() => {})))
  }
}

function clamp(n: unknown, min: number, max: number) {
  const v = Math.round(Number(n))
  return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : min
}
