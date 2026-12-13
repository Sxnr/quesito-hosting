// =========================================================
// TOTP (RFC 6238) — Códigos de 6 dígitos cada 30 s, compatibles con
// Google Authenticator, Microsoft Authenticator, Authy, 2FAS, etc.
// =========================================================

import crypto from 'crypto'

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

export function base32Encode(buf: Buffer): string {
  let bits = 0, value = 0, out = ''
  for (const byte of buf) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31]
  return out
}

export function base32Decode(s: string): Buffer {
  const clean = s.toUpperCase().replace(/[^A-Z2-7]/g, '')
  let bits = 0, value = 0
  const out: number[] = []
  for (const c of clean) {
    value = (value << 5) | B32.indexOf(c)
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255)
      bits -= 8
    }
  }
  return Buffer.from(out)
}

export const newSecret = () => base32Encode(crypto.randomBytes(20))

export function codeAt(secret: string, step: number): string {
  const msg = Buffer.alloc(8)
  msg.writeBigUInt64BE(BigInt(step))
  const h = crypto.createHmac('sha1', base32Decode(secret)).update(msg).digest()
  const off = h[h.length - 1] & 15
  const n = (h.readUInt32BE(off) & 0x7fffffff) % 1_000_000
  return n.toString().padStart(6, '0')
}

export const currentStep = (now = Date.now()) => Math.floor(now / 30_000)

// Devuelve el paso que coincidió (±1 paso de tolerancia por relojes
// desfasados) o null. Quien llama guarda el paso para que el mismo
// código no se pueda usar dos veces.
export function verify(secret: string, code: string, lastStep = -1, now = Date.now()): number | null {
  const c = code.replace(/\s/g, '')
  if (!/^\d{6}$/.test(c)) return null
  const step = currentStep(now)
  for (const s of [step, step - 1, step + 1]) {
    if (s <= lastStep) continue
    const expected = codeAt(secret, s)
    if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(c))) return s
  }
  return null
}

export function otpauthUri(secret: string, account: string, issuer = 'Quesito Hosting'): string {
  const label = encodeURIComponent(`${issuer}:${account}`)
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`
}

// Códigos de recuperación: "abcd-efgh-jkmn" (sin letras confusas)
export function recoveryCodes(n = 8): string[] {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789'
  return Array.from({ length: n }, () =>
    Array.from({ length: 3 }, () => Array.from(crypto.randomBytes(4), (b) => abc[b % abc.length]).join('')).join('-'))
}

export const hashRecovery = (code: string) =>
  crypto.createHash('sha256').update(code.trim().toLowerCase()).digest('hex')
