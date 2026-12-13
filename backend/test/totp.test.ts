import { test } from 'node:test'
import assert from 'node:assert/strict'
import { base32Decode, base32Encode, codeAt, newSecret, recoveryCodes, verify, hashRecovery } from '../src/utils/totp'

// Vectores del RFC 6238 (SHA1, semilla "12345678901234567890")
const SEED = base32Encode(Buffer.from('12345678901234567890'))
const VECTORS: Array<[number, string]> = [
  [59, '287082'], [1111111109, '081804'], [1111111111, '050471'],
  [1234567890, '005924'], [2000000000, '279037'],
]

test('códigos del RFC 6238', () => {
  for (const [t, code] of VECTORS) assert.equal(codeAt(SEED, Math.floor(t / 30)), code)
})

test('base32 ida y vuelta', () => {
  const s = newSecret()
  assert.match(s, /^[A-Z2-7]{32}$/)
  assert.equal(base32Encode(base32Decode(s)), s)
})

test('verify acepta ±1 paso y rechaza el resto', () => {
  const now = 1_700_000_000_000
  const step = Math.floor(now / 30_000)
  assert.equal(verify(SEED, codeAt(SEED, step), -1, now), step)
  assert.equal(verify(SEED, codeAt(SEED, step - 1), -1, now), step - 1)
  assert.equal(verify(SEED, codeAt(SEED, step + 1), -1, now), step + 1)
  assert.equal(verify(SEED, codeAt(SEED, step - 2), -1, now), null)
  assert.equal(verify(SEED, 'abcdef', -1, now), null)
  assert.equal(verify(SEED, '12345', -1, now), null)
})

test('un código ya usado no sirve de nuevo', () => {
  const now = 1_700_000_000_000
  const step = Math.floor(now / 30_000)
  const code = codeAt(SEED, step)
  assert.equal(verify(SEED, code, step, now), null)
})

test('códigos de recuperación únicos y con formato', () => {
  const codes = recoveryCodes(8)
  assert.equal(codes.length, 8)
  assert.equal(new Set(codes).size, 8)
  for (const c of codes) assert.match(c, /^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/)
  assert.notEqual(hashRecovery(codes[0]), codes[0])
})
