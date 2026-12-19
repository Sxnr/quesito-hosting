// =========================================================
// DDNS — Mantiene los subdominios de Minecraft apuntando a la
// IP pública del host aunque el proveedor (ej. Movistar) la cambie.
// ---------------------------------------------------------
// Cada MC_DDNS_INTERVAL_MIN minutos:
//   1. Detecta la IP pública actual.
//   2. Si cambió respecto a la última conocida, actualiza el registro A
//      de cada instancia con dominio publicado (+ MC_BASE_RECORD).
// Solo actúa en MC_NETWORK_MODE=public_ip y con Cloudflare configurado.
// =========================================================

import type { Pool } from 'pg'
import { MC_CONFIG } from '../config/minecraft'
import { cloudflareService } from './cloudflare'

export interface DdnsStatus {
  enabled: boolean
  mode: 'public_ip' | 'tunnel'
  ip: string | null
  lastCheck: string | null
  lastChange: string | null
  error: string | null
}

type Logger = { info: (msg: string) => void; error: (msg: string) => void }

export class DdnsService {
  private timer: NodeJS.Timeout | null = null
  private running = false
  private status: DdnsStatus = {
    enabled: false,
    mode: MC_CONFIG.networkMode,
    ip: null,
    lastCheck: null,
    lastChange: null,
    error: null,
  }

  constructor(private db: Pool, private log: Logger) {}

  start(): void {
    const enabled = MC_CONFIG.networkMode === 'public_ip'
      && cloudflareService.isConfigured()
      && MC_CONFIG.ddnsIntervalMin > 0
    this.status.enabled = enabled
    if (!enabled) {
      this.log.info('DDNS desactivado (requiere MC_NETWORK_MODE=public_ip y Cloudflare configurado)')
      return
    }
    void this.check()
    this.timer = setInterval(() => void this.check(), MC_CONFIG.ddnsIntervalMin * 60_000)
    this.timer.unref()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  getStatus(): DdnsStatus {
    return { ...this.status }
  }

  // Revisión inmediata (también la usa el botón "Revisar ahora")
  async check(): Promise<DdnsStatus> {
    if (this.running) return this.getStatus()
    this.running = true
    try {
      const ip = await cloudflareService.getPublicIp()
      this.status.lastCheck = new Date().toISOString()

      const fqdns = await this.managedFqdns()
      const webs = await this.webFqdns()
      const home = webs.length ? await cloudflareService.getHomeIp() : ip
      let changed = 0
      // Sitios web: van a la casa con la nube naranja (no por el relay)
      for (const fqdn of webs) {
        const current = await cloudflareService.getARecord(fqdn)
        if (current !== home) {
          await cloudflareService.setARecord(fqdn, home, true)
          changed++
        }
      }
      for (const fqdn of fqdns) {
        // Se compara contra Cloudflare (no solo en memoria) para corregir
        // también registros que quedaron mal tras un reinicio del backend.
        const current = await cloudflareService.getARecord(fqdn)
        if (current !== ip) {
          await cloudflareService.setARecord(fqdn, ip)
          changed++
        }
      }

      if (this.status.ip && this.status.ip !== ip) {
        this.log.info(`DDNS: la IP pública cambió ${this.status.ip} → ${ip}`)
      }
      if (changed > 0) {
        this.status.lastChange = new Date().toISOString()
        this.log.info(`DDNS: ${changed} registro(s) actualizados a ${ip}`)
      }
      this.status.ip = ip
      this.status.error = null
    } catch (err) {
      this.status.error = (err as Error).message
      this.log.error(`DDNS: ${this.status.error}`)
    } finally {
      this.running = false
    }
    return this.getStatus()
  }

  private async webFqdns(): Promise<string[]> {
    try {
      const { rows } = await this.db.query<{ subdomain: string }>(
        'SELECT subdomain FROM web_sites WHERE dns_created = true AND subdomain IS NOT NULL')
      return rows.map((r) => `${r.subdomain}.${MC_CONFIG.domain}`)
    } catch { return [] }   // antes de la migración 013
  }

  private async managedFqdns(): Promise<string[]> {
    const { rows } = await this.db.query<{ subdomain: string }>(
      `SELECT subdomain FROM minecraft_instances
        WHERE dns_created = true AND subdomain IS NOT NULL AND tcpshield_target IS NULL
       UNION
       SELECT subdomain FROM terraria_instances
        WHERE dns_created = true AND subdomain IS NOT NULL
       UNION
       SELECT subdomain FROM teamspeak_instances
        WHERE dns_created = true AND subdomain IS NOT NULL`,
    )
    const list = rows.map((r) => `${r.subdomain}.${MC_CONFIG.domain}`)
    if (MC_CONFIG.baseRecord) list.push(`${MC_CONFIG.baseRecord}.${MC_CONFIG.domain}`)
    return list
  }
}
