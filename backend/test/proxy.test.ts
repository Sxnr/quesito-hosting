import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import {
  backendHealth, backendProblem, ensureSecret, linkBackend, readPaperVelocity, readTopKey, serverKey, setPaperVelocity,
  setSection, unlinkBackend, validKey, writeVelocityConfig,
} from '../src/minecraft/proxy'
import { checkVersionChange } from '../src/minecraft/manage'
import { readProperties } from '../src/minecraft/players'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'px-'))

test('red: nombres dentro del proxy', () => {
  assert.equal(serverKey('Mi Survival!'), 'mi-survival')
  assert.equal(serverKey('Lobby', ['lobby']), 'lobby-2')
  assert.equal(serverKey('🐱'), 'servidor')
  assert.throws(() => validKey('Hola Mundo'))
  assert.throws(() => validKey('a"b'))
  assert.equal(validKey('lobby_1'), 'lobby_1')
})

test('red: qué servidores se pueden conectar', () => {
  assert.equal(backendProblem({ software: 'paper', version: '1.21.4', edition: 'java' }), null)
  assert.equal(backendProblem({ software: 'purpur', version: '26.1', edition: 'java' }), null)
  assert.match(backendProblem({ software: 'paper', version: '1.18.2', edition: 'java' })!, /1\.19/)
  assert.match(backendProblem({ software: 'fabric', version: '1.21.4', edition: 'java' })!, /FabricProxy/)
  assert.match(backendProblem({ software: 'vanilla', version: '1.21.4', edition: 'java' })!, /Paper y Purpur/)
  assert.match(backendProblem({ software: 'velocity', version: '4.4.1', edition: 'java' })!, /otro/)
  assert.match(backendProblem({ software: 'bedrock', version: '1.21', edition: 'bedrock' })!, /Bedrock/)
})

test('red: velocity.toml administrado sin pisar lo demás', () => {
  const dir = tmp()
  writeVelocityConfig(dir, { port: 25600, servers: [{ key: 'lobby', port: 25565 }, { key: 'survival', port: 25566 }] })
  let toml = fs.readFileSync(path.join(dir, 'velocity.toml'), 'utf8')
  assert.equal(readTopKey(toml, 'bind'), '0.0.0.0:25600')
  assert.match(toml, /\[servers\]\nlobby = "127\.0\.0\.1:25565"\nsurvival = "127\.0\.0\.1:25566"\ntry = \["lobby", "survival"\]/)
  assert.match(toml, /\[advanced\]/)
  // El usuario cambia algo a mano y se conserva
  fs.writeFileSync(path.join(dir, 'velocity.toml'), toml.replace('online-mode = true', 'online-mode = false').replace('[forced-hosts]\n', '[forced-hosts]\n"x.com" = ["lobby"]\n'))
  writeVelocityConfig(dir, { port: 25601, servers: [{ key: 'survival', port: 25566 }] })
  toml = fs.readFileSync(path.join(dir, 'velocity.toml'), 'utf8')
  assert.match(toml, /online-mode = false/)
  assert.doesNotMatch(toml, /lobby/)
  assert.doesNotMatch(toml, /x\.com/)
  assert.equal(readTopKey(toml, 'bind'), '0.0.0.0:25601')
  assert.equal((toml.match(/\[servers\]/g) ?? []).length, 1)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('red: setSection agrega la sección si falta', () => {
  assert.match(setSection('a = 1\n', 'servers', 'x = "y"'), /\[servers\]\nx = "y"/)
})

test('red: conectar y desconectar un Paper', () => {
  const proxy = tmp(), srv = tmp()
  const secret = ensureSecret(proxy)
  assert.equal(ensureSecret(proxy), secret, 'el secreto no cambia')
  fs.writeFileSync(path.join(srv, 'server.properties'), 'online-mode=false\nserver-port=25565\nmotd=hola\nserver-ip=\n')
  // Sin paper-global.yml (nunca encendido): se crea
  const prev = linkBackend(srv, secret)
  assert.deepEqual(prev, { onlineMode: 'false', serverIp: '' })
  assert.deepEqual(readPaperVelocity(srv), { enabled: true, secret })
  assert.deepEqual(backendHealth(srv, secret), [])
  assert.equal(readProperties(srv)['server-ip'], '127.0.0.1')
  assert.equal(readProperties(srv).motd, 'hola')
  unlinkBackend(srv, prev)
  assert.equal(readPaperVelocity(srv)?.enabled, false)
  assert.equal(readProperties(srv)['online-mode'], 'false', 'vuelve a como estaba')
  unlinkBackend(srv)
  assert.equal(readProperties(srv)['online-mode'], 'true', 'sin datos previos: modo seguro')
  assert.equal(readProperties(srv)['server-ip'], '')
  assert.equal(backendHealth(srv, secret).length, 3)

  // paper-global.yml completo (como lo deja Paper)
  fs.writeFileSync(path.join(srv, 'config', 'paper-global.yml'), [
    '_version: 29', 'proxies:', '  bungee-cord:', '    online-mode: true', '  proxy-protocol: false', '  velocity:',
    '    enabled: false', '    online-mode: false', "    secret: ''", 'scoreboards:', '  save-empty-scoreboard-teams: true', '',
  ].join('\n'))
  setPaperVelocity(srv, { enabled: true, secret: "a'b" })
  const y = fs.readFileSync(path.join(srv, 'config', 'paper-global.yml'), 'utf8')
  assert.match(y, /  velocity:\n    enabled: true\n    online-mode: true\n    secret: 'a''b'\nscoreboards:/)
  assert.match(y, /bungee-cord:\n    online-mode: true/)
  assert.deepEqual(readPaperVelocity(srv), { enabled: true, secret: "a'b" })
  fs.rmSync(proxy, { recursive: true, force: true })
  fs.rmSync(srv, { recursive: true, force: true })
})

test('red: cambio de versión de un proxy', () => {
  assert.equal(checkVersionChange({ software: 'velocity', version: '4.4.0' }, { software: 'velocity', version: '4.4.1' }).ok, true)
  assert.equal(checkVersionChange({ software: 'velocity', version: '4.4.1' }, { software: 'paper', version: '1.21.4' }).ok, false)
  assert.equal(checkVersionChange({ software: 'vanilla', version: '1.21.4' }, { software: 'velocity', version: '4.4.1' }).ok, false)
})

test('red: Java que pide cada Velocity', async () => {
  const { proxyJava } = await import('../src/minecraft/proxy')
  assert.equal(proxyJava('4.4.1'), 25)
  assert.equal(proxyJava('3.5.1'), 21)
  assert.equal(proxyJava('3.1.1'), 17)
})
