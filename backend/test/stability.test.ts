import { test } from 'node:test'
import assert from 'node:assert/strict'
import net from 'net'
import { analyzeCrash, findJar, prettyName } from '../src/minecraft/crashAnalyzer'
import { WakeListener, packet, encodeVarint } from '../src/minecraft/wake'
import { parseProfile, parseSparkTps, profilePathFrom, sparkBuiltIn, verdictFor } from '../src/minecraft/spark'

// ── Detector de crasheos ─────────────────────────────────
test('crasheos: memoria, java y puerto', () => {
  const oom = analyzeCrash({ lines: ['[12:00:00] [Server thread/ERROR]: java.lang.OutOfMemoryError: Java heap space'], ramMb: 2048 })
  assert.equal(oom.kind, 'memory')
  assert.match(oom.explanation, /2048 MB/)

  const java = analyzeCrash({ lines: [
    'Exception in thread "main" java.lang.UnsupportedClassVersionError: net/minecraft/server/Main has been compiled by a more recent version of the Java Runtime (class file version 65.0), this version of the Java Runtime only recognizes class file versions up to 61.0',
  ] })
  assert.equal(java.kind, 'java')
  assert.equal(java.title, 'Necesita Java 21')
  assert.match(java.explanation, /Java 17/)

  assert.equal(analyzeCrash({ lines: ['**** FAILED TO BIND TO PORT!'] }).kind, 'port')
  assert.equal(analyzeCrash({ lines: [], signal: 'SIGKILL' }).kind, 'memory-host')
})

test('crasheos: dependencias de mods (Fabric y Forge)', () => {
  const jars = ['create-fabric-0.5.1-mc1.20.1.jar', 'sodium-fabric-0.5.jar', 'theoneprobe-1.20.1-10.0.jar']
  const fabric = analyzeCrash({ jars, lines: [
    '[main/ERROR]: Incompatible mods found!',
    "\t - Mod 'Create' (create) 0.5.1 requires version 0.92.0 or later of mod 'Fabric API' (fabric-api), which is missing!",
  ] })
  assert.equal(fabric.kind, 'mod-deps')
  assert.equal(fabric.culprit, 'Create')
  assert.equal(fabric.culpritFile, 'create-fabric-0.5.1-mc1.20.1.jar')
  assert.match(fabric.advice[0], /Fabric API/)

  const forge = analyzeCrash({ jars, lines: [
    'Missing or unsupported mandatory dependencies:',
    "\tMod ID: 'kotlinforforge', Requested by: 'theoneprobe', Expected range: '[4.3,)', Actual version: '[MISSING]'",
  ] })
  assert.equal(forge.kind, 'mod-deps')
  assert.equal(forge.culpritFile, 'theoneprobe-1.20.1-10.0.jar')
  assert.match(forge.explanation, /kotlinforforge/)
})

test('crasheos: dependencia sin comillas y loader viejo', () => {
  const jars = ['brokenmod-1.0.0.jar', 'ledger-1.3.18.jar']
  const dep = analyzeCrash({ jars, lines: [
    "\t - Mod 'Broken Mod' (brokenmod) 1.0.0 requires version 2.0 or later of superlib, which is missing!",
    "\t - Mod 'Ledger' (ledger) 1.3.18 requires version 0.18.4 or later of mod 'Fabric Loader' (fabricloader), but only the wrong version is present: 0.16.9!",
  ] })
  assert.equal(dep.culpritFile, 'brokenmod-1.0.0.jar')
  assert.match(dep.explanation, /superlib/)

  const loader = analyzeCrash({ jars, lines: [
    "\t - Mod 'Ledger' (ledger) 1.3.18 requires version 0.18.4 or later of mod 'Fabric Loader' (fabricloader), but only the wrong version is present: 0.16.9!",
    "\t - Mod 'Fabric API' (fabric-api) 0.92 requires version 0.16.10 or later of mod 'Fabric Loader' (fabricloader), but only the wrong version is present: 0.16.9!",
  ] })
  assert.equal(loader.title, 'Los mods piden un Fabric Loader más nuevo')
  assert.match(loader.explanation, /0\.18\.4.*0\.16\.9/)
  assert.equal(loader.culpritFile, null, 'no se culpa a un mod: el loader es el viejo')

  const mc = analyzeCrash({ jars, lines: ["\t - Mod 'Ledger' (ledger) 1.3.18 requires version 1.21 of mod 'Minecraft' (minecraft), but only the wrong version is present: 1.20.1!"] })
  assert.equal(mc.title, 'Un mod es de otra versión de Minecraft')
  assert.equal(mc.culpritFile, 'ledger-1.3.18.jar')
})

