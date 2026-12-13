import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isPublicIPv4, normalizeSubdomain } from '../src/services/cloudflare'

test('normalizeSubdomain deja una etiqueta DNS válida', () => {
  assert.equal(normalizeSubdomain('Mi Server!'), 'mi-server')
  assert.equal(normalizeSubdomain('survival.quesitohosting.shop'), 'survival')
  assert.equal(normalizeSubdomain('www.lobby'), 'lobby')
  assert.equal(normalizeSubdomain('--hola--'), 'hola')
  assert.equal(normalizeSubdomain('a'.repeat(80)).length, 63)
  assert.equal(normalizeSubdomain(''), '')
})

test('isPublicIPv4 distingue IPs públicas de privadas', () => {
  for (const ip of ['8.8.8.8', '1.1.1.1', '190.100.20.3']) assert.ok(isPublicIPv4(ip), ip)
  for (const ip of ['10.0.0.1', '192.168.1.10', '172.16.5.4', '127.0.0.1', '100.64.0.1', '999.1.1.1', 'hola']) {
    assert.ok(!isPublicIPv4(ip), ip)
  }
})
