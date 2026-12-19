import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import zlib from 'zlib'
import { parseNbt, get } from '../src/utils/nbt'
import { assertName, commandsFor, editListOffline, offlineUuid, playerDetail, snapshot, worldSpawn, writeProperties } from '../src/minecraft/players'

// ── NBT mínimo escrito a mano ──────────────────────────────
function nbt(): Buffer {
  const parts: Buffer[] = []
  const str = (s: string) => { const b = Buffer.from(s, 'utf8'); const l = Buffer.alloc(2); l.writeUInt16BE(b.length); return Buffer.concat([l, b]) }
  const tag = (type: number, name: string) => Buffer.concat([Buffer.from([type]), str(name)])
  const i32 = (n: number) => { const b = Buffer.alloc(4); b.writeInt32BE(n); return b }
  const f32 = (n: number) => { const b = Buffer.alloc(4); b.writeFloatBE(n); return b }
  const f64 = (n: number) => { const b = Buffer.alloc(8); b.writeDoubleBE(n); return b }
  parts.push(tag(10, ''))                       // raíz
  parts.push(tag(10, 'Data'))
  parts.push(tag(3, 'SpawnX'), i32(12), tag(3, 'SpawnY'), i32(70), tag(3, 'SpawnZ'), i32(-5))
  parts.push(Buffer.from([0]))                  // fin Data
  parts.push(tag(9, 'Pos'), Buffer.from([6]), i32(3), f64(1.4), f64(64), f64(-20.6))
  parts.push(tag(3, 'playerGameType'), i32(1))
  parts.push(tag(5, 'Health'), f32(17.5))
  parts.push(tag(8, 'Dimension'), str('minecraft:the_nether'))
  parts.push(Buffer.from([0]))                  // fin raíz
  return zlib.gzipSync(Buffer.concat(parts))
}

test('NBT: lee compuestos, listas, números y texto (gzip)', () => {
  const n = parseNbt(nbt())
  assert.equal(get(n, 'Data', 'SpawnY'), 70)
  assert.deepEqual(get(n, 'Pos'), [1.4, 64, -20.6])
  assert.equal(get(n, 'Dimension'), 'minecraft:the_nether')
  assert.throws(() => parseNbt(Buffer.from([10, 0])), /truncado/)
})

test('UUID offline igual al de Minecraft', () => {
  assert.equal(offlineUuid('Notch'), 'b50ad385-829d-3141-a216-7e7d7539ba7f')
})

test('nombres: Java y Bedrock sí; comandos colados no', () => {
  assert.equal(assertName('Steve_01'), 'Steve_01')
  assert.equal(assertName('.BedrockGuy'), '.BedrockGuy')
  for (const bad of ['', 'a b', 'x;stop', 'nombre\nstop', 'muy_largo_para_minecraft', 42]) assert.throws(() => assertName(bad))
})

test('acciones: arman el comando y no dejan inyectar otro', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pl-'))
  assert.deepEqual(commandsFor('Steve', { action: 'gamemode', mode: 'creative' }, dir).commands, ['gamemode creative Steve'])
  assert.deepEqual(commandsFor('Steve', { action: 'give', item: 'diamond', count: 99999 }, dir).commands, ['give Steve minecraft:diamond 6400'])
  assert.deepEqual(commandsFor('Steve', { action: 'msg', text: 'hola\nstop' }, dir).commands, ['tell Steve hola stop'])
  assert.deepEqual(commandsFor('Steve', { action: 'tp-coords', x: 1, y: '64', z: -3.333, dimension: 'minecraft:the_end' }, dir).commands,
    ['execute in minecraft:the_end run tp Steve 1 64 -3.33'])
  assert.throws(() => commandsFor('Steve', { action: 'gamemode', mode: 'creative\nstop' }, dir))
  assert.throws(() => commandsFor('Steve', { action: 'give', item: 'diamond 64\nop x' }, dir))
  assert.throws(() => commandsFor('Steve', { action: 'tp-coords', x: 'NaN', y: 1, z: 1 }, dir))
  assert.throws(() => commandsFor('Steve', { action: 'tp-coords', x: 1, y: 1, z: 1, dimension: 'x; stop' }, dir))
  assert.throws(() => commandsFor('Steve', { action: 'group', group: 'vip stop' }, dir))
  assert.throws(() => commandsFor('Steve', { action: 'rm -rf' }, dir))
  assert.throws(() => commandsFor('Steve', { action: 'tp-spawn' }, dir), /punto de aparición/)
})