test('crasheos: mod de cliente, mixin, mundo y culpable por stack', () => {
  const jars = ['sodium-fabric-0.5.jar', 'coolmod-1.2.jar']
  const client = analyzeCrash({ jars, lines: [
    'java.lang.RuntimeException: Cannot load class net.minecraft.client.MinecraftClient in environment type SERVER',
    '\tat me.jellysquid.mods.sodium.client.SodiumClientMod.onInitialize(SodiumClientMod.java:10)',
  ] })
  assert.equal(client.kind, 'client-mod')
  assert.equal(client.culpritFile, 'sodium-fabric-0.5.jar')

  const mixin = analyzeCrash({ jars, lines: ['org.spongepowered.asm.mixin.transformer.throwables.MixinTransformerError: Mixin apply for mod coolmod failed coolmod.mixins.json:FooMixin'] })
  assert.equal(mixin.kind, 'mixin')
  assert.equal(mixin.culpritFile, 'coolmod-1.2.jar')

  assert.equal(analyzeCrash({ lines: ['[Server thread/ERROR]: Failed to load level "world"'] }).kind, 'world')

  const ticking = analyzeCrash({ jars, lines: ['---- Minecraft Crash Report ----'], crashReport: [
    'Description: Ticking entity', '', 'java.lang.NullPointerException',
    '\tat com.example.coolmod.entity.Robot.tick(Robot.java:42)',
    '\tat net.minecraft.world.entity.Entity.tick(Entity.java:1)',
    '-- Entity being ticked --', 'Entity Type: coolmod:robot', "Entity's Exact location: 10.5, 64.0, -3.2",
  ].join('\n') })
  assert.equal(ticking.kind, 'ticking')
  assert.equal(ticking.culpritFile, 'coolmod-1.2.jar')
  assert.match(ticking.explanation, /coolmod:robot/)

  const unknown = analyzeCrash({ lines: ['[ERROR]: algo raro pasó', 'java.lang.IllegalStateException: boom'] })
  assert.equal(unknown.kind, 'unknown')
  assert.ok(unknown.excerpt.length > 0)
})

test('crasheos: nombres de jars', () => {
  assert.equal(prettyName('create-fabric-0.5.1-mc1.20.1.jar'), 'create')
  assert.equal(prettyName('EssentialsX-2.20.1.jar'), 'EssentialsX')
  assert.equal(findJar('fabric-api', ['fabric-api-0.92.jar', 'x.jar']), 'fabric-api-0.92.jar')
  assert.equal(findJar('ab', ['ab.jar']), null, 'nombres muy cortos no se adivinan')
})

// ── Encender al entrar ───────────────────────────────────
function handshake(next: number, name?: string): Buffer {
  const host = Buffer.from('localhost')
  const hs = packet(0x00, Buffer.concat([encodeVarint(769), encodeVarint(host.length), host, Buffer.from([0x63, 0xdd]), encodeVarint(next)]))
  if (next === 1) return Buffer.concat([hs, packet(0x00, Buffer.alloc(0))])
  const n = Buffer.from(name ?? '')
  return Buffer.concat([hs, packet(0x00, Buffer.concat([encodeVarint(n.length), n, Buffer.alloc(16)]))])
}

function talk(port: number, data: Buffer): Promise<string> {
  return new Promise((resolve, reject) => {
    const s = net.connect(port, '127.0.0.1', () => s.write(data))
    let buf = Buffer.alloc(0)
    s.on('data', (c) => { buf = Buffer.concat([buf, c]); if (buf.length > 5) s.end() })
    s.on('close', () => resolve(buf.toString('utf8')))
    s.on('error', reject)
    setTimeout(() => s.destroy(), 2000)
  })
}

test('encender al entrar: estado y login', async () => {
  const logins: Array<[string, string | null]> = []
  const w = new WakeListener({
    motd: () => ({ text: '§7[Dormido] Prueba', version: '1.21.4' }),
    onLogin: (name, ip) => { logins.push([name, ip]); return 'Encendiendo el servidor...' },
  })
  await w.listen(0, '127.0.0.1')
  const port = ((w as unknown as { server: net.Server }).server.address() as net.AddressInfo).port
  try {
    const status = await talk(port, handshake(1))
    assert.match(status, /"protocol":769/)
    assert.match(status, /Dormido/)
    assert.equal(logins.length, 0, 'mirar la lista no enciende')

    const kick = await talk(port, handshake(2, 'Steve'))
    assert.match(kick, /Encendiendo el servidor/)
    assert.deepEqual(logins[0], ['Steve', '127.0.0.1'])

    // Con encabezado PROXY (TCPShield/enrutador) se usa la IP real
    const proxied = Buffer.concat([Buffer.from('PROXY TCP4 203.0.113.9 127.0.0.1 5555 25565\r\n'), handshake(2, 'Alex')])
    await talk(port, proxied)
    assert.deepEqual(logins[1], ['Alex', '203.0.113.9'])

    // Basura: se corta sin romper nada
    await talk(port, Buffer.from([0xff, 0xff, 0xff, 0xff, 0xff, 0xff]))
    assert.equal(logins.length, 2)
  } finally {
    await w.close()
  }
  assert.equal(w.listening, false)
})

