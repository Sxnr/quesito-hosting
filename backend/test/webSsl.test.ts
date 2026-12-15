import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildNginxConf, sslHint } from '../src/services/webhosting'

const site = { id: 4, name: 'ej.com', root_dir: '/srv/web/ej', php_enabled: false, fpm_port: null, ssl: false }
const cert = { fullchain: '/le/ej.com/fullchain.pem', privkey: '/le/ej.com/privkey.pem' }

test('sin SSL: solo puerto 80 y ruta de verificación', () => {
  const c = buildNginxConf(site, null, '/acme')
  assert.match(c, /listen 80;/)
  assert.doesNotMatch(c, /listen 443/)
  assert.match(c, /acme-challenge\/ \{ root \/acme;/)
  assert.match(c, /location ~ \\\.php\$ \{ return 403; \}/)
})

test('con SSL pero sin certificado todavía: no escribe el bloque 443', () => {
  assert.doesNotMatch(buildNginxConf({ ...site, ssl: true }, null), /listen 443/)
})

test('con SSL y certificado: redirige 80 → https y sirve 443', () => {
  const c = buildNginxConf({ ...site, ssl: true, php_enabled: true, fpm_port: 9001 }, cert, '/acme')
  assert.match(c, /return 301 https:\/\/\$host\$request_uri;/)
  assert.match(c, /listen 443 ssl http2;/)
  assert.match(c, /ssl_certificate \/le\/ej\.com\/fullchain\.pem;/)
  assert.match(c, /fastcgi_pass 127\.0\.0\.1:9001;/)
  assert.equal(c.match(/acme-challenge/g)?.length, 2)
})

test('errores de certbot traducidos', () => {
  assert.match(sslHint('DNS problem: NXDOMAIN looking up A'), /no apunta a tu IP/)
  assert.match(sslHint('Timeout during connect (likely firewall problem)'), /puerto 80/)
  assert.match(sslHint('too many certificates already issued'), /Espera una hora/)
})
