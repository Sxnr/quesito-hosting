import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { PUBLISH_DIR, publishedRoot, listPhpVersions, publicSite, PHP_VERSION } from '../src/services/webhosting'
import { safeRemote, BRANCH } from '../src/services/webDeploy'

test('carpeta publicada: solo subcarpetas sin ..', () => {
  for (const ok of ['dist', 'public', 'build/web', 'site.v2']) assert.ok(PUBLISH_DIR.test(ok), ok)
  for (const bad of ['../etc', 'a/../b', '/abs', '.', '..', 'a b', 'dist/', '']) assert.ok(!PUBLISH_DIR.test(bad), bad)
})

test('publishedRoot cae a la raíz si la carpeta no existe', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'web-'))
  assert.equal(publishedRoot({ root_dir: root, publish_dir: 'dist' }), root)
  fs.mkdirSync(path.join(root, 'dist'))
  assert.equal(publishedRoot({ root_dir: root, publish_dir: 'dist' }), path.join(root, 'dist'))
  assert.equal(publishedRoot({ root_dir: root, publish_dir: '../x' }), root)
  assert.equal(publishedRoot({ root_dir: root, publish_dir: null }), root)
  fs.rmSync(root, { recursive: true, force: true })
})

test('versiones de PHP instaladas (con pool.d), de la más nueva a la más vieja', () => {
  const etc = fs.mkdtempSync(path.join(os.tmpdir(), 'php-'))
  for (const v of ['7.4', '8.3', '8.2']) fs.mkdirSync(path.join(etc, v, 'fpm', 'pool.d'), { recursive: true })
  fs.mkdirSync(path.join(etc, '8.1', 'cli'), { recursive: true }) // sin FPM: no cuenta
  fs.mkdirSync(path.join(etc, 'mods-available'))
  assert.deepEqual(listPhpVersions(etc), ['8.3', '8.2', '7.4'])
  assert.deepEqual(listPhpVersions(path.join(etc, 'no-existe')), [])
  assert.ok(PHP_VERSION.test('8.2') && !PHP_VERSION.test('8') && !PHP_VERSION.test('8.2; rm'))
  fs.rmSync(etc, { recursive: true, force: true })
})

test('al navegador no le llega el secreto del webhook', () => {
  const out = publicSite({ id: 1, name: 'a.cl', deploy_secret_enc: 'cifrado' })
  assert.equal('deploy_secret_enc' in out, false)
  assert.equal(out.deploy_webhook, true)
  assert.equal(publicSite({ id: 2, deploy_secret_enc: null }).deploy_webhook, false)
})

test('safeRemote quita usuario y token de la URL; ramas válidas', () => {
  assert.equal(safeRemote('https://user:ghp_x@github.com/a/b.git'), 'https://github.com/a/b.git')
  assert.equal(safeRemote('git@github.com:a/b.git'), 'git@github.com:a/b.git')
  assert.equal(safeRemote(null), null)
  assert.ok(BRANCH.test('main') && BRANCH.test('feature/x-1') && !BRANCH.test('a b') && !BRANCH.test('$(x)'))
})

test('repos privados: token en la URL y errores en simple', async () => {
  const { repoWithToken, hideCredentials, gitErrorText } = await import('../src/services/webhosting')
  const fake = 'tokenparapruebas_no_es_real_0123456789'
  assert.equal(repoWithToken('https://github.com/a/b', ''), 'https://github.com/a/b')
  assert.equal(repoWithToken('https://github.com/a/b.git', fake), `https://x-access-token:${fake}@github.com/a/b.git`)
  assert.throws(() => repoWithToken('git@github.com:a/b.git', fake))
  assert.throws(() => repoWithToken('https://github.com/a/b', 'con espacios no'))
  assert.equal(hideCredentials(`fatal: https://x:${fake}@github.com/a/b`), 'fatal: https://github.com/a/b')
  const raw = "fatal: could not read Username for 'https://github.com': No such device or address"
  assert.match(gitErrorText(raw, false), /privado/)
  assert.match(gitErrorText(raw, true), /token/)
  assert.ok(!gitErrorText(`fatal: algo raro en https://u:${fake}@github.com/x`, true).includes(fake))
})

test('variables del build: leer un .env pegado', async () => {
  const { parseBuildEnv } = await import('../src/services/webDeploy')
  const env = parseBuildEnv('# comentario\nVITE_SUPABASE_URL=https://x.supabase.co\nexport VITE_KEY="abc=def"\n\nOTRA=\'hola mundo\'\n')
  assert.deepEqual(env, { VITE_SUPABASE_URL: 'https://x.supabase.co', VITE_KEY: 'abc=def', OTRA: 'hola mundo' })
  assert.throws(() => parseBuildEnv('PATH=/tmp'))
  assert.throws(() => parseBuildEnv('NODE_OPTIONS=--require x'))
  assert.throws(() => parseBuildEnv('esto no es una variable'))
  assert.throws(() => parseBuildEnv('1MAL=x'))
})

test('sitios con build se sirven como app (rutas a index.html)', async () => {
  const { buildNginxConf, isSpa } = await import('../src/services/webhosting')
  const base = { id: 1, name: 'a.test', root_dir: '/srv/a', php_enabled: false, fpm_port: 0, ssl: false }
  assert.equal(isSpa({ build_command: 'npm ci && npm run build' }), true)
  assert.equal(isSpa({ build_command: null }), false)
  assert.match(buildNginxConf({ ...base, build_command: 'npm run build' }, null), /try_files \$uri \$uri\/ \/index\.html;/)
  assert.match(buildNginxConf(base, null), /try_files \$uri \$uri\/ =404;/)
})
