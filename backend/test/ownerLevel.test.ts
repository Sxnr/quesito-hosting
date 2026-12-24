// Nivel "Dueño": por encima de Archivos, por debajo del admin
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { atLeast, LEVELS } from '../src/services/permissions'

test('el dueño puede todo lo de los otros niveles, y Archivos no llega a dueño', () => {
  assert.ok(LEVELS.includes('owner'))
  for (const l of LEVELS) assert.equal(atLeast('owner', l), true)
  assert.equal(atLeast('files', 'owner'), false)
  assert.equal(atLeast('admin', 'owner'), true)
  assert.equal(atLeast(null, 'owner'), false)
})
