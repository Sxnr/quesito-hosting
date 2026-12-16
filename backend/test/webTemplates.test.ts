import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import path from 'path'
import { buildNginxConf, listWebTemplates, WEB_TEMPLATES_DIR } from '../src/services/webhosting'
import { isValidRepoUrl } from '../src/utils/gitUrl'

test('plantillas web: cada una tiene su carpeta con página de inicio', () => {
  const list = listWebTemplates()
  assert.ok(list.length >= 3)
  for (const t of list) {
    const dir = path.join(WEB_TEMPLATES_DIR, t.id)
    const index = t.php ? 'index.php' : 'index.html'
    assert.ok(fs.existsSync(path.join(dir, index)), `${t.id} sin ${index}`)
  }
})

test('nginx nunca sirve archivos ocultos (.git, .env) pero sí acme', () => {
  const site = { id: 1, name: 'a.com', root_dir: '/srv/a', php_enabled: false, fpm_port: null, ssl: false }
  const c = buildNginxConf(site, null, '/acme')
  assert.match(c, /location ~ \/\\\.\(\?!well-known\) \{ return 404; \}/)
  assert.match(c, /acme-challenge/)
})

test('URL de repositorio: acepta https y ssh, rechaza opciones y shell', () => {
  assert.ok(isValidRepoUrl('https://github.com/usuario/sitio.git'))
  assert.ok(isValidRepoUrl('git@github.com:usuario/sitio.git'))
  assert.ok(!isValidRepoUrl('--upload-pack=touch /tmp/x'))
  assert.ok(!isValidRepoUrl('https://github.com/a/b;rm -rf /'))
  assert.ok(!isValidRepoUrl('file:///etc'))
})

test('URL de repositorio: enlace a una carpeta del repo (tree/rama/carpeta)', async () => {
  const { parseRepoUrl, isValidSubdir } = await import('../src/utils/gitUrl')
  assert.deepEqual(parseRepoUrl('https://github.com/Sxnr/Kaibu/tree/main/kaibu-bot-discord'),
    { repo: 'https://github.com/Sxnr/Kaibu', branch: 'main', subdir: 'kaibu-bot-discord' })
  assert.deepEqual(parseRepoUrl('https://github.com/a/b/tree/dev/bots/uno/'),
    { repo: 'https://github.com/a/b', branch: 'dev', subdir: 'bots/uno' })
  assert.deepEqual(parseRepoUrl('https://github.com/a/b/tree/main'), { repo: 'https://github.com/a/b', branch: 'main', subdir: null })
  assert.deepEqual(parseRepoUrl('https://gitlab.com/a/b/-/tree/main/bot'), { repo: 'https://gitlab.com/a/b', branch: 'main', subdir: 'bot' })
  assert.deepEqual(parseRepoUrl('https://github.com/a/b.git'), { repo: 'https://github.com/a/b.git', branch: null, subdir: null })
  assert.ok(isValidSubdir('kaibu-bot-discord'))
  assert.ok(isValidSubdir('bots/uno'))
  assert.ok(!isValidSubdir('../etc'))
  assert.ok(!isValidSubdir('a/../../b'))
  assert.ok(!isValidSubdir('/abs'))
  assert.ok(!isValidSubdir('a b'))
})
