import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { detectKind, resolveKind, validVersion, installSteps, needsInstall, cmpVersionDesc } from '../src/bots/runtimes'
import { classify, lineTime, searchLogs } from '../src/utils/logSearch'
import { treeRssMb } from '../src/bots/processTree'

function tmpDir(files: Record<string, string>) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'qh-rt-'))
  for (const [f, c] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true })
    fs.writeFileSync(path.join(d, f), c)
  }
  return d
}

test('detecta el lenguaje del bot por sus archivos', () => {
  assert.equal(detectKind(tmpDir({ 'package.json': '{}' })), 'node')
  assert.equal(detectKind(tmpDir({ 'package.json': '{}', 'bun.lockb': '' })), 'bun')
  assert.equal(detectKind(tmpDir({ 'deno.json': '{}' })), 'deno')
  assert.equal(detectKind(tmpDir({ 'requirements.txt': 'discord.py' })), 'python')
  assert.equal(detectKind(tmpDir({ 'go.mod': 'module x' })), 'go')
  assert.equal(detectKind(tmpDir({ 'Cargo.toml': '[package]' })), 'rust')
  assert.equal(detectKind(tmpDir({ 'pom.xml': '<p/>' })), 'java')
  assert.equal(detectKind(tmpDir({ 'bot.jar': '' })), 'java')
  assert.equal(detectKind(tmpDir({ 'README.md': '' })), null)
  // La elección manual manda sobre lo detectado
  assert.equal(resolveKind({ kind: 'bun' }, tmpDir({ 'package.json': '{}' })), 'bun')
  assert.equal(resolveKind({ kind: 'auto' }, tmpDir({ 'go.mod': '' })), 'go')
})

test('valida versiones y ordena de más nueva a más vieja', () => {
  assert.ok(validVersion('node', '22'))
  assert.ok(validVersion('node', '22.11.0'))
  assert.ok(validVersion('python', '3.12'))
  assert.ok(!validVersion('python', '2.7'))
  assert.ok(validVersion('java', '21'))
  assert.ok(!validVersion('node', '22; rm -rf /'))
  assert.ok(!validVersion('go', '../1.2'))
  assert.deepEqual(['1.9', '1.22.3', '1.22'].sort(cmpVersionDesc), ['1.22.3', '1.22', '1.9'])
})

test('pasos de instalación y compilación según el lenguaje', () => {
  const go = tmpDir({ 'go.mod': 'module x' })
  assert.equal(installSteps('go', go)[0].cmd, 'go')
  assert.ok(needsInstall('go', go))
  fs.writeFileSync(path.join(go, '.quesito-bot'), '')
  assert.ok(!needsInstall('go', go))
  const node = tmpDir({ 'package.json': '{}' })
  assert.deepEqual(installSteps('node', node)[0].args.slice(-1), ['--omit=dev'])
  assert.ok(!installSteps('node', node, { dev: true })[0].args.includes('--omit=dev'))
  assert.equal(installSteps('java', tmpDir({ 'pom.xml': '' }))[0].cmd, 'mvn')
  assert.equal(installSteps('deno', tmpDir({})).length, 0)
})

test('clasifica y fecha las líneas de registro', () => {
  assert.equal(classify('[2026-01-01 10:00:00] [bot] TypeError: x is undefined'), 'error')
  assert.equal(classify('[2026-01-01 10:00:00] [bot] conectado como Quesi#0001'), 'info')
  assert.equal(classify('[2026-01-01 10:00:00] [bot] Error: no se pudo conectar'), 'error')
  assert.equal(classify('Traceback (most recent call last):'), 'error')
  assert.equal(classify('2026-12-19T21:16:58.493Z [WARN] Can\'t keep up!'), 'warn')
  assert.equal(classify('[2026-01-01 10:00:00] [Mi bot] [Panel] Iniciando bot...'), 'panel')
  assert.equal(lineTime('2026-12-19T21:16:58.493Z [INFO] hola')?.toISOString(), '2026-12-19T21:16:58.493Z')
  assert.equal(lineTime('[2026-01-02 03:04:05] hola')?.getFullYear(), 2026)
  assert.equal(lineTime('sin fecha'), null)
})

