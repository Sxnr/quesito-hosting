// =========================================================
// SECRET BOX — Cifrado de secretos guardados en la base de datos
// ---------------------------------------------------------
// AES-256-GCM. Formato guardado: "enc:v1:<iv>:<tag>:<datos>" (base64url).
// La llave sale de PANEL_SECRET_KEY (64 hex) o, si no está, de un archivo
// que se crea solo la primera vez (backend/.secret.key, permisos 600).
// ¡Respalda ese archivo! Sin él no se pueden leer los secretos guardados.
// Valores sin el prefijo se consideran antiguos (texto plano) y se
// devuelven tal cual, para poder migrarlos.
// =========================================================

import crypto from 'crypto'
import fs from 'fs'
import path from 'path'

const PREFIX = 'enc:v1:'
let cached: Buffer | null = null

function key(): Buffer {
  if (cached) return cached
  const env = process.env.PANEL_SECRET_KEY?.trim()
  if (env) {
    if (!/^[0-9a-f]{64}$/i.test(env)) throw new Error('PANEL_SECRET_KEY debe tener 64 caracteres hexadecimales')
    cached = Buffer.from(env, 'hex')
    return cached
  }
  const file = process.env.PANEL_SECRET_KEY_FILE || path.join(process.cwd(), '.secret.key')
  if (!fs.existsSync(file)) {
    // 'wx' falla si otro proceso lo creó al mismo tiempo: no se pisa nunca
    try {
      fs.writeFileSync(file, crypto.randomBytes(32).toString('hex') + '\n', { mode: 0o600, flag: 'wx' })
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
    }
  }
  const hex = fs.readFileSync(file, 'utf8').trim()
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw new Error(`La llave de ${file} está dañada`)
  cached = Buffer.from(hex, 'hex')
  return cached
}

export const isEncrypted = (v: string | null | undefined) => !!v && v.startsWith(PREFIX)

export function encrypt(plain: string): string {
  const iv = crypto.randomBytes(12)
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv)
  const data = Buffer.concat([c.update(plain, 'utf8'), c.final()])
  return PREFIX + [iv, c.getAuthTag(), data].map((b) => b.toString('base64url')).join(':')
}

export function decrypt(stored: string): string
export function decrypt(stored: string | null): string | null
export function decrypt(stored: string | null): string | null {
  if (stored === null || stored === undefined) return null
  if (!isEncrypted(stored)) return stored
  const [iv, tag, data] = stored.slice(PREFIX.length).split(':').map((p) => Buffer.from(p, 'base64url'))
  const d = crypto.createDecipheriv('aes-256-gcm', key(), iv)
  d.setAuthTag(tag)
  return Buffer.concat([d.update(data), d.final()]).toString('utf8')
}

// Verifica al arrancar que la llave existe y funciona
export function checkKey(): void {
  if (decrypt(encrypt('ok')) !== 'ok') throw new Error('La llave de cifrado no funciona')
}
