import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { isValidJar, formatBytes, JarDownloader } from '../src/minecraft/jars'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'qh-jars-'))

test('reconoce un JAR completo y uno cortado', () => {
  const d = tmp()
  const ok = path.join(d, 'ok.jar')
  // ZIP vacío válido: solo el End Of Central Directory
  fs.writeFileSync(ok, Buffer.from([0x50, 0x4b, 0x05, 0x06, ...new Array(18).fill(0)]))
  const cut = path.join(d, 'cut.jar')
  fs.writeFileSync(cut, Buffer.from('PK\x03\x04 a medio bajar'))
  assert.equal(isValidJar(ok), true)
  assert.equal(isValidJar(cut), false)
  assert.equal(isValidJar(path.join(d, 'no-existe.jar')), false)
})

test('reutiliza el JAR en caché sin descargar', async () => {
  const d = tmp()
  fs.mkdirSync(path.join(d, 'paper'))
  fs.writeFileSync(path.join(d, 'paper', '1.21.4.jar'), Buffer.from([0x50, 0x4b, 0x05, 0x06, ...new Array(18).fill(0)]))
  const j = new JarDownloader(d)
  assert.equal(await j.download('paper', '1.21.4'), path.join(d, 'paper', '1.21.4.jar'))
  assert.equal(j.progress('paper', '1.21.4')?.status, 'done')
})

test('tamaños legibles', () => {
  assert.equal(formatBytes(2048), '2 KB')
  assert.equal(formatBytes(5 * 1024 ** 2), '5.0 MB')
})
