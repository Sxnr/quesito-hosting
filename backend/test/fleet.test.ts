// Flota: lista con permisos y acciones en grupo (sin base de datos)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { FastifyInstance } from 'fastify'
import { Fleet } from '../src/services/fleet'

function fakeApp(perms: Map<string, string>) {
  const calls: string[] = []
  const app = {
    minecraft: {
      listInstances: async () => [{ id: 1, name: 'Survival', status: 'online', playerCount: 2 }, { id: 2, name: 'Creativo', status: 'offline', playerCount: 0 }],
      startInstance: async (id: number) => { calls.push(`mc start ${id}`) },
      stopInstance: async (id: number) => { calls.push(`mc stop ${id}`) },
      restartInstance: async (id: number) => { calls.push(`mc restart ${id}`) },
    },
    terraria: {
      list: async () => [{ id: 1, name: 'Terra', status: 'offline', playerCount: 0 }],
      start: async (id: number) => { if (id === 1) throw new Error('Falta el mundo'); calls.push(`tr start ${id}`) },
    },
    teamspeak: { list: async () => { throw new Error('sin TS') } },
    bots: { listBots: () => [{ id: 7, name: 'Bot', status: 'online' }], stopBot: (id: number) => calls.push(`bot stop ${id}`) },
    mcBackups: { create: async (id: number) => { calls.push(`mc backup ${id}`); return { size_bytes: 2048 } } },
    perms: {
      visible: async (_u: unknown, game: string) => {
        const m = new Map<number, string>()
        for (const [k, v] of perms) { const [g, id] = k.split(':'); if (g === game) m.set(Number(id), v) }
        return m
      },
    },
  }
  return { app: app as unknown as FastifyInstance, calls }
}

test('el admin ve todo, aunque un tipo de servidor falle', async () => {
  const { app } = fakeApp(new Map())
  const list = await new Fleet(app).list({ id: 1, role: 'admin' })
  assert.deepEqual(list.map((s) => `${s.kind}:${s.id}`), ['minecraft:1', 'minecraft:2', 'terraria:1', 'bot:7'])
  assert.equal(list[0].path, '/minecraft/1')
  assert.equal(list[2].path, '/terraria?id=1')
  assert.ok(list.every((s) => s.access === 'admin'))
})

test('un amigo solo ve lo compartido y no hace más de lo que su nivel permite', async () => {
  const { app, calls } = fakeApp(new Map([['minecraft:1', 'operate'], ['minecraft:2', 'view']]))
  const fleet = new Fleet(app)
  const u = { id: 2, role: 'viewer' }
  assert.deepEqual((await fleet.list(u)).map((s) => s.id), [1, 2])

  const r = await fleet.bulk(u, 'restart', [{ kind: 'minecraft', id: 1 }, { kind: 'minecraft', id: 2 }, { kind: 'bot', id: 7 }])
  assert.deepEqual(r.map((x) => [x.id, x.ok, x.message]), [[1, true, 'Reiniciando'], [2, false, 'Sin permiso'], [7, false, 'No encontrado']])
  assert.deepEqual(calls, ['mc restart 1'])

  const b = await fleet.bulk(u, 'backup', [{ kind: 'minecraft', id: 1 }])
  assert.equal(b[0].message, 'Sin permiso')   // respaldar pide «administrar»
})

test('acciones en grupo: sin repetidos, errores por servidor y backups con tamaño', async () => {
  const { app, calls } = fakeApp(new Map())
  const fleet = new Fleet(app)
  const admin = { id: 1, role: 'admin' }
  const r = await fleet.bulk(admin, 'start', [{ kind: 'minecraft', id: 2 }, { kind: 'minecraft', id: 2 }, { kind: 'terraria', id: 1 }])
  assert.equal(r.length, 2)
  assert.deepEqual(r.map((x) => x.ok), [true, false])
  assert.equal(r[1].message, 'Falta el mundo')
  const b = await fleet.bulk(admin, 'backup', [{ kind: 'minecraft', id: 1 }])
  assert.equal(b[0].message, 'Backup listo (2 KB)')
  assert.deepEqual(calls, ['mc start 2', 'mc backup 1'])
})
