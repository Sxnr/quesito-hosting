import { test } from 'node:test'
import assert from 'node:assert/strict'
import { LiveFeed, canSee } from '../src/services/liveFeed'

test('avisa solo cuando cambia', () => {
  const f = new LiveFeed()
  let n = 0
  f.on('problems', () => n++)
  f.set({ kind: 'bot', id: 1, name: 'a', status: 'crashed', detail: 'x' })
  f.set({ kind: 'bot', id: 1, name: 'a', status: 'crashed', detail: 'x' })
  assert.equal(n, 1)
  f.sync('bot', new Set())
  assert.equal(n, 2)
  assert.equal(f.list().length, 0)
  f.clear('bot:1')
  assert.equal(n, 2)
})

test('permisos: amigos ven solo sus servidores y nada del sistema', () => {
  const vis = new Map([['minecraft', new Set([5])]]) as Parameters<typeof canSee>[0]
  assert.ok(canSee(vis, { kind: 'minecraft', id: 5 }))
  assert.ok(!canSee(vis, { kind: 'minecraft', id: 6 }))
  assert.ok(!canSee(vis, { kind: 'bot', id: 5 }))
  assert.ok(!canSee(vis, { kind: 'system', id: null }))
  assert.ok(canSee('all', { kind: 'system', id: null }))
})
