// Estadísticas: proyección del disco, watts y consumos raros
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { linearFit, forecast, wattsAt, isSpike } from '../src/services/serverStats'

test('la recta pasa por puntos alineados', () => {
  const f = linearFit([{ x: 0, y: 10 }, { x: 1, y: 12 }, { x: 2, y: 14 }])!
  assert.ok(Math.abs(f.slope - 2) < 1e-9)
  assert.ok(Math.abs(f.intercept - 10) < 1e-9)
  assert.equal(linearFit([{ x: 1, y: 1 }]), null)
  assert.equal(linearFit([{ x: 1, y: 1 }, { x: 1, y: 5 }]), null)
})

test('el disco que crece 1 punto por día se llena en 40 días desde 60%', () => {
  const pts = Array.from({ length: 10 }, (_, i) => ({ day: i, pct: 50 + i }))
  const f = forecast(pts, 60, 500)
  assert.equal(f.enoughData, true)
  assert.equal(f.perDayPct, 1)
  assert.equal(f.perDayGb, 5)
  assert.equal(f.daysTo90, 30)
  assert.equal(f.daysToFull, 40)
})

test('disco estable o con pocos datos no da fecha', () => {
  const flat = forecast(Array.from({ length: 10 }, (_, i) => ({ day: i, pct: 40 })), 40, 100)
  assert.equal(flat.daysToFull, null)
  assert.equal(forecast([{ day: 0, pct: 40 }, { day: 0.5, pct: 41 }], 41, 100).enoughData, false)
})

test('watts entre reposo y máximo', () => {
  const e = { idleW: 40, maxW: 140 }
  assert.equal(wattsAt(0, e), 40)
  assert.equal(wattsAt(50, e), 90)
  assert.equal(wattsAt(250, e), 140)
})

test('consumo raro: bastante más que lo normal, y no por poco', () => {
  assert.equal(isSpike(60, 20, 'cpu'), true)
  assert.equal(isSpike(30, 20, 'cpu'), false)   // no llega al doble
  assert.equal(isSpike(10, 2, 'cpu'), false)    // muy poco para preocuparse
  assert.equal(isSpike(3000, 1500, 'ram'), true)
  assert.equal(isSpike(1800, 1500, 'ram'), false)
})
