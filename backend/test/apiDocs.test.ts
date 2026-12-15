import { test } from 'node:test'
import assert from 'node:assert/strict'
import Fastify from 'fastify'
import { groupOf, registerApiDocs } from '../src/plugins/apiDocs'

test('agrupa las rutas por sección', () => {
  assert.equal(groupOf('/api/minecraft/:id/start'), 'Minecraft')
  assert.equal(groupOf('/api/web/:id/ssl'), 'Web hosting')
  assert.equal(groupOf('/api/algo-nuevo'), 'Algo-nuevo')
})

test('genera el OpenAPI y oculta lo que no es /api', async () => {
  const f = Fastify()
  await registerApiDocs(f)
  f.get('/api/bots', async () => [])
  f.get('/health', async () => 'ok')
  await f.ready()
  const doc = f.swagger() as { paths: Record<string, Record<string, { tags: string[] }>> }
  assert.deepEqual(doc.paths['/api/bots'].get.tags, ['Bots'])
  assert.equal(doc.paths['/health'], undefined)
  await f.close()
})
