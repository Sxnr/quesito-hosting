import { test } from 'node:test'
import assert from 'node:assert/strict'
import { validateEvent, fmtDuration, EventError } from '../src/minecraft/events'
import { translateGamerule } from '../src/minecraft/world'

test('eventos: validación', () => {
  const v = validateEvent({
    name: '  Lluvia de diamantes ', cron: '0 21 * * 5', duration_minutes: 60, remind_minutes: 10,
    start_commands: '/give @a diamond 3\n\n  gamerule keepInventory true' as unknown as string[],
    end_commands: ['gamerule keepInventory false'], stop_after: true,
  })
  assert.equal(v.name, 'Lluvia de diamantes')
  assert.deepEqual(v.start_commands, ['give @a diamond 3', 'gamerule keepInventory true'])
  assert.equal(v.stop_after, false, 'apagar después solo si el evento enciende el servidor')
  assert.throws(() => validateEvent({ name: 'x', cron: '0 21 * *' }), EventError)
  assert.throws(() => validateEvent({ name: 'x', cron: '99 99 * * *' }), EventError)
  assert.throws(() => validateEvent({ name: '', cron: '0 21 * * 5' }), EventError)
  assert.throws(() => validateEvent({ name: 'x', cron: '0 21 * * 5', start_commands: ['stop'] }), /no se permite/)
  assert.throws(() => validateEvent({ name: 'x', cron: '0 21 * * 5', start_commands: ['op Gatito'] }), /no se permite/)
  assert.throws(() => validateEvent({ name: 'x', cron: '0 21 * * 5', duration_minutes: 0 }), EventError)
  assert.throws(() => validateEvent({ name: 'x', cron: '0 21 * * 5', start_commands: Array(21).fill('say hola') }), /Máximo/)
})

test('eventos: duración legible', () => {
  assert.equal(fmtDuration(45), '45 min')
  assert.equal(fmtDuration(60), '1 h')
  assert.equal(fmtDuration(90), '1 h 30 min')
})

test('gamerules traducidas a la versión', () => {
  assert.equal(translateGamerule('gamerule doDaylightCycle false', '1.21.4'), 'gamerule doDaylightCycle false')
  assert.equal(translateGamerule('gamerule doDaylightCycle false', '1.21.11'), 'gamerule advance_time false')
  assert.equal(translateGamerule('gamerule advance_time true', '1.20.1'), 'gamerule doDaylightCycle true')
  // raids ↔ disableRaids (invertido)
  assert.equal(translateGamerule('gamerule raids false', '1.21.4'), 'gamerule disableRaids true')
  assert.equal(translateGamerule('gamerule disableRaids true', '26.1'), 'gamerule raids false')
  assert.equal(translateGamerule('gamerule raids true', '26.1'), 'gamerule raids true')
  // pvp no es gamerule antes de 1.21.11 → se salta
  assert.equal(translateGamerule('gamerule pvp false', '1.21.4'), null)
  // Otros comandos pasan igual
  assert.equal(translateGamerule('give @a diamond 3', '1.21.4'), 'give @a diamond 3')
  assert.equal(translateGamerule('gamerule algoRaro 5', '1.21.4'), 'gamerule algoRaro 5')
})
