import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseTypeList, parseChunkLists, isEntityLine, entityVerdict, scanEntities } from '../src/minecraft/entities'

const LIST = ['Total Ticking: 47, Total Non-Ticking: 75', '  24 (5) : minecraft:cow', '  5 (15) : minecraft:creeper', '  3 (0) : minecraft:item',
  '* First number is ticking entities, second number is non-ticking entities']
const CHUNKS = ['Entity: minecraft:cow Total Ticking: 24, Total Non-Ticking: 5', '  21: 0, 0 (Ticking)', '  2: 0, -1 (Ticking)', '  1: -1, 3 (Non-Ticking)',
  'Entity: minecraft:creeper Total Ticking: 5, Total Non-Ticking: 15', '  3: 0, 0 (Ticking)', '  7: 4, 4 (Non-Ticking)']

test('lee la lista por tipo de "paper entity list"', () => {
  const r = parseTypeList(LIST)
  assert.equal(r.ticking, 47); assert.equal(r.idle, 75)
  assert.deepEqual(r.types[0], { type: 'minecraft:cow', ticking: 24, idle: 5, total: 29 })
  assert.equal(r.types.length, 3)
  assert.ok(LIST.every(isEntityLine))
})

test('junta los chunks de varios tipos', () => {
  const c = parseChunkLists(CHUNKS, 'world').sort((a, b) => b.total - a.total)
  assert.equal(c[0].cx, 0); assert.equal(c[0].cz, 0); assert.equal(c[0].total, 24)
  assert.deepEqual(c[0].types, { 'minecraft:cow': 21, 'minecraft:creeper': 3 })
  assert.equal(c[0].x, 8); assert.equal(c[0].z, 8)
  const idle = c.find((x) => x.cx === 4)!
  assert.equal(idle.ticking, false); assert.equal(idle.total, 7)
})

test('veredicto y escaneo completo con una consola falsa', async () => {
  assert.match(entityVerdict({ total: 400, types: [], chunks: [{ world: 'world', cx: 1, cz: 1, x: 24, z: 24, total: 200, ticking: true, types: {} }] }), /200 entidades/)
  assert.match(entityVerdict({ total: 10, types: [], chunks: [] }), /Nada fuera de lo normal/)
  const fake = async (cmd: string | string[]) => (Array.isArray(cmd) ? CHUNKS : cmd.endsWith('world') ? LIST : [])
  const r = await scanEntities(fake, ['world', 'world_nether'])
  assert.equal(r.total, 122); assert.equal(r.worlds.length, 1)
  assert.equal(r.chunks[0].total, 24)
})
