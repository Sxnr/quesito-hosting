// Modos y horarios: ventanas horarias, ahorro nocturno, apagado programado y mantenimiento
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { inWindow, nextAt, ModesService, type ModesDeps } from '../src/services/modes'
import { inMaintenance, setMaintenance } from '../src/utils/maintenance'

const at = (s: string) => new Date(s) // hora local

test('ventanas horarias (también cruzando la medianoche)', () => {
  assert.equal(inWindow(at('2026-01-05T02:30:00'), '01:00', '08:00'), true)
  assert.equal(inWindow(at('2026-01-05T08:00:00'), '01:00', '08:00'), false)
  assert.equal(inWindow(at('2026-01-05T23:30:00'), '23:00', '07:00'), true)
  assert.equal(inWindow(at('2026-01-05T06:59:00'), '23:00', '07:00'), true)
  assert.equal(inWindow(at('2026-01-05T12:00:00'), '23:00', '07:00'), false)
  assert.equal(inWindow(at('2026-01-05T12:00:00'), '10:00', '10:00'), false)
})

test('próxima hora en los días elegidos', () => {
  // 5 ene 2026 es lunes (1)
  const n = nextAt(at('2026-01-05T10:00:00'), '02:00', [1, 2, 3, 4, 5, 6, 0])!
  assert.equal(n.getDate(), 6); assert.equal(n.getHours(), 2)
  const sat = nextAt(at('2026-01-05T10:00:00'), '02:00', [6])!
  assert.equal(sat.getDay(), 6); assert.equal(sat.getDate(), 10)
  assert.equal(nextAt(at('2026-01-05T10:00:00'), '02:00', []), null)
})

function rig(fleet: { kind: string; id: number; name: string; status: string; players: number | null }[]) {
  const calls: string[] = []
  const deps: ModesDeps = {
    fleet: async () => fleet,
    stop: async (k, id) => { calls.push(`stop ${k}:${id}`); const s = fleet.find((x) => x.kind === k && x.id === id); if (s) s.status = 'offline' },
    start: async (k, id) => { calls.push(`start ${k}:${id}`) },
    helper: async (a) => { calls.push(`helper ${a.join(' ')}`); return '' },
    powerOff: async () => { calls.push('poweroff'); return '' },
    alert: (k, l) => { calls.push(`alert ${k} ${l}`) },
    log: () => {},
  }
  const db = { query: async () => ({ rows: [] }) } as never
  const m = new ModesService(db, deps)
  return { m, calls, deps }
}

test('ahorro nocturno: apaga vacíos tras N min y los prende en la mañana', async () => {
  setMaintenance({ on: false, until: null, message: '', since: null })
  const fleet = [
    { kind: 'minecraft', id: 1, name: 'Vacío', status: 'online', players: 0 },
    { kind: 'minecraft', id: 2, name: 'Con gente', status: 'online', players: 3 },
    { kind: 'teamspeak', id: 1, name: 'Voz', status: 'online', players: 0 },
  ]
  const { m, calls } = rig(fleet)
  await m.saveSettings({ nightSaver: { ...m.settings.nightSaver, enabled: true, from: '01:00', to: '08:00', emptyMin: 20 } })
  let now = at('2026-01-05T01:00:00')
  m.now = () => now
  await m.tick()
  assert.deepEqual(calls, [])
  now = at('2026-01-05T01:21:00'); await m.tick()
  assert.deepEqual(calls, ['stop minecraft:1'])
  assert.equal(m.status().night.stopped.length, 1)
  now = at('2026-01-05T08:01:00'); await m.tick()
  assert.deepEqual(calls.slice(1), ['start minecraft:1', 'alert night_saver info'])
  assert.equal(m.status().night.stopped.length, 0)
})

test('apagado programado: programa el despertador y luego apaga', async () => {
  const { m, calls } = rig([{ kind: 'minecraft', id: 1, name: 'A', status: 'online', players: 0 }])
  await m.saveSettings({ power: { enabled: true, offAt: '02:00', onAt: '08:00', days: [0, 1, 2, 3, 4, 5, 6], onlyIfEmpty: true } })
  let now = at('2026-01-05T01:52:00'); m.now = () => now
  await m.tick()
  assert.deepEqual(calls, ['alert power_schedule info'])
  now = at('2026-01-05T02:00:20'); await m.tick()
  const wake = calls.find((c) => c.startsWith('helper wake set'))!
  const epoch = Number(wake.split(' ').pop())
  assert.equal(new Date(epoch * 1000).getHours(), 8)
  assert.equal(calls.at(-1), 'poweroff')
  // no apaga dos veces seguidas
  now = at('2026-01-05T02:00:50'); await m.tick()
  assert.equal(calls.filter((c) => c === 'poweroff').length, 1)
})

test('apagado programado: no apaga si hay gente o si falla el despertador', async () => {
  const a = rig([{ kind: 'minecraft', id: 1, name: 'A', status: 'online', players: 2 }])
  await a.m.saveSettings({ power: { enabled: true, offAt: '02:00', onAt: '08:00', days: [1], onlyIfEmpty: true } })
  a.m.now = () => at('2026-01-05T02:00:10'); await a.m.tick()
  assert.ok(!a.calls.includes('poweroff'))
  const b = rig([])
  b.deps.helper = async () => { throw new Error('rtcwake no está instalado') }
  await b.m.saveSettings({ power: { enabled: true, offAt: '02:00', onAt: '08:00', days: [1], onlyIfEmpty: false } })
  b.m.now = () => at('2026-01-05T02:00:10'); await b.m.tick()
  assert.ok(!b.calls.includes('poweroff'))
  assert.ok(b.calls.includes('alert power_schedule alert'))
})

test('mantenimiento: se apaga solo al vencer y frena el ahorro nocturno', async () => {
  const fleet = [{ kind: 'minecraft', id: 1, name: 'Vacío', status: 'online', players: 0 }]
  const { m, calls } = rig(fleet)
  await m.setMaintenance(true, 5, 'Cambiando el disco')
  assert.equal(inMaintenance(), true)
  await m.saveSettings({ nightSaver: { ...m.settings.nightSaver, enabled: true, emptyMin: 5 } })
  let now = at('2026-01-05T02:00:00'); m.now = () => now
  await m.tick(); now = at('2026-01-05T03:00:00'); await m.tick()
  assert.deepEqual(calls, [])
  setMaintenance({ on: true, since: Date.now() - 10_000, until: Date.now() - 1, message: '' })
  assert.equal(inMaintenance(), false)
})

test('validación de ajustes', async () => {
  const { m } = rig([])
  const s = m.clean({ nightSaver: { from: '25:00', emptyMin: 1, games: ['minecraft', 'hack'] } } as never)
  assert.equal(s.nightSaver.from, '01:00'); assert.equal(s.nightSaver.emptyMin, 20); assert.deepEqual(s.nightSaver.games, ['minecraft'])
  await assert.rejects(m.saveSettings({ power: { enabled: true, offAt: '02:00', onAt: '02:00', days: [1], onlyIfEmpty: true } }))
})
