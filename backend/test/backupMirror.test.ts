import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import {
  mirrorCatchUp, mirrorCopy, mirrorPath, mirrorRemove, mirrorRemoveAll, mirrorStatus, resolveBackupFile,
} from '../src/utils/backupMirror'

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mirror-'))
  const primary = path.join(root, 'primary')
  const mirror = path.join(root, 'usb')
  fs.mkdirSync(path.join(primary, '3'), { recursive: true })
  fs.mkdirSync(mirror)
  process.env.BACKUP_MIRROR_DIR = mirror
  const file = path.join(primary, '3', 'a_world_manual.tar.gz')
  fs.writeFileSync(file, 'datos')
  return { root, primary, mirror, file }
}

test('copia de backups: copia, usa la copia si falta el original y borra con la retención', async () => {
  const { mirror, file } = setup()
  assert.equal(await mirrorCopy('bots', 3, file), true)
  const copy = path.join(mirror, 'bots', '3', 'a_world_manual.tar.gz')
  assert.equal(fs.readFileSync(copy, 'utf8'), 'datos')
  assert.equal(fs.existsSync(`${copy}.part`), false)

  assert.equal(resolveBackupFile('bots', 3, file), file)
  fs.rmSync(file)
  assert.equal(resolveBackupFile('bots', 3, file), copy)

  mirrorRemove('bots', 3, 'a_world_manual.tar.gz')
  assert.equal(fs.existsSync(copy), false)
  assert.equal(mirrorStatus()?.ok, true)
  assert.equal(mirrorStatus()?.last?.ok, true)
})

test('copia de backups: si el disco no está montado no crea nada y no lanza', async () => {
  const { root, file } = setup()
  const missing = path.join(root, 'no-montado')
  process.env.BACKUP_MIRROR_DIR = missing
  assert.equal(await mirrorCopy('minecraft', 3, file), false)
  assert.equal(fs.existsSync(missing), false)
  assert.equal(mirrorStatus()?.ok, false)
  assert.match(mirrorStatus()?.last?.message ?? '', /montado/)
})

test('copia de backups: pone al día los que faltan y borra la carpeta de un servidor', async () => {
  const { primary, mirror } = setup()
  fs.mkdirSync(path.join(primary, 'basura'))
  fs.writeFileSync(path.join(primary, '3', 'b_full_scheduled.tar.gz'), 'x')
  fs.writeFileSync(path.join(primary, '3', 'notas.txt'), 'no es un backup')
  const n = await mirrorCatchUp({ minecraft: primary, terraria: '/no/existe', teamspeak: '/no/existe', bots: '/no/existe' })
  assert.equal(n, 2)
  assert.deepEqual(fs.readdirSync(path.join(mirror, 'minecraft', '3')).sort(), ['a_world_manual.tar.gz', 'b_full_scheduled.tar.gz'])
  assert.equal(await mirrorCatchUp({ minecraft: primary, terraria: '', teamspeak: '', bots: '' }), 0)

  mirrorRemoveAll('minecraft', 3)
  assert.equal(fs.existsSync(path.join(mirror, 'minecraft', '3')), false)
})

test('copia de backups: nombres con carpetas no escapan y sin variable no hace nada', async () => {
  const { mirror } = setup()
  assert.equal(mirrorPath('bots', 1, '../../etc/passwd'), path.join(mirror, 'bots', '1', 'passwd'))
  assert.throws(() => mirrorPath('bots', 1, '..'))
  process.env.BACKUP_MIRROR_DIR = ''
  assert.equal(mirrorPath('bots', 1, 'a.tar.gz'), null)
  assert.equal(mirrorStatus(), null)
  assert.equal(await mirrorCopy('bots', 1, '/no/existe.tar.gz'), false)
})
