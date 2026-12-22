import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import * as fm from '../src/utils/fileManager'
import { rcloneConfig, parseToken, sha256File, FOLDER, BWLIMIT } from '../src/services/backupGuard'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'qh-'))

test('papelera: borrar, listar, restaurar (con nombre libre) y vaciar', () => {
  const base = tmp()
  fs.mkdirSync(path.join(base, 'config'))
  fs.writeFileSync(path.join(base, 'config', 'a.yml'), 'uno')
  fs.writeFileSync(path.join(base, 'server.properties'), 'motd=hola')
  const r = fm.trash(base, ['config/a.yml', 'server.properties'], 'pancho')
  assert.deepEqual(r, { trashed: 2, deleted: 0 })
  assert.ok(!fs.existsSync(path.join(base, 'server.properties')))
  // No se ve en el listado ni se puede tocar por ruta
  assert.ok(!fm.list(base).some(e => e.name === fm.TRASH_DIR))
  assert.throws(() => fm.readText(base, `${fm.TRASH_DIR}/x/meta.json`))
  const items = fm.listTrash(base)
  assert.equal(items.length, 2)
  assert.equal(items.find(i => i.name === 'a.yml')?.path, 'config/a.yml')
  assert.equal(items[0].by, 'pancho')
  // Si ya hay otro con el mismo nombre, se restaura al lado
  fs.writeFileSync(path.join(base, 'server.properties'), 'nuevo')
  const to = fm.restoreTrash(base, items.find(i => i.name === 'server.properties')!.id)
  assert.notEqual(to, 'server.properties')
  assert.equal(fs.readFileSync(path.join(base, to), 'utf8'), 'motd=hola')
  assert.throws(() => fm.restoreTrash(base, '../../etc'))
  assert.equal(fm.purgeTrash(base), 1)
  assert.equal(fm.listTrash(base).length, 0)
  fs.rmSync(base, { recursive: true, force: true })
})

test('papelera: lo viejo vence a los 7 días', () => {
  const base = tmp()
  fs.writeFileSync(path.join(base, 'x.txt'), 'x')
  fm.trash(base, ['x.txt'])
  const [it] = fm.listTrash(base)
  const metaFile = path.join(base, fm.TRASH_DIR, it.id, 'meta.json')
  const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'))
  meta.deletedAt = new Date(Date.now() - 8 * 86400_000).toISOString()
  fs.writeFileSync(metaFile, JSON.stringify(meta))
  assert.ok(fm.expireTrash(base) > 0)
  assert.equal(fm.listTrash(base).length, 0)
  fs.rmSync(base, { recursive: true, force: true })
})

test('historial de versiones al guardar y restaurar', () => {
  const base = tmp()
  fm.writeText(base, 'server.properties', 'v1')
  fm.writeText(base, 'server.properties', 'v2')
  fm.writeText(base, 'server.properties', 'v2') // igual: no crea versión
  fm.writeText(base, 'server.properties', 'v3')
  const vs = fm.listVersions(base, 'server.properties')
  assert.equal(vs.length, 2)
  assert.equal(fm.readVersion(base, 'server.properties', vs[0].id), 'v2')
  assert.equal(fm.readVersion(base, 'server.properties', vs[1].id), 'v1')
  fm.restoreVersion(base, 'server.properties', vs[1].id)
  assert.equal(fs.readFileSync(path.join(base, 'server.properties'), 'utf8'), 'v1')
  assert.equal(fm.listVersions(base, 'server.properties').length, 3) // v3 quedó guardada
  assert.throws(() => fm.readVersion(base, 'server.properties', '../../x'))
  assert.ok(!fm.list(base).some(e => e.name === fm.VERSIONS_DIR))
  fs.rmSync(base, { recursive: true, force: true })
})

test('rclone: token pegado y config', () => {
  const pasted = 'Paste the following into your remote machine --->\n{"access_token":"ya29.x","token_type":"Bearer","refresh_token":"1//r","expiry":"2026-01-01T00:00:00Z"}\n<---End paste'
  assert.equal(JSON.parse(parseToken(pasted)).refresh_token, '1//r')
  assert.throws(() => parseToken('hola'))
  assert.throws(() => parseToken('{"foo":1}'))
  const drive = rcloneConfig('drive', pasted)
  assert.match(drive, /^\[quesito\]\ntype = drive\nscope = drive.file\ntoken = \{/)
  assert.match(rcloneConfig('dropbox', pasted), /type = dropbox/)
  const custom = rcloneConfig('custom', '[mio]\ntype = s3\nprovider = Other\naccess_key_id = abc\n[otro]\ntype = local')
  assert.equal(custom, '[quesito]\ntype = s3\nprovider = Other\naccess_key_id = abc\n')
  assert.throws(() => rcloneConfig('custom', 'provider = x'))
  assert.throws(() => rcloneConfig('custom', 'type = s3\n$(rm -rf /)'))
  assert.ok(FOLDER.test('Quesito Hosting') && FOLDER.test('backups/casa') && !FOLDER.test('../x') && !FOLDER.test(''))
  assert.ok(BWLIMIT.test('2M') && BWLIMIT.test('500K') && BWLIMIT.test('1.5M') && !BWLIMIT.test('2 MB') && !BWLIMIT.test('-1'))
})

test('sha256 de un archivo', async () => {
  const d = tmp()
  fs.writeFileSync(path.join(d, 'a'), 'abc')
  assert.equal(await sha256File(path.join(d, 'a')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  fs.rmSync(d, { recursive: true, force: true })
})
