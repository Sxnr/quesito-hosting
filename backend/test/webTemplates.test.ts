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
