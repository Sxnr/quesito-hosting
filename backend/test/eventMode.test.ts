import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { applyEventMode, restoreEventMode, eventStatus, anyEventActive, filesFor } from '../src/minecraft/eventMode'

function makeServer() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evento-'))
  const dir = path.join(root, 'srv1')
  fs.mkdirSync(path.join(dir, 'config'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'server.properties'), '#Minecraft server properties\nmotd=Hola\nview-distance=10\nsimulation-distance=10\nmax-players=20\n')
  fs.writeFileSync(path.join(dir, 'bukkit.yml'), '# Comentario de bukkit\nspawn-limits:\n  monsters: 70\n  animals: 10\n  water-animals: 5\n  water-ambient: 20\n  ambient: 15\nticks-per:\n  monster-spawns: 1\n')
  fs.writeFileSync(path.join(dir, 'spigot.yml'), '# spigot\nworld-settings:\n  default:\n    mob-spawn-range: 8\n    merge-radius:\n      item: 2.5\n      exp: 3.0\n    entity-activation-range:\n      animals: 32\n      monsters: 32\n      misc: 16\n      villagers: 32\n')
  fs.writeFileSync(path.join(dir, 'config', 'paper-world-defaults.yml'), '# This is the world defaults configuration file for Paper.\n_version: 30\ncollisions:\n  max-entity-collisions: 8\nenvironment:\n  optimize-explosions: false\n')
  return { root, dir }
}

test('aplica los ajustes, conserva comentarios y vuelve exactamente a como estaba', () => {
  const { root, dir } = makeServer()
  const before = Object.fromEntries(['server.properties', 'bukkit.yml', 'spigot.yml', 'config/paper-world-defaults.yml'].map((f) => [f, fs.readFileSync(path.join(dir, f), 'utf8')]))

  const st = applyEventMode(dir, 'paper', { maxPlayers: 100 })
  assert.equal(st.active, true)
  const props = fs.readFileSync(path.join(dir, 'server.properties'), 'utf8')
  assert.match(props, /simulation-distance=5/); assert.match(props, /view-distance=8/); assert.match(props, /max-players=100/); assert.match(props, /motd=Hola/)
  const bukkit = fs.readFileSync(path.join(dir, 'bukkit.yml'), 'utf8')
  assert.match(bukkit, /# Comentario de bukkit/); assert.match(bukkit, /monsters: 50/)
  assert.match(fs.readFileSync(path.join(dir, 'spigot.yml'), 'utf8'), /monsters: 24/)
  const paper = fs.readFileSync(path.join(dir, 'config', 'paper-world-defaults.yml'), 'utf8')
  assert.match(paper, /max-entity-collisions: 2/); assert.match(paper, /optimize-explosions: true/); assert.match(paper, /# This is the world defaults/)
  assert.equal(anyEventActive(root), true)
  assert.ok(st.changes.every((c) => c.current === c.event), JSON.stringify(st.changes.filter((c) => c.current !== c.event)))

  // Volver a aplicar no pisa la copia original
  applyEventMode(dir, 'paper')
  const back = restoreEventMode(dir, 'paper')
  assert.equal(back.active, false)
  for (const [f, text] of Object.entries(before)) assert.equal(fs.readFileSync(path.join(dir, f), 'utf8'), text, f)
  assert.equal(anyEventActive(root), false)
  fs.rmSync(root, { recursive: true, force: true })
})

test('Fabric y vanilla solo tocan server.properties; Paper sin arrancar queda pendiente', () => {
  assert.deepEqual(filesFor('fabric'), ['props'])
  assert.deepEqual(filesFor('spigot'), ['props', 'bukkit', 'spigot'])
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'evento-'))
  fs.writeFileSync(path.join(root, 'server.properties'), 'view-distance=10\n')
  const st = eventStatus(root, 'paper')
  assert.deepEqual(st.pending.sort(), ['bukkit.yml', path.join('config', 'paper-world-defaults.yml'), 'spigot.yml'].sort())
  applyEventMode(root, 'paper')
  restoreEventMode(root, 'paper')
  assert.equal(fs.existsSync(path.join(root, 'bukkit.yml')), false)
  assert.equal(fs.readFileSync(path.join(root, 'server.properties'), 'utf8'), 'view-distance=10\n')
  fs.rmSync(root, { recursive: true, force: true })
})
