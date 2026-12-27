import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import AdmZip from 'adm-zip'
import { foliaCheck } from '../src/minecraft/folia'
import { checkVersionChange } from '../src/minecraft/manage'

function jar(dir: string, name: string, files: Record<string, string>) {
  const z = new AdmZip()
  for (const [f, text] of Object.entries(files)) z.addFile(f, Buffer.from(text))
  z.writeZip(path.join(dir, name))
}

test('detecta qué plugins dicen funcionar en Folia', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'folia-'))
  const plugins = path.join(root, 'plugins'); fs.mkdirSync(plugins)
  jar(plugins, 'Bueno.jar', { 'plugin.yml': 'name: Bueno\nversion: 1.2\nmain: a.B\nfolia-supported: true\n' })
  jar(plugins, 'PaperOnly.jar', { 'paper-plugin.yml': 'name: PaperOnly\nversion: "3"\nmain: a.C\nfolia-supported: true\n' })
  jar(plugins, 'Viejo.jar', { 'plugin.yml': 'name: Viejo\nversion: 0.9\nmain: a.D\n' })
  jar(plugins, 'Raro.jar', { 'readme.txt': 'hola' })
  fs.writeFileSync(path.join(plugins, 'Roto.jar'), 'no soy un zip')
  const r = foliaCheck(root)
  assert.equal(r.ok, 2); assert.equal(r.bad, 3)
  assert.deepEqual(r.plugins.filter((p) => p.folia).map((p) => p.name).sort(), ['Bueno', 'PaperOnly'])
  assert.equal(r.plugins.find((p) => p.file === 'Roto.jar')?.folia, false)
  fs.rmSync(root, { recursive: true, force: true })
})

test('pasar de Paper a Folia se permite con aviso', () => {
  const c = checkVersionChange({ software: 'paper', version: '1.21.4' }, { software: 'folia', version: '1.21.4' })
  assert.equal(c.ok, true)
  assert.ok(c.warnings.some((w) => /Folia/.test(w)))
  assert.equal(checkVersionChange({ software: 'folia', version: '1.21.4' }, { software: 'fabric', version: '1.21.4' }).ok, false)
})
