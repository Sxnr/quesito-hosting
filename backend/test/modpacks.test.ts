import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'path'
import {
  allowedHost, cfClientOnly, dropClientOnly, loaderFromCfManifest, loaderFromMrDeps,
  planMrFiles, safeRel, sortVersions, type PlannedFile,
} from '../src/minecraft/modpacks'
import { requiredJava } from '../src/minecraft/serverLayout'

const DIR = '/srv/mc/pack'

test('modpacks: rutas del pack no salen de la carpeta del servidor', () => {
  assert.equal(safeRel(DIR, 'mods/a.jar'), path.join(DIR, 'mods/a.jar'))
  assert.equal(safeRel(DIR, '../etc/passwd'), null)
  assert.equal(safeRel(DIR, 'mods/../../x'), null)
  assert.equal(safeRel(DIR, '/etc/passwd'), null)
  assert.equal(safeRel(DIR, 'mods\\a.jar'), null)
  assert.equal(safeRel(DIR, ''), null)
})

test('modpacks: solo se descarga de los sitios oficiales y por https', () => {
  const hosts = ['cdn.modrinth.com']
  assert.ok(allowedHost('https://cdn.modrinth.com/data/x/a.jar', hosts))
  assert.ok(!allowedHost('http://cdn.modrinth.com/data/x/a.jar', hosts))
  assert.ok(!allowedHost('https://cdn.modrinth.com.evil.io/a.jar', hosts))
  assert.ok(!allowedHost('https://127.0.0.1/a.jar', hosts))
  assert.ok(!allowedHost('nada', hosts))
})

test('modpacks: .mrpack omite lo de cliente, rutas raras y hosts no permitidos', () => {
  const { files, skipped } = planMrFiles(DIR, [
    { path: 'mods/server.jar', hashes: { sha1: 'a'.repeat(40), sha512: 'b'.repeat(128) }, env: { client: 'required', server: 'required' }, downloads: ['https://cdn.modrinth.com/data/1/server.jar'], fileSize: 10 },
    { path: 'mods/cliente.jar', hashes: { sha1: 'c'.repeat(40) }, env: { client: 'required', server: 'unsupported' }, downloads: ['https://cdn.modrinth.com/data/2/cliente.jar'] },
    { path: '../../fuera.jar', hashes: {}, downloads: ['https://cdn.modrinth.com/data/3/x.jar'] },
    { path: 'mods/raro.jar', hashes: {}, downloads: ['https://example.com/raro.jar'] },
  ])
  assert.deepEqual(files.map((f) => f.rel), ['mods/server.jar'])
  assert.equal(files[0].hash?.algo, 'sha512')
  assert.equal(files[0].envKnown, true)
  assert.deepEqual(skipped, ['../../fuera.jar', 'mods/raro.jar'])
})

test('modpacks: se quitan los mods que Modrinth marca solo de cliente', () => {
  const f = (rel: string, sha1: string, envKnown = false): PlannedFile => ({ abs: path.join(DIR, rel), rel, urls: [], hash: null, size: 0, sha1, envKnown })
  const files = [f('mods/a.jar', '1'.repeat(40)), f('mods/b.jar', '2'.repeat(40)), f('mods/c.jar', '3'.repeat(40), true)]
  const look = {
    byHash: new Map([
      ['1'.repeat(40), { projectId: 'A', versionId: 'va', version: '1' }],
      ['2'.repeat(40), { projectId: 'B', versionId: 'vb', version: '1' }],
      ['3'.repeat(40), { projectId: 'B', versionId: 'vb', version: '1' }],
    ]),
    projects: new Map([['A', { title: 'Servidor', serverSide: 'optional' }], ['B', { title: 'Zoom', serverSide: 'unsupported' }]]),
  }
  const { keep, dropped } = dropClientOnly(files, look)
  // c.jar trae env en el pack: se respeta lo que dice el autor
  assert.deepEqual(keep.map((k) => k.rel), ['mods/a.jar', 'mods/c.jar'])
  assert.deepEqual(dropped, ['Zoom'])
})

test('modpacks: loader desde modrinth.index.json y manifest.json', () => {
  assert.deepEqual(loaderFromMrDeps({ minecraft: '1.20.1', 'fabric-loader': '0.14.23' }), { mc: '1.20.1', loader: 'fabric', version: '0.14.23' })
  assert.deepEqual(loaderFromMrDeps({ minecraft: '1.21.1', neoforge: '21.1.77' }), { mc: '1.21.1', loader: 'neoforge', version: '21.1.77' })
  assert.deepEqual(loaderFromMrDeps({ minecraft: '1.20.1', forge: '47.2.0' }), { mc: '1.20.1', loader: 'forge', version: '47.2.0' })
  assert.deepEqual(loaderFromMrDeps({ minecraft: '1.21' }), { mc: '1.21', loader: 'vanilla', version: null })
  assert.throws(() => loaderFromMrDeps({}))
  assert.deepEqual(
    loaderFromCfManifest({ minecraft: { version: '1.20.1', modLoaders: [{ id: 'forge-47.2.0', primary: true }] } }),
    { mc: '1.20.1', loader: 'forge', version: '47.2.0' })
  assert.deepEqual(
    loaderFromCfManifest({ minecraft: { version: '1.21.1', modLoaders: [{ id: 'neoforge-21.1.77' }] } }),
    { mc: '1.21.1', loader: 'neoforge', version: '21.1.77' })
})

test('modpacks: etiquetas de CurseForge y orden de versiones', () => {
  assert.ok(cfClientOnly(['1.20.1', 'Forge', 'Client']))
  assert.ok(!cfClientOnly(['1.20.1', 'Forge', 'Client', 'Server']))
  assert.ok(!cfClientOnly(['1.20.1', 'Forge']))
  assert.deepEqual(sortVersions(['1.19.4', '1.20.1', '26.1', '1.20']), ['26.1', '1.20.1', '1.20', '1.19.4'])
})

test('Java: versiones nuevas de Minecraft (26.x) piden Java 25', () => {
  assert.equal(requiredJava('26.1'), 25)
  assert.equal(requiredJava('1.21.1'), 21)
  assert.equal(requiredJava('1.20.1'), 17)
  assert.equal(requiredJava('1.12.2'), 8)
})
