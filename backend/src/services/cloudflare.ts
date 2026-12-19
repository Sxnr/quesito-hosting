// =========================================================
// CLOUDFLARE SERVICE — DNS SRV + CNAME y túnel cloudflared
// ---------------------------------------------------------
// Permite exponer instancias de Minecraft detrás de un
// subdominio amigable (ej. <sub>.quesitohosting.shop) sin que
// el jugador tenga que escribir el puerto:
//
//   _minecraft._tcp.<sub>.<domain>  SRV  ->  <sub>.<domain> : <allocated_port>
//   <sub>.<domain>                 A    ->  <IP pública del host> (sin proxy)
//
// Modo recomendado: MC_NETWORK_MODE=public_ip (IP pública + port
// forwarding en el router). El modo "tunnel" (CNAME al túnel) se conserva
// pero NO funciona con clientes de Minecraft sin Cloudflare Spectrum.
//
// Como el host normalmente NO tiene IP pública, el tráfico TCP
// llega por un túnel cloudflared saliente. El target del SRV
// resuelve al hostname público del túnel (CNAME proxied).
//
// Decisión por defecto (según CLOUDFLARE_TUNNEL_LOCAL_DOMAIN):
//  - Si el túnel gestiona el wildcard localmente, solo se crean
//    registros DNS (CNAME + SRV).
//  - En caso contrario, además se reescribe config.yml del túnel
//    con un ingress tcp://localhost:<puerto> y se recarga el túnel.
// =========================================================

import { execSync } from 'child_process'
import axios, { type AxiosInstance } from 'axios'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { MC_CONFIG } from '../config/minecraft'
import { errMsg } from '../utils/errors'

// La API de Cloudflare devuelve errores con detalle en data.errors
interface CfErrorBody {
  success: boolean
  errors?: Array<{ code: number; message: string }>
  messages?: Array<{ code: number; message: string }>
}

class CloudflareServiceClass {
  private client: AxiosInstance | null = null

  // ── Preparación de la API ──────────────────────────────
  private api() {
    if (!MC_CONFIG.cfToken || !MC_CONFIG.cfZoneId) {
      throw new Error(
        'Cloudflare no está configurado: define CLOUDFLARE_API_TOKEN y CLOUDFLARE_ZONE_ID',
      )
    }
    if (!this.client) {
      this.client = axios.create({
        baseURL: 'https://api.cloudflare.com/client/v4',
        headers: {
          Authorization: `Bearer ${MC_CONFIG.cfToken}`,
          'Content-Type': 'application/json',
        },
        timeout: 15_000,
      })
    }
    return this.client
  }

  // ── IP pública del host ────────────────────────────────
  // PUBLIC_IP fija si está definida; si no, se detecta consultando
  // servicios públicos (varios por si uno falla). Solo se envía una
  // petición GET anónima: no viaja ningún dato del panel.
  // IP que se publica en el DNS: la del relay si existe; si no, la de casa
  async getPublicIp(): Promise<string> {
    if (MC_CONFIG.edgeIp) return MC_CONFIG.edgeIp
    return this.getHomeIp()
  }

  // IP real de la conexión de casa (nunca se publica si hay relay)
  async getHomeIp(): Promise<string> {
    if (MC_CONFIG.publicIp) return MC_CONFIG.publicIp
    const sources: Array<[string, (body: string) => string | undefined]> = [
      ['https://api.ipify.org', (b) => b.trim()],
      ['https://ifconfig.me/ip', (b) => b.trim()],
      ['https://1.1.1.1/cdn-cgi/trace', (b) => b.match(/^ip=(.+)$/m)?.[1]?.trim()],
    ]
    for (const [url, parse] of sources) {
      try {
        const res = await axios.get<string>(url, { timeout: 8_000, responseType: 'text' })
        const ip = parse(String(res.data))
        if (ip && isPublicIPv4(ip)) return ip
      } catch {
        /* probar la siguiente fuente */
      }
    }
    throw new Error(
      'No se pudo detectar la IP pública. Revisa la conexión a internet o define PUBLIC_IP',
    )
  }

