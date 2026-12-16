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

// Lee un .env (CLAVE=valor, # comentarios, export, valores entre comillas)
export function parseEnvFile(filePath: string): Record<string, string> {
  const out: Record<string, string> = {}
  if (!fs.existsSync(filePath)) return out
  for (const raw of fs.readFileSync(filePath, 'utf8').split('\n')) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const idx = line.indexOf('=')
    if (idx === -1) continue
    const key = line.slice(0, idx).replace(/^export\s+/, '').trim()
    if (!key) continue
    let value = line.slice(idx + 1).trim()
    const q = value[0]
    if ((q === '"' || q === "'") && value.length > 1 && value.endsWith(q)) {
      // Comillas como en dotenv: "abc" → abc ("\n" es salto de línea)
      value = value.slice(1, -1)
      if (q === '"') value = value.replace(/\\(n|"|\\)/g, (_, c: string) => (c === 'n' ? '\n' : c))
    } else {
      value = value.replace(/\s+#.*$/, '') // comentario al final de la línea
    }
    out[key] = value
  }
  return out
}

// Escribe un valor para que parseEnvFile lo lea igual: entre comillas si
// trae saltos de línea, comillas al inicio o un " #" que parecería comentario
export function formatEnvValue(value: string): string {
  if (!/[\r\n]|^["']|\s#|^\s|\s$/.test(value)) return value
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, '\\n')}"`
}
