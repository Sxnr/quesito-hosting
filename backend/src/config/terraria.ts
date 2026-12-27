// =========================================================
// TERRARIA CONFIG — Configuración del módulo de Terraria
// =========================================================

import 'dotenv/config' // por si este archivo se carga antes que index.ts lea el .env
import path from 'path'

const base = process.env.TERRARIA_DIR || path.join(process.cwd(), '../../terraria')

export const TR_CONFIG = {
  // Carpeta de cada servidor: <serversDir>/<folder>/{server/,worlds/,serverconfig.txt}
  serversDir: process.env.TERRARIA_SERVERS_DIR || path.join(base, 'servers'),
  // Descargas (zips del servidor oficial / TShock) para no bajarlas cada vez
  cacheDir: process.env.TERRARIA_CACHE_DIR || path.join(base, 'cache'),
  // Backups .tar.gz de cada servidor: <backupsDir>/<id>/
  backupsDir: process.env.TERRARIA_BACKUPS_DIR || path.join(base, 'backups'),

  // Puertos: 7777 es el de Terraria. Hay que abrir el rango en el router
  // (TCP 7777–7786 por defecto) igual que el de Minecraft.
  basePort: parseInt(process.env.TERRARIA_BASE_PORT || '7777'),
  portScanLimit: parseInt(process.env.TERRARIA_PORT_SCAN_LIMIT || '10'),

  maxRunning: parseInt(process.env.TERRARIA_MAX_RUNNING || '4'),
  maxConsoleLines: 300,
  stopTimeoutMs: 30_000,

  // Fuentes de descarga
  vanillaListUrl: 'https://terraria.org/api/get/dedicated-servers-names',
  vanillaDownloadUrl: (file: string) => `https://terraria.org/api/download/pc-dedicated-server/${file}`,
  tshockReleasesUrl: 'https://api.github.com/repos/Pryaxis/TShock/releases?per_page=10',

  flavors: [
    { id: 'vanilla', label: 'Vanilla (oficial)' },
    { id: 'tshock', label: 'TShock (plugins y comandos de admin)' },
  ],
} as const

export type TerrariaFlavor = 'vanilla' | 'tshock'