  // ── Publicar registros del subdominio ──────────────────
  //  public_ip: A <sub> -> IP (sin proxy)          + SRV -> <sub>:puerto
  //  tunnel:    CNAME <sub> -> <uuid>.cfargotunnel  + SRV -> <sub>:puerto
  // En ambos casos el SRV apunta al propio subdominio, así el jugador
  // solo escribe "<sub>.<dominio>" sin puerto.
  async ensureDns(subdomain: string, allocatedPort: number): Promise<{
    fqdn: string
    srv: string
    connection: string
    viaTunnel: boolean
  }> {
    this.api()
    const fqdn = `${subdomain}.${MC_CONFIG.domain}`
    const viaTunnel = MC_CONFIG.networkMode === 'tunnel'

    if (viaTunnel) {
      const tunnelHost = await this.getTunnelPublicHost()
      if (!tunnelHost) {
        throw new Error('MC_NETWORK_MODE=tunnel pero CLOUDFLARE_TUNNEL no está configurado')
      }
      await this.deleteRecords('A', fqdn)
      await this.upsertRecord({ type: 'CNAME', name: fqdn, content: tunnelHost, proxied: true })
    } else {
      const ip = await this.getPublicIp()
      // Un nombre no puede tener CNAME y A a la vez: borra el CNAME que
      // pudo quedar del modo túnel antiguo.
      await this.deleteRecords('CNAME', fqdn)
      // proxied: false es OBLIGATORIO: con la nube naranja Cloudflare solo
      // deja pasar HTTP y Minecraft no conecta.
      await this.upsertRecord({ type: 'A', name: fqdn, content: ip, proxied: false })
    }

    const srvName = `_minecraft._tcp.${fqdn}`
    await this.upsertRecord({
      type: 'SRV',
      name: srvName,
      data: {
        service: '_minecraft',
        proto: '_tcp',
        name: srvName,
        priority: 0,
        weight: 5,
        port: allocatedPort,
        target: fqdn,
      },
    })

    return {
      fqdn,
      srv: srvName,
      // Lo que escribe el jugador: Minecraft resuelve el SRV y obtiene el puerto
      connection: fqdn,
      viaTunnel,
    }
  }

  // ── Dominio detrás de un proxy anti-DDoS (TCPShield) ────
  // <sub> CNAME -> destino que da TCPShield (sin la nube naranja: es TCP).
  // Sin SRV: TCPShield escucha en el 25565 y reenvía al origen IP:puerto
  // configurado en su panel. Se borran el A y el SRV del modo directo,
  // que dejarían la IP de casa a la vista.
  async ensureProxyCname(subdomain: string, target: string): Promise<{ fqdn: string; connection: string }> {
    this.api()
    const fqdn = `${subdomain}.${MC_CONFIG.domain}`
    await this.deleteRecords('SRV', `_minecraft._tcp.${fqdn}`)
    await this.deleteRecords('A', fqdn)
    await this.upsertRecord({ type: 'CNAME', name: fqdn, content: target, proxied: false })
    return { fqdn, connection: fqdn }
  }

  // ── Solo un registro A (para juegos sin SRV, como Terraria) ──
  async ensureARecord(subdomain: string): Promise<string> {
    this.api()
    const fqdn = `${subdomain}.${MC_CONFIG.domain}`
    const ip = await this.getPublicIp()
    await this.deleteRecords('CNAME', fqdn)
    await this.upsertRecord({ type: 'A', name: fqdn, content: ip, proxied: false })
    return fqdn
  }

  // ── Sitio web: registro A CON la nube naranja ──────────
  // Cloudflare pone HTTPS y esconde la IP de la casa (solo HTTP/HTTPS
  // pasa por el proxy, que es justo lo que necesita un sitio).
  async ensureWebRecord(subdomain: string): Promise<string> {
    this.api()
    const fqdn = `${subdomain}.${MC_CONFIG.domain}`
    const ip = await this.getHomeIp()
    await this.deleteRecords('CNAME', fqdn)
    await this.upsertRecord({ type: 'A', name: fqdn, content: ip, proxied: true })
    return fqdn
  }

  // ── Borrar todos los registros de un subdominio ────────
  // Se usa al eliminar una instancia o al cambiarle el subdominio.
  async deleteDns(subdomain: string): Promise<void> {
    this.api()
    const fqdn = `${subdomain}.${MC_CONFIG.domain}`
    await this.deleteRecords('SRV', `_minecraft._tcp.${fqdn}`)
    await this.deleteRecords('A', fqdn)
    await this.deleteRecords('CNAME', fqdn)
  }

