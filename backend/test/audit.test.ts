import { test } from 'node:test'
import assert from 'node:assert/strict'
import { describe as label, targetOf } from '../src/services/audit'

test('títulos genéricos según la ruta', () => {
  assert.equal(label('POST', '/api/minecraft/:id/start'), 'Encender')
  assert.equal(label('DELETE', '/api/bots/:id/webhook'), 'Borrar · Auto-deploy')
  assert.equal(label('POST', '/api/terraria'), 'Crear (terraria)')
})

test('servidor afectado', () => {
  assert.deepEqual(targetOf('/api/minecraft/:id/start', { id: '7' }), { kind: 'minecraft', id: 7 })
  assert.deepEqual(targetOf('/api/settings/users/:id', { id: '3' }), { kind: 'user', id: 3 })
  assert.deepEqual(targetOf('/api/settings/2fa/enable', {}), { kind: 'settings', id: null })
  assert.deepEqual(targetOf('/api/minecraft/backups/:backupId/restore', { backupId: '9' }), { kind: 'minecraft', id: null })
})
