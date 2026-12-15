// =========================================================
// Enrutador por dominio — configuración y ciclo de vida
// ---------------------------------------------------------
// Se guarda en panel_state ("mc_router"). Al activarlo:
//   1. escucha en el puerto elegido (ej. 25565)
//   2. los SRV de todos los servidores con dominio pasan a ese puerto
// Al desactivarlo, los SRV vuelven al puerto propio de cada servidor.
// =========================================================

import type { Pool } from 'pg'
import type { MinecraftManager } from './MinecraftManager'
import { MinecraftRouter } from './router'
import { cloudflareService } from '../services/cloudflare'
import { hostListeningPorts } from '../utils/ports'

const KEY = 'mc_router'

export interface RouterSettings { enabled: boolean; port: number }
export interface RouterStatus extends RouterSettings {
  listening: boolean
  routed: number
  rejected: number
  dnsErrors: string[]
}

const bad = (m: string, code = 400) => Object.assign(new Error(m), { statusCode: code })

export class RouterService {
  private router: MinecraftRouter | null = null
  private settings: RouterSettings = { enabled: false, port: 25565 }
  private dnsErrors: string[] = []

  constructor(
    private db: Pool,
    private mc: MinecraftManager,
    private log: { info: (m: string) => void; error: (m: string) => void },
  ) {}

  async init(): Promise<void> {
    const { rows } = await this.db.query<{ value: string }>('SELECT value FROM panel_state WHERE key = $1', [KEY])
    if (rows[0]) {
      try { this.settings = { ...this.settings, ...JSON.parse(rows[0].value) } } catch { /* valor dañado */ }
    }
    if (this.settings.enabled) {
      try { await this.listen(this.settings.port) }
      catch (err) { this.log.error(`Enrutador de Minecraft: no pudo escuchar en ${this.settings.port}: ${(err as Error).message}`) }
    }
  }

  status(): RouterStatus {
    return {
      ...this.settings,
      listening: !!this.router?.listening,
      routed: this.router?.stats.routed ?? 0,
      rejected: this.router?.stats.rejected ?? 0,
      dnsErrors: this.dnsErrors,
    }
  }

  async update(next: RouterSettings): Promise<RouterStatus> {
    const port = Math.trunc(Number(next.port))
    if (!Number.isFinite(port) || port < 1024 || port > 65535) throw bad('El puerto debe estar entre 1024 y 65535')
    const enabled = !!next.enabled

    if (enabled) {
      // Ningún servidor de Minecraft puede usar ese puerto
      const clash = (await this.mc.listInstances()).find((r) => this.mc.configuredPort(r) === port)
      if (clash) {
        throw bad(`El puerto ${port} lo usa "${clash.name}". Cámbiale el puerto a ese servidor (Configuración → server-port) o elige otro para el enrutador.`, 409)
      }
      const same = this.router?.listening && this.router.port === port
      if (!same && hostListeningPorts().has(port)) throw bad(`El puerto ${port} ya lo usa otro programa en el equipo.`, 409)
      if (!same) { await this.close(); await this.listen(port) }
    } else {
      await this.close()
    }

    this.settings = { enabled, port }
    await this.db.query(
      `INSERT INTO panel_state (key, value) VALUES ($1, $2)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [KEY, JSON.stringify(this.settings)],
    )
    await this.republishSrv()
    return this.status()
  }

  async stop(): Promise<void> {
    await this.close()
  }

  private async listen(port: number): Promise<void> {
    const r = new MinecraftRouter({
      port,
      resolve: (host) => this.mc.routeFor(host),
      log: (m) => this.log.error(m),
    })
    await r.start()
    this.router = r
    this.mc.routerPort = port
    this.log.info(`🔀 Enrutador de Minecraft escuchando en ${port}`)
  }

  private async close(): Promise<void> {
    if (this.router) await this.router.stop()
    this.router = null
    this.mc.routerPort = null
  }

  // Los SRV de cada dominio apuntan al enrutador o al puerto propio
  private async republishSrv(): Promise<void> {
    this.dnsErrors = []
    let rows
    try { rows = await this.mc.publishedInstances() } catch { return }
    for (const row of rows) {
      try {
        await cloudflareService.ensureDns(row.subdomain!, this.mc.routerPort ?? this.mc.configuredPort(row))
      } catch (err) {
        this.dnsErrors.push(`${row.subdomain}: ${(err as Error).message}`)
      }
    }
  }
}