  // ── Apuntar un registro A a una IP (usado por el DDNS) ──
  async setARecord(fqdn: string, ip: string, proxied = false): Promise<void> {
    await this.upsertRecord({ type: 'A', name: fqdn, content: ip, proxied })
  }

  // Lee el contenido actual de un registro A (null si no existe)
  async getARecord(fqdn: string): Promise<string | null> {
    const api = this.api()
    const list = await api.get(`/zones/${MC_CONFIG.cfZoneId}/dns_records`, {
      params: { type: 'A', name: fqdn },
    })
    return list.data.result?.[0]?.content ?? null
  }

  // Registros A/AAAA visibles (sin la nube naranja) de toda la zona
  async listExposedRecords(): Promise<{ name: string; type: string; content: string }[]> {
    const api = this.api()
    const out: { name: string; type: string; content: string }[] = []
    for (let page = 1; page <= 10; page++) {
      const r = await api.get(`/zones/${MC_CONFIG.cfZoneId}/dns_records`, { params: { per_page: 100, page } })
      for (const rec of r.data.result ?? []) {
        if ((rec.type === 'A' || rec.type === 'AAAA') && !rec.proxied) out.push({ name: rec.name, type: rec.type, content: rec.content })
      }
      if (page >= (r.data.result_info?.total_pages ?? 1)) break
    }
    return out
  }

  isConfigured(): boolean {
    return Boolean(MC_CONFIG.cfToken && MC_CONFIG.cfZoneId)
  }

  // ── Public Hostname TCP del túnel (API Zero Trust) ────
  // cloudflared en modo --token (remotamente managed) ignora config.yml
  // local. El enrutamiento del tráfico TCP (por hostname) se define en la
  // config remota del túnel, vía la API de Zero Trust:
  //   /accounts/{account_id}/cfd_tunnel/{tunnel_id}/configurations
  // Este método fusiona las reglas de todos los subdominios del panel en la
  // config remota, de modo que <fqdn> enrute a tcp://localhost:<puerto>.
  async ensureTunnelPublicHostname(
    entries: Array<{ fqdn: string; port: number }>,
  ): Promise<void> {
    const api = this.api()
    const accountId = MC_CONFIG.cfAccountId
    const tunnel = MC_CONFIG.cfTunnel
    if (!accountId) {
      throw new Error(
        'CLOUDFLARE_ACCOUNT_ID no está definido: no se puede configurar el Public Hostname TCP del túnel',
      )
    }
    if (!tunnel) {
      throw new Error('CLOUDFLARE_TUNNEL no está definido (túnel cloudflared)')
    }

    const base = `/accounts/${accountId}/cfd_tunnel/${tunnel}/configurations`

    // 1) Config actual del túnel
    let remote: {
      config?: {
        ingress?: Array<{ hostname?: string; service: string; [k: string]: unknown }>
        [k: string]: unknown
      }
      [k: string]: unknown
    } = {}
    try {
      const get = await api.get(base)
      remote = get.data?.result ?? {}
    } catch (err) {
      // Si el token no tiene acceso al túnel, fallará aquí de forma clara.
      throw new Error(
        `No se pudo leer la configuración del túnel (${tunnel}). Revisa que CLOUDFLARE_ACCOUNT_ID y el token tengan permiso de Cloudflare Tunnel: ${errMsg(err) || err}`,
      )
    }

    const currentIngress = remote.config?.ingress ?? []
    const managedHostnames = new Set(entries.map((e) => e.fqdn))

    // 2) Fusiona: conserva reglas de hostnames ajenos, reemplaza las nuestras.
    const kept = currentIngress.filter((r) => !(r.hostname && managedHostnames.has(r.hostname)))
    const ours = entries.map((e) => ({
      hostname: e.fqdn,
      service: `tcp://localhost:${e.port}`,
    }))

    // La regla catch-all (sin hostname) SIEMPRE va al final: si quedara antes
    // de una regla con hostname, Cloudflare la rechazaría con 400 porque
    // "matches every hostname" e impediría llegar a las siguientes. Se extrae
    // del conjunto conservado y se re-agrega como última regla.
    const nonCatchAll = kept.filter((r) => r.hostname)
    const catchAll = kept.find((r) => !r.hostname)
    const ingress = [...nonCatchAll, ...ours]
    if (catchAll) ingress.push({ service: catchAll.service })
    else ingress.push({ service: 'http_status:404' })

    // 3) PUT con la config fusionada.
    // IMPORTANTE: Cloudflare devuelve la config con claves guionadas
    // (ej. "warp-routing"), pero la API de escritura rechaza (400) si se
    // reenvían así. Se normalizan las claves a guion bajo y se fuerza
    // warp_routing para no romper la config existente.
    const cleanConfig: Record<string, unknown> = {}
    if (remote.config) {
      for (const [k, v] of Object.entries(remote.config)) {
        cleanConfig[k.replace(/-/g, '_')] = v
      }
    }
    if (!cleanConfig['warp_routing']) cleanConfig['warp_routing'] = { enabled: true }

    await api.put(base, {
      config: {
        ...cleanConfig,
        ingress,
      },
    })
  }

