import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qh-logs-'))
process.env.LOGS_DIR = dir
process.env.LOG_MAX_MB = '1'
process.env.LOG_KEEP = '2'
// eslint-disable-next-line @typescript-eslint/no-require-imports
const dl = require('../src/utils/diskLog') as typeof import('../src/utils/diskLog')

test('guarda líneas y rota al pasar el tamaño máximo', async () => {
  const log = dl.diskLog('minecraft', 7)
  log.write('primera línea')
  await log.flush()
  assert.match(fs.readFileSync(dl.logFile('minecraft', 7), 'utf8'), /primera línea\n/)

  const big = 'x'.repeat(1024)
  for (let round = 0; round < 3; round++) {
    for (let i = 0; i < 700; i++) log.write(big)
    await log.flush()
  }
  const names = dl.listLogs('minecraft', 7).map((f) => f.name)
  assert.deepEqual(names, ['7.log', '7.log.1', '7.log.2'])
  for (const f of dl.listLogs('minecraft', 7)) assert.ok(f.size <= 1024 * 1024 + 2048, `${f.name} ${f.size}`)
})

test('solo deja descargar archivos de ese servidor', () => {
  assert.ok(dl.resolveLog('minecraft', 7, '7.log'))
  assert.ok(dl.resolveLog('minecraft', 7, '7.log.2'))
  assert.equal(dl.resolveLog('minecraft', 7, '8.log'), null)
  assert.equal(dl.resolveLog('minecraft', 7, '../../.env'), null)
  assert.equal(dl.resolveLog('minecraft', 7, '7.log/../../x'), null)
})

test('borrar el servidor borra sus registros', () => {
  dl.removeLogs('minecraft', 7)
  assert.deepEqual(dl.listLogs('minecraft', 7), [])
  fs.rmSync(dir, { recursive: true, force: true })
})
