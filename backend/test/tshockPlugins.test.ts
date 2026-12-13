import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import AdmZip from 'adm-zip'
import * as p from '../src/terraria/plugins'

const dll = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(100)])

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tsp-'))
  fs.mkdirSync(path.join(dir, 'server', 'ServerPlugins'), { recursive: true })
  const tmp = path.join(dir, '.qh-tmp')
  fs.mkdirSync(tmp)
  return { dir, staged: (name: string, data: Buffer) => { const f = path.join(tmp, name); fs.writeFileSync(f, data); return f } }
}

test('plugins TShock: subir .dll y .zip, copiar a ServerPlugins y quitar', async () => {
  const { dir, staged } = setup()
  try {
    assert.deepEqual(await p.installUpload(dir, staged('a.upload', dll), 'Cool.Plugin.dll'), ['Cool.Plugin.dll'])
    const z = new AdmZip()
    z.addFile('x/Foo.dll', dll)
    z.addFile('x/TShockAPI.dll', dll) // parte de TShock: no se copia
    z.addFile('x/readme.txt', Buffer.from('hola'))
    z.writeZip(path.join(dir, '.qh-tmp', 'b.upload'))
    assert.deepEqual(await p.installUpload(dir, path.join(dir, '.qh-tmp', 'b.upload'), 'Foo.zip'), ['Foo.dll'])

    assert.equal(p.syncToServer(dir), 2)
    assert.deepEqual(fs.readdirSync(path.join(dir, 'server', 'ServerPlugins')).sort(), ['Cool.Plugin.dll', 'Foo.dll'])
    assert.deepEqual(p.list(dir).map((x) => x.file), ['Cool.Plugin.dll', 'Foo.dll'])

    p.remove(dir, 'Foo.dll')
    assert.deepEqual(fs.readdirSync(path.join(dir, 'server', 'ServerPlugins')), ['Cool.Plugin.dll'])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('plugins TShock: rechaza archivos que no son .dll y nombres con rutas', async () => {
  const { dir, staged } = setup()
  try {
    await assert.rejects(p.installUpload(dir, staged('c.upload', Buffer.from('no soy un dll')), 'malo.dll'), /no es un \.dll/)
    await assert.rejects(p.installUpload(dir, staged('d.upload', dll), 'algo.exe'), /\.dll o un \.zip/)
    assert.throws(() => p.remove(dir, '../server/x.dll'), /no está instalado|no válido/)
    assert.throws(() => p.safeDllName('.oculto.dll'), /no válido/)
    assert.equal(p.list(dir).length, 0)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('plugins TShock: repositorio de GitHub y elección de archivos', () => {
  assert.equal(p.parseRepo('https://github.com/Pryaxis/Plugins/releases'), 'Pryaxis/Plugins')
  assert.equal(p.parseRepo(' alguien/mi.plugin.git '), 'alguien/mi.plugin')
  assert.throws(() => p.parseRepo('nada'), /dueño\/repo/)
  const a = (name: string) => ({ name, size: 1, browser_download_url: '' })
  assert.deepEqual(p.pickAssets([a('Plug.dll'), a('Plug.zip'), a('TShockAPI.dll')]).map((x) => x.name), ['Plug.dll'])
  assert.deepEqual(p.pickAssets([a('Source code.zip'), a('Plug.zip')]).map((x) => x.name), ['Plug.zip'])
  assert.deepEqual(p.pickAssets([a('notas.txt')]), [])
})