  // ── Recarga del túnel cloudflared ─────────────────────
  // Reescribe config.yml añadiendo/afianzando ingress TCP por hostname.
  // IMPORTA: se invoca con el conjunto completo de ingress de todas las
  // instancias con dominio, no solo con una, para no borrar los demás.
  writeIngressConfig(entries: Array<{ fqdn: string; port: number }>): void {
    const cfgPath = MC_CONFIG.cfTunnelConfig
    const tunnel = MC_CONFIG.cfTunnel
    if (!tunnel) {
      throw new Error('CLOUDFLARE_TUNNEL no está definido (túnel cloudflared)')
    }

    // Lee la config existente (o usa plantilla mínima)
    const existing = fs.existsSync(cfgPath)
      ? safeYamlLoad(cfgPath)
      : { tunnel }

    // Última regla obligatoria: responder a todo lo demás con HTTP 404
    const ingress: Array<{ hostname?: string; service: string }> = entries.map((e) => ({
      hostname: e.fqdn,
      service: `tcp://127.0.0.1:${e.port}`,
    }))
    ingress.push({ service: 'http_status:404' })

    const yml = serializeYaml({
      tunnel: existing.tunnel || tunnel,
      'credentials-file': existing['credentials-file'] || existCredentials(tunnel),
      ingress,
    })

    fs.mkdirSync(path.dirname(cfgPath), { recursive: true })
    fs.writeFileSync(cfgPath, yml, 'utf8')

    // Recarga del túnel: siempre best-effort (no debe tumbar el request
    // si systemd/cloudflared no está disponible en este host).
    try {
      execSync(
        'systemctl reload-or-restart cloudflared 2>/dev/null || cloudflared tunnel ingress validate',
        { stdio: 'ignore', timeout: 30_000 },
      )
    } catch {
      /* sin systemd ni cloudflared en el host: config quedó escrita */
    }
  }

  // ── Helpers privados ───────────────────────────────────

  // Hostname público del túnel configurado (<uuid>.cfargotunnel.com)
  private async getTunnelPublicHost(): Promise<string | null> {
    if (!MC_CONFIG.cfTunnel) return null

    try {
      // cloudflared tunnel list -> UUID
      const out = execSync('cloudflared tunnel list 2>/dev/null', {
        encoding: 'utf-8',
        timeout: 20_000,
      })
      const line = out.split('\n').find((l) => l.includes(MC_CONFIG.cfTunnel))
      const m = line ? line.match(/([0-9a-f]{8}-[0-9a-f-]{27,36})/) : null
      const uuid = m ? m[1] : MC_CONFIG.cfTunnel
      return `${uuid}.cfargotunnel.com`
    } catch {
      // cloudflared no disponible: asumimos que CLOUDFLARE_TUNNEL es ya el UUID
      if (/^[0-9a-f]{8}-[0-9a-f-]{27,36}$/.test(MC_CONFIG.cfTunnel)) {
        return `${MC_CONFIG.cfTunnel}.cfargotunnel.com`
      }
      return null
    }
  }

