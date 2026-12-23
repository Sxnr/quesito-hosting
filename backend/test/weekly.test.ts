// Resumen semanal: cuándo se manda y cómo se lee
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isDue, localDay, summaryText, type WeeklyStats } from '../src/services/weekly'
import { plain } from '../src/services/notifications'

test('el resumen sale los lunes desde las 9:00 y una sola vez', () => {
  const mon9 = new Date(2026, 11, 21, 9, 5)     // lunes 21/12/2026
  const mon8 = new Date(2026, 11, 21, 8, 59)
  const tue = new Date(2026, 11, 22, 10, 0)
  assert.equal(isDue(mon9, null), true)
  assert.equal(isDue(mon9, '2026-12-14'), true)
  assert.equal(isDue(mon9, localDay(mon9)), false)
  assert.equal(isDue(mon8, null), false)
  assert.equal(isDue(tue, null), false)
})

const base: WeeklyStats = {
  minutes: 10080, uptimePct: 100, cpuAvg: 12.4, cpuMax: 88, ramAvg: 40, ramMax: 71, tempMax: 63,
  diskStart: 50, diskEnd: 52.3, playersMax: 7, alerts: [], backups: { n: 14, bytes: 3.5 * 1024 ** 3 },
}

test('semana sin problemas', () => {
  const { title, lines } = summaryText(base)
  assert.equal(title, 'Resumen de la semana: todo en orden')
  assert.ok(lines.some((l) => l.includes('100.0%')))
  assert.ok(lines.some((l) => l.includes('+2.3 puntos')))
  assert.ok(lines.some((l) => l.includes('14 (3.5 GB)')))
  assert.ok(lines.some((l) => l.includes('Sin problemas')))
})

test('semana con caídas', () => {
  const { title, lines } = summaryText({ ...base, tempMax: null, alerts: [{ kind: 'mc_crash', n: 2 }, { kind: 'cpu', n: 1 }] })
  assert.equal(title, 'Resumen de la semana: 3 avisos')
  assert.ok(lines.some((l) => l.includes('2 caídas de Minecraft, 1 CPU alta')))
  assert.ok(!lines.some((l) => l.includes('Temperatura')))
})

test('los avisos se guardan sin formato de Discord', () => {
  assert.equal(plain('El servidor **Survival** se cayó (`código 1`)'), 'El servidor Survival se cayó (código 1)')
})