// ── Spark ────────────────────────────────────────────────
// Codificador protobuf mínimo para armar un perfil de prueba
const tag = (n: number, wire: number) => encodeVarint((n << 3) | wire)
const pbStr = (n: number, s: string) => { const b = Buffer.from(s); return Buffer.concat([tag(n, 2), encodeVarint(b.length), b]) }
const pbMsg = (n: number, ...parts: Buffer[]) => { const b = Buffer.concat(parts); return Buffer.concat([tag(n, 2), encodeVarint(b.length), b]) }
const pbInt = (n: number, v: number) => Buffer.concat([tag(n, 0), encodeVarint(v)])
const pbDoubles = (n: number, vals: number[]) => {
  const b = Buffer.alloc(vals.length * 8); vals.forEach((v, i) => b.writeDoubleLE(v, i * 8))
  return Buffer.concat([tag(n, 2), encodeVarint(b.length), b])
}
const pbInts = (n: number, vals: number[]) => { const b = Buffer.concat(vals.map(encodeVarint)); return Buffer.concat([tag(n, 2), encodeVarint(b.length), b]) }
const node = (cls: string, method: string, time: number, children: number[]) =>
  pbMsg(3, pbStr(3, cls), pbStr(4, method), pbDoubles(8, [time]), ...(children.length ? [pbInts(9, children)] : []))

test('spark: perfil repartido por plugin y por parte del juego', () => {
  // 0 tickServer(1000) → 1 waitUntilNextTick(400), 2 tickChildren(600) → 3 plugin(300), 4 entity(200), 5 chunk(100)
  const thread = pbMsg(2,
    pbStr(1, 'Server thread'),
    node('net.minecraft.server.MinecraftServer', 'tickServer', 1000, [1, 2]),
    node('net.minecraft.server.MinecraftServer', 'waitUntilNextTick', 400, []),
    node('net.minecraft.server.MinecraftServer', 'tickChildren', 600, [3, 4, 5]),
    node('com.example.lagplugin.Task', 'run', 300, []),
    node('net.minecraft.world.entity.monster.Zombie', 'tick', 200, []),
    node('net.minecraft.server.level.ChunkMap', 'tick', 100, []),
    pbDoubles(4, [1000]), pbInts(5, [0]),
  )
  const meta = pbMsg(1, pbInt(2, 1_000_000), pbInt(11, 1_030_000), pbInt(12, 600),
    pbMsg(7, pbStr(2, 'Paper'), pbStr(3, '1.21.4')),
    pbMsg(8, pbMsg(4, (() => { const b = Buffer.alloc(9); b[0] = (1 << 3) | 1; b.writeDoubleLE(14.2, 1); return b })()),
      pbMsg(5, pbMsg(1, (() => { const b = Buffer.alloc(18); b[0] = (1 << 3) | 1; b.writeDoubleLE(70.5, 1); b[9] = (2 << 3) | 1; b.writeDoubleLE(180, 10); return b })()))))
  const sources = pbMsg(3, pbStr(1, 'com.example.lagplugin.Task'), pbStr(2, 'LagPlugin'))
  const r = parseProfile(Buffer.concat([meta, thread, sources]))
  assert.equal(r.platform, 'Paper 1.21.4')
  assert.equal(r.seconds, 30)
  assert.equal(r.tps, 14.2)
  assert.equal(r.msptMean, 70.5)
  assert.equal(r.busyPercent, 60)
  assert.deepEqual(r.slices.map((s) => [s.name, s.percent]), [
    ['LagPlugin', 50], ['Mobs, animales e ítems tirados', 33.3], ['Generación y carga de chunks', 16.7],
  ])
  assert.match(r.verdict, /LagPlugin/)
})

test('spark: tps, ruta del perfil y versiones con Spark', () => {
  const now = parseSparkTps([
    '[⚡] TPS from last 5s, 10s, 1m, 5m, 15m:', '[⚡]  *20.0, 19.5, *18.2, *20.0, *20.0', '[⚡] ',
    '[⚡] Tick durations (min/med/95%ile/max ms) from last 10s, 1m:', '[⚡]  0.7/1.8/4.5/7.0;  0.7/2.0/11.0/115.1', '[⚡] ',
    '[⚡] CPU usage from last 10s, 1m, 15m:', '[⚡]  51%, 51%, 51%  (system)', '[⚡]  12%, 55%, 55%  (process)',
  ])
  assert.deepEqual(now, { tps: 18.2, msptMedian: 2, msptMax: 115.1, cpuProcess: 12, cpuSystem: 51 })
  assert.equal(profilePathFrom('[⚡] Data has been written to: plugins/spark/profile-1.sparkprofile', '/srv/mc'), '/srv/mc/plugins/spark/profile-1.sparkprofile')
  assert.equal(profilePathFrom('[⚡] Data has been written to: ../../etc/x.sparkprofile', '/srv/mc'), null)
  assert.equal(sparkBuiltIn('paper', '1.21.4'), true)
  assert.equal(sparkBuiltIn('paper', '1.20.6'), false)
  assert.equal(sparkBuiltIn('paper', '26.1'), true)
  assert.equal(sparkBuiltIn('fabric', '1.21.4'), false)
  assert.match(verdictFor(20, 5, []), /Va bien/)
})
