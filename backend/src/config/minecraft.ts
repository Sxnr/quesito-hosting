// =========================================================
// MINECRAFT CONFIG — Configuración centralizada del módulo
// =========================================================

import 'dotenv/config' // por si este archivo se carga antes que index.ts lea el .env
import path from 'path'

// Dominio raíz editable por entorno (por defecto el de la marca)
export const MC_DOMAIN = process.env.MC_DOMAIN || 'quesitohosting.shop'

export const MC_CONFIG = {
  // Directorios base
  serversDir: process.env.MC_SERVERS_DIR
    || process.env.MINECRAFT_DIR
    || path.join(process.cwd(), '../../minecraft-servers'),

  jarsDir: process.env.MC_JARS_DIR
    || process.env.MINECRAFT_JARS_DIR
    || path.join(process.cwd(), '../../minecraft-jars'),

  // Backups (.tar.gz): por defecto junto a la carpeta de servidores
  backupsDir: process.env.MC_BACKUPS_DIR
    || path.join(path.dirname(process.env.MC_SERVERS_DIR
      || process.env.MINECRAFT_DIR
      || path.join(process.cwd(), '../../minecraft-servers')), 'minecraft-backups'),

  // Zona horaria de las tareas programadas
  timezone: process.env.MC_TIMEZONE || process.env.TZ || 'America/Santiago',

  // Carpetas del host desde donde se pueden importar modpacks/servidores
  // ya armados (separadas por coma). Cada subcarpeta es un servidor.
  importDirs: (process.env.MC_IMPORT_DIRS || '/mc')
    .split(',').map((d) => d.trim()).filter(Boolean),

  // Java
  javaExecutable: process.env.JAVA_EXECUTABLE || 'java',

  // Puerto base — se autoincrementa por instancia
  basePort: parseInt(process.env.MINECRAFT_BASE_PORT || '25565'),

  // ── Sistema de dominios y puertos (Red y Dominio) ─────────
  // Dominio raíz: "<subdomain>.<MC_DOMAIN>"
  domain: MC_DOMAIN,

  // Nube de resolución: hasta dónde escanear desde basePort buscando un
  // puerto libre (evita bucles infinitos).
  // Por defecto 36 puertos (25565–25600): debe coincidir con el rango
  // abierto (port forwarding) en el router.
  portScanLimit: parseInt(process.env.MC_PORT_SCAN_LIMIT || '36'),

  // ── Modo de publicación de Minecraft ──────────────────────
  //  - "public_ip" (recomendado): registro A <sub> -> IP pública del host
  //    (sin proxy) + SRV. Requiere IP pública y port forwarding.
  //  - "tunnel": CNAME al túnel cloudflared. OJO: Cloudflare solo proxya
  //    HTTP/HTTPS gratis; el cliente de Minecraft NO puede conectar así
  //    salvo con Cloudflare Spectrum (de pago). Se conserva por compatibilidad.
  networkMode: (process.env.MC_NETWORK_MODE === 'tunnel' ? 'tunnel' : 'public_ip') as
    'public_ip' | 'tunnel',

  // IP pública fija. Si está vacía, se detecta sola (y el DDNS la
  // mantiene actualizada si cambia, como pasa con IP dinámica).
  publicIp: process.env.PUBLIC_IP || '',

  // IP del relay anti-DDoS (VPS con WireGuard, ver deploy/seguridad/).
  // Si está definida, TODOS los registros DNS de juegos apuntan aquí y la
  // IP de casa no se publica nunca (ni en el DNS ni en la landing).
  edgeIp: process.env.EDGE_IP || '',

  // DDNS: cada cuántos minutos revisar si cambió la IP pública (0 = off)
  ddnsIntervalMin: parseInt(process.env.MC_DDNS_INTERVAL_MIN || '5'),

  // Registro base opcional que también sigue a la IP pública
  // (ej. "mc" -> mc.quesitohosting.shop). Vacío = no se crea.
  baseRecord: process.env.MC_BASE_RECORD || '',

  // ── Cloudflare (DNS + Tunnel) ─────────────────────────────
  // Token de la API con permisos de edición DNS y Zero Trust.
  cfToken: process.env.CLOUDFLARE_API_TOKEN || '',
  // ID de la zona (subdominio de nivel superior, ej. quesitohosting.shop).
  cfZoneId: process.env.CLOUDFLARE_ZONE_ID || '',
  // ID de la cuenta de Cloudflare (necesario para gestionar el Public
  // Hostname TCP del túnel vía la API de Zero Trust).
  cfAccountId: process.env.CLOUDFLARE_ACCOUNT_ID || '',

  // Túnel cloudflared:
  //  - CLOUDFLARE_TUNNEL: nombre o UUID del túnel cloudflared a usar.
  //  - CLOUDFLARE_TUNNEL_CONFIG: ruta a config.yml del túnel (opt).
  //  - CLOUDFLARE_TUNNEL_LOCAL_DOMAIN: si el túnel ya gestiona wildcard,
  //    cada hostname <sub>.<MC_DOMAIN> enruta por el túnel sin tocar la
  //    config (opcional).
  cfTunnel: process.env.CLOUDFLARE_TUNNEL || '',
  cfTunnelConfig: process.env.CLOUDFLARE_TUNNEL_CONFIG
    || process.env.HOME + '/.cloudflared/config.yml',
  cfTunnelLocalDomain: process.env.CLOUDFLARE_TUNNEL_LOCAL_DOMAIN || '',

  // Máximo de instancias simultáneas corriendo
  maxRunningInstances: 5,

  // Máximo de líneas de consola en memoria por instancia
  maxConsoleLines: 300,

  // Timeout para detener un servidor (ms) antes de forzar kill
  stopTimeoutMs: 30_000,

  // Software soportado con sus etiquetas para la UI
  software: {
    java: [
      { id: 'vanilla',   label: 'Vanilla',    hasPlugins: false, hasMods: false },
      { id: 'paper',     label: 'Paper',       hasPlugins: true,  hasMods: false },
      { id: 'spigot',    label: 'Spigot',      hasPlugins: true,  hasMods: false },
      { id: 'purpur',    label: 'Purpur',      hasPlugins: true,  hasMods: false },
      { id: 'folia',     label: 'Folia',       hasPlugins: true,  hasMods: false },
      { id: 'fabric',    label: 'Fabric',      hasPlugins: false, hasMods: true  },
      { id: 'quilt',     label: 'Quilt',       hasPlugins: false, hasMods: true  },
      { id: 'forge',     label: 'Forge',       hasPlugins: false, hasMods: true  },
      { id: 'neoforge',  label: 'NeoForge',    hasPlugins: false, hasMods: true  },
      { id: 'arclight',  label: 'Arclight',    hasPlugins: true,  hasMods: true  },
    ],
    bedrock: [
      { id: 'bedrock',    label: 'Bedrock',         hasPlugins: false, hasMods: false },
      { id: 'pocketmine', label: 'PocketMine-MP',   hasPlugins: true,  hasMods: false },
    ],
  },

  // server.properties por defecto para nuevas instancias
  defaultProperties: {
    'motd':                     'Un servidor de Minecraft',
    'max-players':              20,
    'online-mode':              true,
    'white-list':               false,
    'gamemode':                 'survival',
    'difficulty':               'normal',
    'spawn-protection':         16,
    'allow-flight':             false,
    'pvp':                      true,
    'enable-command-block':     false,
    'level-name':               'world',
    'level-seed':               '',
    'view-distance':            10,
    'simulation-distance':      10,
    'max-tick-time':            60000,
    'resource-pack':            '',
    'resource-pack-prompt':     '',
    'require-resource-pack':    false,
  },
} as const