import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import crypto from 'crypto'
import AdmZip from 'adm-zip'
import { downloadWorld, listWorldFiles, searchWorlds } from '../src/minecraft/worldStore'
import { importMinecraftWorld } from '../src/minecraft/worldImport'

const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch; delete process.env.CURSEFORGE_API_KEY })

function zipWorld(): Buffer {
  const z = new AdmZip()
  z.addFile('MiMapa/level.dat', Buffer.from('fake'))
  z.addFile('MiMapa/region/r.0.0.mca', Buffer.from('x'))
  return z.toBuffer()
}

function mockCf(opts: { classId?: number; downloadUrl?: string | null; body?: Buffer; sha1?: string }) {
  const body = opts.body ?? zipWorld()
  const seen: string[] = []
  globalThis.fetch = (async (input: string | URL) => {
    const url = String(input)
    seen.push(url)
    const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } })
    if (url.includes('/mods/search')) return json({ data: [{ id: 55, name: 'Parkour Gatuno', slug: 'parkour-gatuno', summary: 'Saltos', downloadCount: 9, classId: 17, latestFilesIndexes: [{ gameVersion: '1.20.1' }, { gameVersion: 'Forge' }] }], pagination: { totalCount: 1 } })
    if (/\/mods\/55\/files\/77$/.test(url)) return json({ data: { id: 77, modId: 55, displayName: 'v2', fileName: 'parkour.zip', fileDate: '2025-01-01', fileLength: body.length, downloadUrl: opts.downloadUrl === undefined ? 'https://edge.forgecdn.net/files/parkour.zip' : opts.downloadUrl, gameVersions: ['1.20.1'], hashes: [{ algo: 1, value: opts.sha1 ?? crypto.createHash('sha1').update(body).digest('hex') }] } })
    if (/\/mods\/55\/files\?/.test(url)) return json({ data: [{ id: 77, modId: 55, displayName: 'v2', fileName: 'parkour.zip', fileDate: '2025-01-01', fileLength: 2_097_152, downloadUrl: null, gameVersions: ['1.20.1', 'Forge'], hashes: [] }] })
    if (/\/mods\/55$/.test(url)) return json({ data: { id: 55, name: 'Parkour Gatuno', slug: 'parkour-gatuno', summary: '', downloadCount: 9, classId: opts.classId ?? 17 } })
    if (url.startsWith('https://edge.forgecdn.net/')) return new Response(new Uint8Array(body), { status: 200, headers: { 'content-length': String(body.length) } })
    return new Response('no', { status: 404 })
  }) as typeof fetch
  return seen
}

test('tienda de mundos: sin clave avisa', async () => {
  await assert.rejects(searchWorlds(''), /CURSEFORGE_API_KEY/)
})

test('tienda de mundos: buscar, versiones y descargar', async () => {
  process.env.CURSEFORGE_API_KEY = 'k'
  const seen = mockCf({})
  const r = await searchWorlds('parkour', 0, '1.20.1')
  assert.equal(r.hits[0].title, 'Parkour Gatuno')
  assert.deepEqual(r.hits[0].gameVersions, ['1.20.1'])
  assert.match(seen[0], /classId=17/)
  assert.match(seen[0], /gameVersion=1\.20\.1/)

  const files = await listWorldFiles('55')
  assert.equal(files[0].downloadable, false)
  assert.equal(files[0].sizeMb, 2)

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-'))
  const dl = await downloadWorld('55', '77', path.join(dir, 'tmp'))
  assert.ok(dl.file.endsWith('.zip'))
  fs.writeFileSync(path.join(dir, 'server.properties'), 'level-name=world\n')
  const imp = await importMinecraftWorld(dir, dl.file, 'world')
  assert.equal(imp.worldName, 'world')
  assert.ok(fs.existsSync(path.join(dir, 'world', 'level.dat')))
  fs.rmSync(dir, { recursive: true, force: true })
})

test('tienda de mundos: rechaza lo que no corresponde', async () => {
  process.env.CURSEFORGE_API_KEY = 'k'
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws-'))
  mockCf({ classId: 6 })
  await assert.rejects(downloadWorld('55', '77', dir), /no es un mundo/)
  mockCf({ downloadUrl: null })
  await assert.rejects(downloadWorld('55', '77', dir), /no permite descargarlo/)
  mockCf({ downloadUrl: 'https://evil.example.com/x.zip' })
  await assert.rejects(downloadWorld('55', '77', dir), /no permitido/)
  mockCf({ sha1: '0'.repeat(40) })
  await assert.rejects(downloadWorld('55', '77', dir), /huella/)
  await assert.rejects(downloadWorld('../1', '77', dir), /inválido/)
  assert.deepEqual(fs.readdirSync(dir), [], 'no deja archivos a medias')
  fs.rmSync(dir, { recursive: true, force: true })
})
