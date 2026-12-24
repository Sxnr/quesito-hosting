// Ayudas al arrancar bots: shell, archivo inexistente, errores típicos
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { buildSpawn, envWarnings, hintFor, missingEntry } from '../src/bots/launchHints'

test('comandos con && usan shell; los simples van directo', () => {
  assert.deepEqual(buildSpawn('npm start'), { cmd: 'npm', args: ['start'] })
  assert.deepEqual(buildSpawn('pip install -r requirements.txt && python script.py'), { cmd: '/bin/sh', args: ['-c', 'pip install -r requirements.txt && python script.py'] })
  assert.equal(buildSpawn('node a.js | tee log').cmd, '/bin/sh')
})

test('avisa si el archivo del comando no existe y sugiere el que hay', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-'))
  fs.writeFileSync(path.join(dir, 'script.py'), '')
  assert.match(missingEntry('python3 main.py', dir) ?? '', /main\.py.*python3 script\.py/)
  assert.equal(missingEntry('python3 script.py', dir), null)
  assert.equal(missingEntry('python3 -u script.py', dir), null)
  assert.equal(missingEntry('npm start', dir), null)
  fs.rmSync(dir, { recursive: true })
})

test('traduce errores típicos', () => {
  assert.equal(hintFor('discord.errors.LoginFailure: Improper token has been passed.')?.key, 'discord-token')
  assert.equal(hintFor('discord.errors.LoginFailure: Improper token has been passed.')?.fatal, true)
  assert.equal(hintFor('Error [TokenInvalid]: An invalid token was provided.')?.key, 'discord-token')
  assert.match(hintFor("ModuleNotFoundError: No module named 'gtts.lang'")?.text ?? '', /«gtts»/)
  assert.equal(hintFor("FileNotFoundError: [Errno 2] No such file or directory: 'sox'")?.fatal, false)
  assert.equal(hintFor('todo bien'), null)
})

test('avisa de tokens mal pegados', () => {
  assert.deepEqual(envWarnings({ DISCORD_TOKEN: 'abc.def.ghi', OTRA: '' }), [])
  assert.match(envWarnings({ DISCORD_TOKEN: '' })[0], /vacía/)
  assert.match(envWarnings({ DISCORD_TOKEN: 'Bot abc' })[0], /«Bot »/)
  assert.match(envWarnings({ BOT_TOKEN: '"abc"' })[0], /comillas/)
})

test('el editor reconoce texto por contenido, no por extensión', async () => {
  const { readFile } = await import('../src/bots/botFiles')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botf-'))
  fs.writeFileSync(path.join(dir, 'Procfile'), 'worker: python script.py\n')
  fs.writeFileSync(path.join(dir, 'run.sh'), '#!/bin/sh\necho hola\n')
  fs.writeFileSync(path.join(dir, 'voz.mp3'), Buffer.from([0x49, 0x44, 0x33, 0x00, 0x01]))
  assert.equal(readFile(dir, 'Procfile').isText, true)
  assert.equal(readFile(dir, 'run.sh').content, '#!/bin/sh\necho hola\n')
  assert.deepEqual(readFile(dir, 'voz.mp3'), { path: 'voz.mp3', content: '', isText: false })
  fs.rmSync(dir, { recursive: true })
})
