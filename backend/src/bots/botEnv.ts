// =========================================================
// Bots — variables de entorno
// Un bot solo recibe variables seguras del sistema más su .env;
// nunca los secretos del panel.
// =========================================================

import fs from 'fs'
import path from 'path'

// Variables que sí recibe un bot: nada de los secretos del panel
// (DB, JWT, PANEL_SECRET_KEY…). El resto sale de su .env.
const SAFE_ENV = ['PATH', 'HOME', 'LANG', 'LC_ALL', 'TZ', 'TERM', 'TMPDIR',
  'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy',
  'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'NODE_USE_ENV_PROXY']
export function baseEnv(dir: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { NODE_ENV: 'production', PYTHONUNBUFFERED: '1' }
  for (const k of SAFE_ENV) if (process.env[k] !== undefined) env[k] = process.env[k]
  // Python: el entorno virtual del bot va primero en el PATH
  const venv = path.join(dir, '.venv')
  if (fs.existsSync(path.join(venv, 'bin'))) {
    env.VIRTUAL_ENV = venv
    env.PATH = `${path.join(venv, 'bin')}:${env.PATH ?? '/usr/bin:/bin'}`
  }
  return env
}

// Lee un .env simple (CLAVE=valor, # comentarios)
export function parseEnvFile(filePath: string): Record<string, string> {
  const out: Record<string, string> = {}
  if (!fs.existsSync(filePath)) return out
  for (const raw of fs.readFileSync(filePath, 'utf8').split('\n')) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const idx = line.indexOf('=')
    if (idx === -1) continue
    out[line.slice(0, idx).trim()] = line.slice(idx + 1).trim()
  }
  return out
}