  // Borra todos los registros de un tipo+nombre (no falla si no hay)
  private async deleteRecords(type: string, name: string): Promise<void> {
    const api = this.api()
    const zone = MC_CONFIG.cfZoneId
    const list = await api.get(`/zones/${zone}/dns_records`, { params: { type, name } })
    for (const rec of list.data.result ?? []) {
      await api.delete(`/zones/${zone}/dns_records/${rec.id}`)
    }
  }

  // Upsert idempotente: busca el registro por tipo+nombre y lo actualiza,
  // o lo crea si no existe.
  private async upsertRecord(body: {
    type: string
    name: string
    content?: string
    data?: Record<string, unknown>
    proxied?: boolean
  }): Promise<void> {
    const api = this.api()
    const zone = MC_CONFIG.cfZoneId

    const list = await api.get('/zones/' + zone + '/dns_records', {
      params: { type: body.type, name: body.name },
    })

    const existing = list.data.result?.[0]
    const payload: Record<string, unknown> = {
      type: body.type,
      name: body.name,
      ttl: 1, // 1 = automático (Cloudflare)
    }
    // Los registros SRV no se pueden proxear por la nube naranja; solo DNS.
    if (body.type !== 'SRV') payload.proxied = body.proxied ?? false
    if (body.content !== undefined) payload.content = body.content
    if (body.data !== undefined) payload.data = body.data

    if (existing) {
      await api.put(`/zones/${zone}/dns_records/${existing.id}`, payload)
    } else {
      await api.post(`/zones/${zone}/dns_records`, payload)
    }
  }
}

// ── Mini-serializador/serializador YAML muy acotado ──────
const safeYamlLoad = (file: string): Record<string, unknown> => {
  // Lectura básica de claves de primer nivel + ingress (solo para fusión)
  const raw = fs.readFileSync(file, 'utf8')
  const out: Record<string, unknown> = {}
  for (const line of raw.split('\n')) {
    const m = line.match(/^(\w[\w-]*):\s*(.*)$/)
    if (m && !line.startsWith(' ')) {
      out[m[1]] = unquote(m[2])
    }
  }
  return out
}

const existCredentials = (tunnel: string): string =>
  path.join(os.homedir(), '.cloudflared', `${tunnel}.json`)

const serializeYaml = (obj: Record<string, unknown>): string => {
  const lines: string[] = []
  for (const [k, v] of Object.entries(obj)) {
    if (k === 'ingress') continue
    lines.push(`${k}: ${typeof v === 'string' ? `"${String(v).replace(/"/g, '\\"')}"` : String(v)}`)
  }
  lines.push('ingress:')
  const ingress = obj.ingress as Array<Record<string, unknown>> | undefined
  if (Array.isArray(ingress) && ingress.length > 0) {
    for (const r of ingress) {
      lines.push(`  - hostname: "${String(r.hostname)}"`)
      lines.push(`    service: "${String(r.service)}"`)
    }
  } else {
    lines.push('  - service: http_status:404')
  }
  return lines.join('\n') + '\n'
}

const unquote = (s: string): string =>
  s.length >= 2 && s.startsWith('"') && s.endsWith('"') ? s.slice(1, -1) : s

// Función de utilidad para normalizar un prefijo de subdominio
export function normalizeSubdomain(input: string): string {
  const clean = (input || '')
    .toLowerCase()
    .replace(/\.\w+\.\w+$/, '')   // si pasaron el FQDN completo, queda el prefijo
    .replace(/^www\./, '')
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/^-+|-+$/g, '')
  return clean.slice(0, 63) // límite de etiqueta DNS
}

// true si es una IPv4 pública (no privada, no CGNAT, no loopback)
export function isPublicIPv4(ip: string): boolean {
  const m = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (!m) return false
  const [a, b] = [Number(m[1]), Number(m[2])]
  if ([m[1], m[2], m[3], m[4]].some((o) => Number(o) > 255)) return false
  if (a === 10 || a === 127 || a === 0 || a >= 224) return false
  if (a === 172 && b >= 16 && b <= 31) return false
  if (a === 192 && b === 168) return false
  if (a === 169 && b === 254) return false
  if (a === 100 && b >= 64 && b <= 127) return false // CGNAT
  return true
}

export const cloudflareService = new CloudflareServiceClass()
