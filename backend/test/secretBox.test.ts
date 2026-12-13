import { test } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'

process.env.PANEL_SECRET_KEY = crypto.randomBytes(32).toString('hex')
// eslint-disable-next-line @typescript-eslint/no-require-imports
const box = require('../src/utils/secretBox') as typeof import('../src/utils/secretBox')

test('cifra y descifra', () => {
  const enc = box.encrypt('contraseña-ñ-🙂')
  assert.ok(box.isEncrypted(enc))
  assert.ok(!enc.includes('contraseña'))
  assert.equal(box.decrypt(enc), 'contraseña-ñ-🙂')
})

test('el mismo texto da cifrados distintos (IV aleatorio)', () => {
  assert.notEqual(box.encrypt('x'), box.encrypt('x'))
})

test('detecta si alguien modificó el cifrado', () => {
  const enc = box.encrypt('secreto')
  const parts = enc.split(':')
  const data = Buffer.from(parts[4], 'base64url')
  data[0] ^= 1
  parts[4] = data.toString('base64url')
  assert.throws(() => box.decrypt(parts.join(':')))
})

test('valores antiguos en texto plano pasan tal cual', () => {
  assert.equal(box.decrypt('vieja'), 'vieja')
  assert.equal(box.decrypt(null), null)
  assert.doesNotThrow(() => box.checkKey())
})
