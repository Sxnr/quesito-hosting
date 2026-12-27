import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { offlineUuid, loadVerdict, cleanBotFiles, botNames, type LoadPoint } from '../src/minecraft/loadTest'

const pt = (bots: number, tps: number | null): LoadPoint => ({ at: 0, bots, tps, mspt: null, cpu: null, ramMb: null, botsCpu: null, load: 0 })

test('UUID de jugador sin cuenta igual al de Minecraft', () => {
  assert.equal(offlineUuid('Notch'), 'b50ad385-829d-3141-a216-7e7d7539ba7f')
})

test('veredicto: hasta cuántos bots fue fluido', () => {
  assert.equal(loadVerdict([])?.level, undefined)
  const ok = loadVerdict([pt(5, 20), pt(20, 19.8), pt(40, 19.5)])!
  assert.equal(ok.level, 'ok'); assert.equal(ok.stableBots, 40)
  // un bajón suelto no cuenta; dos seguidos sí
  const bad = loadVerdict([pt(10, 20), pt(30, 17), pt(40, 19.9), pt(60, 16), pt(70, 14)])!
  assert.equal(bad.level, 'bad'); assert.equal(bad.stableBots, 40); assert.equal(bad.minTps, 14)
  assert.match(bad.text, /60/)
})

test('borra los archivos que dejan los bots y nada más', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'carga-'))
  fs.writeFileSync(path.join(dir, 'server.properties'), 'level-name=mundo\n')
  for (const d of ['playerdata', 'stats', 'advancements']) fs.mkdirSync(path.join(dir, 'mundo', d), { recursive: true })
  const [b1] = botNames(2)
  const u = offlineUuid(b1)
  fs.writeFileSync(path.join(dir, 'mundo/playerdata', `${u}.dat`), 'x')
  fs.writeFileSync(path.join(dir, 'mundo/stats', `${u}.json`), '{}')
  fs.writeFileSync(path.join(dir, 'mundo/playerdata', 'jugador-real.dat'), 'x')
  assert.equal(cleanBotFiles(dir, botNames(2)), 2)
  assert.ok(fs.existsSync(path.join(dir, 'mundo/playerdata', 'jugador-real.dat')))
  fs.rmSync(dir, { recursive: true, force: true })
})
