import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import crypto from 'crypto'
import AdmZip from 'adm-zip'
import { buildPack, mrpackIndex, packFileName, scanMods, sideOf, signPackLink, titleFromFile, verifyPackLink } from '../src/minecraft/modpackExport'

const realFetch = globalThis.fetch
afterEach(() => { globalThis.fetch = realFetch })
const SECRET = 'x'.repeat(48)

test('pack de amigos: enlace firmado', () => {
  const exp = new Date(Date.now() + 3600_000)
  const t = signPackLink(SECRET, 12, 3, exp)
  const v = verifyPackLink(SECRET, t)
  assert.equal(v?.id, 12)
  assert.equal(v?.rev, 3)
  assert.equal(verifyPackLink('y'.repeat(48), t), null, 'otro secreto')
  assert.equal(verifyPackLink(SECRET, t.slice(0, -2) + 'AA'), null, 'firma alterada')
  const [p, s] = t.split('.')
  const forged = Buffer.from(Buffer.from(p, 'base64url').toString().replace(/^12\./, '13.')).toString('base64url')
  assert.equal(verifyPackLink(SECRET, `${forged}.${s}`), null, 'otro servidor')
  assert.equal(verifyPackLink(SECRET, signPackLink(SECRET, 12, 3, new Date(Date.now() - 1000))), null, 'vencido')
  assert.equal(verifyPackLink(SECRET, 'basura'), null)
})

test('pack de amigos: utilidades', () => {
  assert.equal(sideOf({ client_side: 'unsupported', server_side: 'required' }), 'server')
  assert.equal(sideOf({ client_side: 'required', server_side: 'unsupported' }), 'client')
  assert.equal(sideOf({ client_side: 'optional', server_side: 'optional' }), 'both')
  assert.equal(titleFromFile('fabric-api-0.92.13+1.20.1.jar'), 'fabric api')
  assert.equal(packFileName('Mi Server ñandú 🐱', 'mrpack'), 'Mi-Server-nandu-mods.mrpack')
})

test('pack de amigos: escanea, clasifica y arma el .mrpack', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-'))
  fs.mkdirSync(path.join(dir, 'mods'))
  const jar = (n: string, c: string) => { fs.writeFileSync(path.join(dir, 'mods', n), c); return crypto.createHash('sha1').update(c).digest('hex') }
  const a = jar('sodium-0.5.jar', 'A'), b = jar('ledger-1.3.jar', 'B')
  jar('casero.jar', 'C')
  globalThis.fetch = (async (input: string | URL) => {
    const url = String(input)
    const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200 })
    if (url.endsWith('/version_files')) return json({
      [a]: { project_id: 'P1', files: [{ url: 'https://cdn.modrinth.com/a.jar', filename: 'sodium-0.5.jar', size: 1, hashes: { sha1: a } }] },
      [b]: { project_id: 'P2', files: [{ url: 'https://cdn.modrinth.com/b.jar', filename: 'ledger-1.3.jar', size: 1, hashes: { sha1: b } }] },
    })
    if (url.includes('/projects?ids=')) return json([
      { id: 'P1', title: 'Sodium', client_side: 'required', server_side: 'unsupported' },
      { id: 'P2', title: 'Ledger', client_side: 'unsupported', server_side: 'required' },
    ])
    return new Response('no', { status: 404 })
  }) as typeof fetch

  const info = await scanMods(dir, { loader: 'fabric', loaderVersion: '0.16.9', mcVersion: '1.20.1' })
  assert.equal(info.supported, true)
  assert.equal(info.included, 2)
  assert.equal(info.skipped, 1)
  const by = Object.fromEntries(info.mods.map((m) => [m.file, m]))
  assert.equal(by['ledger-1.3.jar'].side, 'server')
  assert.equal(by['casero.jar'].side, 'unknown')
  assert.equal(by['casero.jar'].url, null)

  const idx = mrpackIndex(info, 'Mi server')
  assert.deepEqual(idx.dependencies, { minecraft: '1.20.1', 'fabric-loader': '0.16.9' })
  assert.deepEqual(idx.files.map((f) => f.path), ['mods/sodium-0.5.jar'])

  const out = path.join(dir, 'p.mrpack')
  await new Promise((res, rej) => buildPack(dir, info, 'Mi server', 'mrpack').pipe(fs.createWriteStream(out)).on('finish', res).on('error', rej))
  const names = new AdmZip(out).getEntries().map((e) => e.entryName).sort()
  assert.deepEqual(names, ['modrinth.index.json', 'overrides/mods/casero.jar'])

  const out2 = path.join(dir, 'p.zip')
  await new Promise((res, rej) => buildPack(dir, info, 'Mi server', 'zip').pipe(fs.createWriteStream(out2)).on('finish', res).on('error', rej))
  const names2 = new AdmZip(out2).getEntries().map((e) => e.entryName).sort()
  assert.deepEqual(names2, ['LEEME.txt', 'mods/casero.jar', 'mods/sodium-0.5.jar'])

  // Con plugins no aplica
  const paper = await scanMods(dir, { loader: null, loaderVersion: null, mcVersion: '1.21.4' })
  assert.equal(paper.supported, false)
  fs.rmSync(dir, { recursive: true, force: true })
})
