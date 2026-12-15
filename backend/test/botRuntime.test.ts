import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

process.env.BOTS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'qh-bots-'))
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { listTemplates, detectRuntime, baseEnv, TEMPLATES_DIR } = require('../src/bots/BotManager') as typeof import('../src/bots/BotManager')

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'qh-bot-'))

test('las plantillas existen y traen lo que dicen', () => {
  const list = listTemplates()
  assert.ok(list.length >= 3)
  for (const t of list) {
    const dir = path.join(TEMPLATES_DIR, t.id)
    assert.ok(fs.existsSync(dir), `falta ${t.id}`)
    assert.equal(detectRuntime(dir), t.runtime)
    const env = fs.readFileSync(path.join(dir, '.env.example'), 'utf8')
    for (const k of t.env) assert.match(env, new RegExp(`^${k}=`, 'm'))
  }
})

test('detecta Node o Python', () => {
  const a = tmp(); fs.writeFileSync(path.join(a, 'package.json'), '{}')
  const b = tmp(); fs.writeFileSync(path.join(b, 'requirements.txt'), '')
  const c = tmp(); fs.writeFileSync(path.join(c, 'main.py'), '')
  assert.equal(detectRuntime(a), 'node')
  assert.equal(detectRuntime(b), 'python')
  assert.equal(detectRuntime(c), 'python')
  assert.equal(detectRuntime(tmp()), null)
})

test('el bot no recibe los secretos del panel', () => {
  process.env.DB_PASSWORD = 'secreto'
  process.env.JWT_SECRET = 'secreto'
  const env = baseEnv(tmp())
  assert.equal(env.DB_PASSWORD, undefined)
  assert.equal(env.JWT_SECRET, undefined)
  assert.equal(env.PANEL_SECRET_KEY, undefined)
  assert.equal(env.PATH, process.env.PATH)
})

test('con .venv, su bin va primero en el PATH', () => {
  const d = tmp(); fs.mkdirSync(path.join(d, '.venv', 'bin'), { recursive: true })
  const env = baseEnv(d)
  assert.equal(env.VIRTUAL_ENV, path.join(d, '.venv'))
  assert.ok(env.PATH?.startsWith(path.join(d, '.venv', 'bin') + ':'))
})
