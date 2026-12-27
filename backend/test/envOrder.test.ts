import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import path from 'path'

// Si algo se importa antes que el .env, las rutas quedan por defecto
// y el panel no encuentra los servidores (pasó con MC_SERVERS_DIR).
test('index.ts carga el .env antes que cualquier otro import', () => {
  const src = fs.readFileSync(path.join(__dirname, '../src/index.ts'), 'utf8')
  const first = src.split('\n').find((l) => /^import\s/.test(l))
  assert.equal(first?.trim(), 'import "dotenv/config";')
})

test('cada archivo de config que lee process.env carga el .env', () => {
  const dir = path.join(__dirname, '../src/config')
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.ts'))) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8')
    if (src.includes('process.env')) assert.ok(src.includes('dotenv/config'), `${f} no carga el .env`)
  }
})