test('busca en los registros con filtros y límite', async () => {
  const d = tmpDir({
    'b.log.1': '[2026-01-01 10:00:00] viejo error de red\n[2026-01-01 10:00:01] hola\n',
    'b.log': '[2026-01-02 10:00:00] [Panel] Iniciando bot...\n[2026-01-02 10:00:05] Error: token inválido\n    at login (index.js:3)\n[2026-01-02 10:00:09] listo\n',
  })
  const files = [path.join(d, 'b.log.1'), path.join(d, 'b.log')]
  const errs = await searchLogs(files, { levels: ['error'] })
  assert.equal(errs.total, 2)
  assert.match(errs.hits[1].text, /token/)
  const text = await searchLogs(files, { q: 'HOLA' })
  assert.equal(text.total, 1)
  const since = await searchLogs(files, { from: new Date(2026, 0, 2) })
  assert.equal(since.total, 4) // la traza sin fecha hereda la de la línea anterior
  const last = await searchLogs(files, { limit: 2 })
  assert.equal(last.hits.length, 2)
  assert.equal(last.hits[1].text, '[2026-01-02 10:00:09] listo')
  await assert.rejects(searchLogs(files, { q: '(', regex: true }))
})

test('mide la memoria del árbol de procesos', () => {
  assert.ok(treeRssMb(process.pid) > 10)
  assert.equal(treeRssMb(999999999), 0)
})

// ── Panel de Discord ─────────────────────────────────────
import { findToken, DiscordClient, DiscordError } from '../src/bots/discord'

const FAKE = 'fake-token-for-tests-only.test.not-a-real-discord-token'

test('encuentra el token del bot entre sus variables', () => {
  assert.equal(findToken({ DISCORD_TOKEN: FAKE })?.key, 'DISCORD_TOKEN')
  assert.equal(findToken({ TOKEN: `Bot ${FAKE}` })?.token, FAKE)
  assert.equal(findToken({ MI_TOKEN_DISCORD: FAKE })?.key, 'MI_TOKEN_DISCORD')
  assert.equal(findToken({ TOKEN: 'pon-tu-token-aqui' }), null)
  assert.equal(findToken({ OPENAI_KEY: FAKE }), null)
})

test('resume el bot de Discord: servidores, intents y comandos', async () => {
  const calls: string[] = []
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  const fake = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url).replace('https://x', '')
    calls.push(`${init?.method} ${u}`)
    assert.equal((init?.headers as Record<string, string>).authorization, `Bot ${FAKE}`)
    if (u === '/users/@me') return reply({ id: '111', username: 'quesi', avatar: null })
    if (u === '/oauth2/applications/@me') return reply({ id: '222', name: 'Quesi', flags: (1 << 15) | (1 << 19) })
    if (u.startsWith('/users/@me/guilds')) return reply([{ id: '333', name: 'Amigos', icon: null, approximate_member_count: 12, approximate_presence_count: 4 }])
    if (u === '/applications/222/commands') return reply([{ id: '444', name: 'ping', description: 'Pong', options: [{}] }])
    if (u.startsWith('/guilds/333?')) return reply({ id: '333', name: 'Amigos', icon: null, owner_id: '9', roles: [{ id: '333', name: '@everyone', color: 0, position: 0 }, { id: '5', name: 'Admin', color: 0xff0000, position: 2 }] })
    if (u === '/guilds/333/channels') return reply([{ id: '1', type: 0 }, { id: '2', type: 2 }])
    if (u === '/applications/222/guilds/333/commands') return reply([])
    if (u.startsWith('/guilds/333/members')) return reply({ message: 'Missing Access' }, 403)
    return reply({ message: 'no' }, 404)
  }) as typeof fetch
  const c = new DiscordClient(FAKE, fake, 'https://x')
  const ov = await c.overview()
  assert.equal(ov.totals.members, 12)
  assert.equal(ov.app.intents.members, true)
  assert.equal(ov.app.intents.presence, false)
  assert.equal(ov.app.intents.messageContent, true)
  assert.equal(ov.commands[0].options, 1)
  assert.match(ov.invite, /client_id=222/)
  const g = await c.guild('222', '333')
  assert.equal(g.channels.text, 1)
  assert.deepEqual(g.roles.map((r) => r.color), ['#ff0000'])
  assert.match(g.membersError ?? '', /Server Members Intent/)
  await assert.rejects(c.guild('222', '../x'), DiscordError)
  await assert.rejects(c.deleteCommand('222', 'abc'), DiscordError)
  const bad = new DiscordClient(FAKE, (async () => reply({ message: '401: Unauthorized' }, 401)) as typeof fetch, 'https://x')
  await assert.rejects(bad.overview(), /rechazó el token/)
})
