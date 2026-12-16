import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { formatEnvValue, parseEnvFile } from '../src/bots/botEnv'

test('.env de bots: comillas, export y comentarios', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botenv-'))
  const file = path.join(dir, '.env')
  fs.writeFileSync(file, [
    '# comentario',
    'export TOKEN="MTQ4.abc=def"',
    "NAME='Quesito Bot'",
    'CLIENT_ID=123  # id de la app',
    'URL=https://a.b/c#frag',
    'MULTI="a\\nb"',
    'sin_igual',
  ].join('\r\n'))
  assert.deepEqual(parseEnvFile(file), {
    TOKEN: 'MTQ4.abc=def',
    NAME: 'Quesito Bot',
    CLIENT_ID: '123',
    URL: 'https://a.b/c#frag',
    MULTI: 'a\nb',
  })
  fs.rmSync(dir, { recursive: true, force: true })
})

test('.env de bots: lo que escribe el panel se lee igual', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botenv-'))
  const file = path.join(dir, '.env')
  const env = { A: 'simple', B: 'con # numeral', C: 'dos\nlíneas', D: '"comillas"', E: 'barra \\ y "x"', F: 'a=b' }
  fs.writeFileSync(file, Object.entries(env).map(([k, v]) => `${k}=${formatEnvValue(v)}`).join('\n'))
  assert.deepEqual(parseEnvFile(file), env)
  fs.rmSync(dir, { recursive: true, force: true })
})
