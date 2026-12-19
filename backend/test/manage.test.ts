import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { archiveSeason, checkVersionChange, cloneFilter, compareVersions, copyServer, deleteSeason, listSeasons, restoreSeason, wizardProperties } from '../src/minecraft/manage'
import { readProperties } from '../src/minecraft/players'
import { expiryFrom } from '../src/routes/minecraftManage'

test('asistente: propiedades validadas', () => {
  assert.deepEqual(wizardProperties({ gamemode: 'creative', maxPlayers: 10, pvp: false, whitelist: true, levelType: 'flat', seed: 'gatito' }), {
    gamemode: 'creative', 'max-players': '10', pvp: 'false', 'white-list': 'true', 'enforce-whitelist': 'true', 'level-type': 'minecraft\\:flat', 'level-seed': 'gatito',
  })
  assert.equal(wizardProperties({ hardcore: true, difficulty: 'easy' }).difficulty, 'hard')
  assert.throws(() => wizardProperties({ gamemode: 'god' }))
  assert.throws(() => wizardProperties({ maxPlayers: 0 }))
  assert.throws(() => wizardProperties({ pvp: 'true' as unknown as boolean }))
  assert.equal(wizardProperties({ seed: 'a\nb=c' })['level-seed'], 'a b=c')
})

test('versiones y cambios permitidos', () => {
  assert.equal(compareVersions('1.21.4', '1.20.1'), 1)
  assert.equal(compareVersions('1.21', '1.21.0'), 0)
  assert.equal(compareVersions('26.1', '1.21.11'), 1)
  assert.equal(checkVersionChange({ software: 'paper', version: '1.21.1' }, { software: 'purpur', version: '1.21.4' }).ok, true)
  assert.equal(checkVersionChange({ software: 'paper', version: '1.21.1' }, { software: 'fabric', version: '1.21.1' }).ok, false)
  assert.equal(checkVersionChange({ software: 'vanilla', version: '1.21.1' }, { software: 'paper', version: '1.21.1' }).ok, true)
  const down = checkVersionChange({ software: 'paper', version: '1.21.4' }, { software: 'paper', version: '1.20.6' })
  assert.equal(down.ok, true)
  assert.equal(down.downgrade, true)
  assert.equal(checkVersionChange({ software: 'paper', version: '1.21.4' }, { software: 'paper', version: '1.21.4' }).ok, false)
  assert.equal(checkVersionChange({ software: 'paper', version: '1.21.4' }, { software: 'paper', version: '1.21.4; rm' }).ok, false)
})

test('duración de los temporales', () => {
  assert.equal(expiryFrom(null), null)
  assert.equal(expiryFrom(0), null)
  const d = expiryFrom(2) as Date
  assert.ok(Math.abs(d.getTime() - Date.now() - 2 * 3600_000) < 5000)
  assert.throws(() => expiryFrom(0.1))
  assert.throws(() => expiryFrom(24 * 365))
})

function fakeServer(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mc-'))
  fs.writeFileSync(path.join(dir, 'server.properties'), 'level-name=world\nlevel-seed=123\nserver-port=25565\n')
  for (const w of ['world', 'world_nether']) {
    fs.mkdirSync(path.join(dir, w, 'region'), { recursive: true })
    fs.writeFileSync(path.join(dir, w, 'level.dat'), w)
  }
  fs.writeFileSync(path.join(dir, 'world', 'session.lock'), 'x')
  fs.mkdirSync(path.join(dir, 'logs')); fs.writeFileSync(path.join(dir, 'logs', 'latest.log'), 'log')
  fs.mkdirSync(path.join(dir, 'plugins')); fs.writeFileSync(path.join(dir, 'plugins', 'A.jar'), 'jar')
  return dir
}

test('clonar con y sin mundo', async () => {
  const src = fakeServer()
  const a = src + '-con'
  const b = src + '-sin'
  await copyServer(src, a, true)
  await copyServer(src, b, false)
  assert.ok(fs.existsSync(path.join(a, 'world', 'level.dat')))
  assert.ok(!fs.existsSync(path.join(a, 'world', 'session.lock')))
  assert.ok(!fs.existsSync(path.join(a, 'logs')))
  assert.ok(fs.existsSync(path.join(a, 'plugins', 'A.jar')))
  assert.ok(!fs.existsSync(path.join(b, 'world')))
  assert.ok(fs.existsSync(path.join(b, 'plugins', 'A.jar')))
  await assert.rejects(() => copyServer(src, a, true))
  assert.equal(cloneFilter(src, true)(path.join(src, 'quesito-temporadas', 'x')), false)
  for (const d of [src, a, b]) fs.rmSync(d, { recursive: true, force: true })
})

test('temporadas: guardar, volver y borrar', () => {
  const dir = fakeServer()
  const s1 = archiveSeason(dir, { name: 'Temporada 1 ñandú', version: '1.21.4', newSeed: '999' })
  assert.ok(!fs.existsSync(path.join(dir, 'world')))
  assert.equal(readProperties(dir)['level-seed'], '999')
  assert.equal(listSeasons(dir).length, 1)
  assert.equal(listSeasons(dir)[0].seed, '123')
  assert.match(s1.id, /^[a-z0-9-]+$/)

  // mundo nuevo de la temporada 2
  fs.mkdirSync(path.join(dir, 'world')); fs.writeFileSync(path.join(dir, 'world', 'level.dat'), 'nuevo')
  const { saved } = restoreSeason(dir, s1.id, '1.21.4')
  assert.ok(saved)
  assert.equal(fs.readFileSync(path.join(dir, 'world', 'level.dat'), 'utf8'), 'world')
  assert.equal(readProperties(dir)['level-seed'], '123')
  const left = listSeasons(dir)
  assert.equal(left.length, 1)
  assert.throws(() => restoreSeason(dir, '../../etc', '1.21.4'))
  deleteSeason(dir, left[0].id)
  assert.equal(listSeasons(dir).length, 0)
  fs.rmSync(dir, { recursive: true, force: true })
})
