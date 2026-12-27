// =========================================================
// TEAMSPEAK CONFIG — Servidores de voz TeamSpeak 3
// =========================================================

import 'dotenv/config' // por si este archivo se carga antes que index.ts lea el .env
import path from 'path'

const base = process.env.TEAMSPEAK_DIR || path.join(process.cwd(), '../../teamspeak')
const version = process.env.TEAMSPEAK_VERSION || '3.13.7'

export const TS_CONFIG = {
  // <serversDir>/<folder>/server/  binarios + datos (ts3server.sqlitedb, files/, logs/)
  serversDir: process.env.TEAMSPEAK_SERVERS_DIR || path.join(base, 'servers'),
  cacheDir: process.env.TEAMSPEAK_CACHE_DIR || path.join(base, 'cache'),
  // Backups .tar.gz de cada servidor: <backupsDir>/<id>/
  backupsDir: process.env.TEAMSPEAK_BACKUPS_DIR || path.join(base, 'backups'),

  version,
  downloadUrl: `https://files.teamspeak-services.com/releases/server/${version}/teamspeak3-server_linux_amd64-${version}.tar.bz2`,
  // Huella del archivo oficial: si la descarga no coincide, no se instala.
  // Si cambias TEAMSPEAK_VERSION pon su sha256 en TEAMSPEAK_SHA256 (o vacío para no comprobar).
  sha256: process.env.TEAMSPEAK_SHA256 ?? (version === '3.13.7' ? '775a5731a9809801e4c8f9066cd9bc562a1b368553139c1249f2a0740d50041e' : ''),

  // Cada servidor usa el mismo "índice" en los tres rangos:
  //   voz UDP 9987+i · archivos TCP 30033+i · ServerQuery 10011+i (solo 127.0.0.1)
  // Hay que abrir en el router UDP 9987–9996 y TCP 30033–30042.
  voiceBase: parseInt(process.env.TEAMSPEAK_VOICE_PORT || '9987'),
  fileBase: parseInt(process.env.TEAMSPEAK_FILE_PORT || '30033'),
  queryBase: parseInt(process.env.TEAMSPEAK_QUERY_PORT || '10011'),
  maxServers: parseInt(process.env.TEAMSPEAK_MAX_SERVERS || '10'),

  // Sin licencia TeamSpeak permite 1 servidor virtual de hasta 32 slots por proceso
  maxSlots: 32,
  maxConsoleLines: 300,
  stopTimeoutMs: 15_000,
  pollMs: 15_000,
} as const
