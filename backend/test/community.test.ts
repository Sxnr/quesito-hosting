// Comunidad: limpieza de mensajes, menciones y solicitudes de mods
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cleanBody, mentions, MAX_LEN } from '../src/services/chat'
import { cleanRequest } from '../src/services/modRequests'

test('el mensaje se limpia', () => {
  assert.equal(cleanBody('  hola\u0000 mundo\u202E  '), 'hola mundo')
  assert.equal(cleanBody('a\n\n\n\n\nb'), 'a\n\nb')
  assert.equal(cleanBody('x'.repeat(MAX_LEN + 50)).length, MAX_LEN)
  assert.equal(cleanBody(null), '')
})

test('menciones con @', () => {
  assert.deepEqual(mentions('hola @Pancho y @amigo, ¿juegan? @pancho'), ['pancho', 'amigo'])
  assert.deepEqual(mentions('correo a@b.cl no es mención'), [])
})

test('solicitud de mod: solo íconos y enlaces de sitios conocidos', () => {
  const r = cleanRequest({ source: 'modrinth', id: 'P7dR8mSH', title: 'Fabric API', icon: 'https://cdn.modrinth.com/data/x/icon.png', url: 'https://modrinth.com/mod/fabric-api', note: ' para el pack ' })
  assert.equal(r.icon, 'https://cdn.modrinth.com/data/x/icon.png'); assert.equal(r.url, 'https://modrinth.com/mod/fabric-api'); assert.equal(r.note, 'para el pack')
  const bad = cleanRequest({ id: 'abc', icon: 'https://evil.example/x.png', url: 'javascript:alert(1)' })
  assert.equal(bad.icon, null); assert.equal(bad.url, null); assert.equal(bad.source, 'modrinth')
  assert.throws(() => cleanRequest({ id: 'a b;rm' }), /no válido/)
})