test('lista de jugadores: junta caché, OP, whitelist, baneos y datos guardados', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pl-'))
  fs.writeFileSync(path.join(dir, 'server.properties'), '#x\nlevel-name=mundo\nonline-mode=false\nwhite-list=true\nmax-players=8\n')
  const u = offlineUuid('Steve')
  fs.writeFileSync(path.join(dir, 'usercache.json'), JSON.stringify([{ name: 'Steve', uuid: u }]))
  fs.mkdirSync(path.join(dir, 'mundo', 'playerdata'), { recursive: true })
  fs.mkdirSync(path.join(dir, 'mundo', 'stats'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'mundo', 'level.dat'), nbt())
  fs.writeFileSync(path.join(dir, 'mundo', 'playerdata', `${u}.dat`), nbt())
  fs.writeFileSync(path.join(dir, 'mundo', 'stats', `${u}.json`), JSON.stringify({ stats: {
    'minecraft:custom': { 'minecraft:play_time': 72000, 'minecraft:deaths': 3, 'minecraft:walk_one_cm': 150000, 'minecraft:sprint_one_cm': 50000 },
    'minecraft:mined': { 'minecraft:stone': 10, 'minecraft:dirt': 5 },
  } }))

  await editListOffline(dir, 'op', 'Steve', { level: 2, by: 'test' })
  await editListOffline(dir, 'whitelist-add', 'Alex', { by: 'test' })
  await editListOffline(dir, 'ban', 'Griefer', { reason: 'grief', by: 'test' })
  await editListOffline(dir, 'pardon', 'Griefer', { by: 'test' })
  await editListOffline(dir, 'ban', 'Malo', { by: 'test' })

  const s = snapshot(dir, null, { software: 'paper', version: '1.21.4' })
  assert.equal(s.whitelistEnabled, true)
  assert.equal(s.onlineMode, false)
  assert.equal(s.maxPlayers, 8)
  const by = Object.fromEntries(s.players.map((p) => [p.name, p]))
  assert.equal(by.Steve.op, 2)
  assert.equal(by.Alex.whitelisted, true)
  assert.equal(by.Alex.uuid, offlineUuid('Alex'))
  assert.equal(by.Griefer, undefined)
  assert.ok(by.Malo.banned)
  assert.ok(by.Steve.lastSeen)

  const d = playerDetail(dir, u)
  assert.equal(d.stats?.playTimeTicks, 72000)
  assert.equal(d.stats?.deaths, 3)
  assert.equal(d.stats?.blocksMined, 15)
  assert.equal(d.stats?.distanceCm, 200000)
  assert.equal(d.data?.gamemode, 'creative')
  assert.equal(d.data?.health, 17.5)
  assert.deepEqual(d.data?.pos, [1, 64, -21])
  assert.deepEqual(worldSpawn(dir), { x: 12, y: 70, z: -5 })
  assert.throws(() => playerDetail(dir, '../../etc/passwd'))
})

test('server.properties: cambia solo las claves pedidas', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pl-'))
  fs.writeFileSync(path.join(dir, 'server.properties'), '#comentario\nmotd=Hola\nwhite-list=false\n')
  writeProperties(dir, { 'white-list': 'true', 'enforce-whitelist': 'true\nop=x' })
  const out = fs.readFileSync(path.join(dir, 'server.properties'), 'utf8')
  assert.equal(out, '#comentario\nmotd=Hola\nwhite-list=true\nenforce-whitelist=true op=x\n')
})
