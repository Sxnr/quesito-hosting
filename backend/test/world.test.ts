import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import zlib from 'zlib'
import { snakeRules, commandsForChange, worldFromDisk } from '../src/minecraft/world'
import { decodeProp, encodeProp, normalizeMotd, validateIcon, welcomeCommands, normalizeWelcome, DEFAULT_WELCOME } from '../src/minecraft/branding'
import { parseChunkyLine, startCommands, estimateChunks } from '../src/minecraft/pregen'

test('versiones con reglas nuevas (snake_case)', () => {
  assert.equal(snakeRules('1.21.4'), false)
  assert.equal(snakeRules('1.21.10'), false)
  assert.equal(snakeRules('1.21.11'), true)
  assert.equal(snakeRules('1.20.1'), false)
  assert.equal(snakeRules('26.1'), true)
  assert.equal(snakeRules('latest'), false)
})

test('comandos de reglas con nombres viejos, nuevos e invertidos', () => {
  assert.deepEqual(commandsForChange({ rule: { key: 'keepInventory', value: true } }, '1.21.4').commands, ['gamerule keepInventory true'])
  assert.deepEqual(commandsForChange({ rule: { key: 'keepInventory', value: true } }, '1.21.11').commands, ['gamerule keep_inventory true'])
  // "Asaltos a aldeas: sí" → disableRaids false en las viejas, raids true en las nuevas
  assert.deepEqual(commandsForChange({ rule: { key: 'raids', value: true } }, '1.20.1').commands, ['gamerule disableRaids false'])
  assert.deepEqual(commandsForChange({ rule: { key: 'raids', value: true } }, '1.21.11').commands, ['gamerule raids true'])
  assert.throws(() => commandsForChange({ rule: { key: 'pvp', value: true } }, '1.21.4'), /no existe/)
  assert.throws(() => commandsForChange({ rule: { key: 'randomTickSpeed', value: '3; stop' as unknown as number } }, '1.21.4'))
  assert.throws(() => commandsForChange({ rule: { key: 'keepInventory', value: 'true' as unknown as boolean } }, '1.21.4'))
  assert.deepEqual(commandsForChange({ time: 'night' }, '1.21.4').commands, ['time set 13000'])
  assert.deepEqual(commandsForChange({ weather: 'rain', weatherMinutes: 5 }, '1.21.4').commands, ['weather rain 300'])
  assert.throws(() => commandsForChange({ weather: 'clear stop' as 'clear' }, '1.21.4'))
  assert.deepEqual(commandsForChange({ border: { size: 2000, centerX: 10, centerZ: -5 } }, '1.21.4').commands, ['worldborder center 10 -5', 'worldborder set 2000'])
})

test('MOTD: escapes de server.properties y colores con &', () => {
  const motd = normalizeMotd('&aHola &lGatito\n&7Línea 2\nlínea 3 se corta')
  assert.equal(motd, '§aHola §lGatito\n§7Línea 2')
  const enc = encodeProp(motd)
  assert.equal(enc, '\\u00A7aHola \\u00A7lGatito\\n\\u00A77L\\u00EDnea 2')
  assert.equal(decodeProp(enc), motd)
  assert.equal(decodeProp('A \\\\ B'), 'A \\ B')
  assert.throws(() => normalizeMotd('x'.repeat(200)))
})

test('ícono: solo PNG de 64×64', () => {
  const png = (w: number, h: number) => {
    const b = Buffer.alloc(40)
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0)
    b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20)
    return b
  }
  validateIcon(png(64, 64))
  assert.throws(() => validateIcon(png(128, 128)), /64×64/)
  assert.throws(() => validateIcon(Buffer.from('GIF89a........................................')), /PNG/)
})

test('bienvenida: tellraw con JSON escapado', () => {
  const w = normalizeWelcome({ ...DEFAULT_WELCOME, enabled: true, message: 'Hola {jugador} "x"', rules: ['No romper\nnada'], title: '' })
  const cmds = welcomeCommands(w, 'Gatito', 3)
  assert.equal(cmds[0], 'tellraw Gatito {"text":"Hola Gatito \\"x\\""}')
  assert.ok(cmds.some((c) => c.includes('No romper nada')))
  assert.ok(cmds.every((c) => !c.includes('\n')))
  assert.deepEqual(welcomeCommands({ ...w, enabled: false }, 'Gatito', 1), [])
})

test('Chunky: avance y comandos', () => {
  assert.deepEqual(parseChunkyLine('[Chunky] Task running for world. Processed: 1234 chunks (12.34%), ETA: 0:01:23, Rate: 45.6 cps, Current: 10, -3'),
    { world: 'world', state: 'running', processed: 1234, percent: 12.34, eta: '0:01:23', rate: 45.6 })
  assert.equal(parseChunkyLine('Task finished for minecraft:overworld. Processed: 900 chunks (100.00%), Total time: 0:00:10')?.state, 'finished')
  assert.equal(parseChunkyLine('Task paused for world_nether.')?.state, 'paused')
  assert.equal(parseChunkyLine('hola'), null)
  assert.deepEqual(startCommands('world', { dimension: 'overworld', shape: 'circle', radius: 1000, center: 'spawn' }),
    ['chunky world world', 'chunky shape circle', 'chunky spawn', 'chunky radius 1000', 'chunky start'])
  assert.throws(() => startCommands('world', { dimension: 'overworld', shape: 'circle', radius: 999999, center: 'spawn' }))
  assert.throws(() => startCommands('world', { dimension: 'overworld', shape: 'circle; stop' as 'circle', radius: 100, center: 'spawn' }))
  assert.equal(estimateChunks('square', 160), 400)
})

test('mundo desde level.dat (sin servidor encendido)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mundo-'))
  fs.writeFileSync(path.join(dir, 'server.properties'), 'level-name=world\ndifficulty=hard\n')
  fs.mkdirSync(path.join(dir, 'world'))
  // NBT mínimo: {"": {Data: {DayTime: long 30000, raining: byte 1, thundering: byte 0, GameRules: {keepInventory: "true"}}}}
  const str = (s: string) => { const b = Buffer.from(s); const l = Buffer.alloc(2); l.writeUInt16BE(b.length); return Buffer.concat([l, b]) }
  const tag = (t: number, name: string, payload: Buffer) => Buffer.concat([Buffer.from([t]), str(name), payload])
  const long = Buffer.alloc(8); long.writeBigInt64BE(30000n)
  const rules = Buffer.concat([tag(8, 'keepInventory', str('true')), tag(8, 'disableRaids', str('true')), Buffer.from([0])])
  const data = Buffer.concat([tag(4, 'DayTime', long), tag(1, 'raining', Buffer.from([1])), tag(1, 'thundering', Buffer.from([0])), tag(10, 'GameRules', rules), Buffer.from([0])])
  const root = tag(10, '', Buffer.concat([tag(10, 'Data', data), Buffer.from([0])]))
  fs.writeFileSync(path.join(dir, 'world', 'level.dat'), zlib.gzipSync(root))
  const w = worldFromDisk(dir, { version: '1.21.4', properties: { difficulty: 'hard' } })
  assert.equal(w.difficulty, 'hard')
  assert.equal(w.daytime, 6000)
  assert.equal(w.day, 2)
  assert.equal(w.weather, 'rain')
  assert.equal(w.rules.find((r) => r.key === 'keepInventory')?.value, true)
  assert.equal(w.rules.find((r) => r.key === 'raids')?.value, false)
  assert.equal(w.rules.find((r) => r.key === 'pvp')?.supported, false)
  fs.rmSync(dir, { recursive: true, force: true })
})
