import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'

process.env.MC_DOMAIN = 'ejemplo.cl'

test('destino de TCPShield: acepta el CNAME y rechaza basura o el propio dominio', async () => {
  const { normalizeProxyTarget } = await import('../src/minecraft/MinecraftManager')
  assert.equal(normalizeProxyTarget(' ABC123.tcpshield.com. '), 'abc123.tcpshield.com')
  assert.equal(normalizeProxyTarget('https://abc123.tcpshield.com/'), 'abc123.tcpshield.com')
  for (const bad of ['', 'tcpshield', '1.2.3.4', 'a..b.com', '-x.tcpshield.com', 'mc.ejemplo.cl', 'ejemplo.cl', 'x y.com']) {
    assert.throws(() => normalizeProxyTarget(bad), undefined, bad)
  }
})

test('plugin de TCPShield: elige el .jar correcto de la versión de GitHub', async () => {
  const { pickPluginAsset } = await import('../src/minecraft/tcpshield')
  const a = (name: string) => ({ name, size: 1, browser_download_url: `https://x/${name}` })
  assert.equal(pickPluginAsset([a('TCPShield-2.8.1-sources.jar'), a('TCPShield-2.8.1.jar'), a('README.md')])?.name, 'TCPShield-2.8.1.jar')
  assert.equal(pickPluginAsset([a('notas.txt')]), null)
})

test('estado del plugin: lo detecta por los metadatos o por el nombre del archivo', async () => {
  const { status } = await import('../src/minecraft/tcpshield')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tcps-'))
  const folder = path.join(dir, 'plugins')
  const t = { kind: 'plugin' as const, folder, serverDir: dir, loaders: ['paper'], hangar: true, gameVersion: '1.21.1' }
  assert.equal(status(t).installed, false)
  fs.mkdirSync(folder)
  fs.writeFileSync(path.join(folder, 'TCPShield-2.8.1.jar'), 'x')
  assert.deepEqual(status(t), { kind: 'plugin', installed: true, file: 'TCPShield-2.8.1.jar', version: null })
  fs.writeFileSync(path.join(dir, 'quesito-addons.json'), JSON.stringify({ 'TCPShield-2.8.1.jar': { source: 'tcpshield', id: 'TCPShield/RealIP', title: 'TCPShield', version: '2.8.1', versionId: '2.8.1' } }))
  assert.equal(status(t).version, '2.8.1')
})
