// =========================================================
// BUSCADOR DE LAG (Spark)
// ---------------------------------------------------------
// Spark mide qué hace el servidor en cada tick. Se usa así:
//   - "spark tps"  → TPS, duración de los ticks y CPU ahora mismo
//   - "spark profiler start --timeout N --save-to-file" → guarda un
//     perfil en plugins/spark/*.sparkprofile (no sube nada a internet)
// El perfil es protobuf (SamplerData de spark). Aquí se lee a mano y se
// reparte el tiempo del hilo principal entre plugins/mods y partes del
// juego, sin contar el tiempo en que el servidor está esperando.
// Paper/Purpur 1.21+ ya traen Spark; en otros se instala de Modrinth.
// =========================================================

import fs from 'fs'
import path from 'path'
import { gunzipSync } from 'zlib'
import { isProxy } from './proxy'

export const SPARK_PROJECT = 'l6YH9Als' // Modrinth
export const PROFILE_SECONDS = 30

// ── Protobuf mínimo ──────────────────────────────────────
type Field = { wire: number; num?: number; big?: bigint; buf?: Buffer }

function readVarint(b: Buffer, pos: number): [bigint, number] {
  let result = 0n
  let shift = 0n
  for (;;) {
    if (pos >= b.length) throw new Error('protobuf: varint cortado')
    const byte = b[pos++]
    result |= BigInt(byte & 0x7f) << shift
    if (!(byte & 0x80)) return [result, pos]
    shift += 7n
    if (shift > 70n) throw new Error('protobuf: varint demasiado largo')
  }
}

// Lee un mensaje y devuelve sus campos agrupados por número
export function decodeMessage(b: Buffer): Map<number, Field[]> {
  const out = new Map<number, Field[]>()
  let pos = 0
  while (pos < b.length) {
    const [key, p1] = readVarint(b, pos)
    pos = p1
    const num = Number(key >> 3n)
    const wire = Number(key & 7n)
    let f: Field
    if (wire === 0) {
      const [v, p2] = readVarint(b, pos); pos = p2
      f = { wire, big: v, num: Number(BigInt.asIntN(64, v)) }
    } else if (wire === 1) {
      if (pos + 8 > b.length) throw new Error('protobuf: double cortado')
      f = { wire, num: b.readDoubleLE(pos), buf: b.subarray(pos, pos + 8) }; pos += 8
    } else if (wire === 2) {
      const [len, p2] = readVarint(b, pos); pos = p2
      const end = pos + Number(len)
      if (end > b.length) throw new Error('protobuf: campo cortado')
      f = { wire, buf: b.subarray(pos, end) }; pos = end
    } else if (wire === 5) {
      if (pos + 4 > b.length) throw new Error('protobuf: fixed32 cortado')
      f = { wire, num: b.readFloatLE(pos), buf: b.subarray(pos, pos + 4) }; pos += 4
    } else {
      throw new Error(`protobuf: tipo ${wire} no soportado`)
    }
    const list = out.get(num)
    if (list) list.push(f); else out.set(num, [f])
  }
  return out
}

const str = (m: Map<number, Field[]>, n: number) => m.get(n)?.[0]?.buf?.toString('utf8') ?? ''
const num = (m: Map<number, Field[]>, n: number) => m.get(n)?.[0]?.num ?? 0
const sub = (m: Map<number, Field[]>, n: number) => {
  const f = m.get(n)?.[0]
  return f?.buf && f.wire === 2 ? decodeMessage(f.buf) : new Map<number, Field[]>()
}
const subs = (m: Map<number, Field[]>, n: number) =>
  (m.get(n) ?? []).filter((f) => f.wire === 2 && f.buf).map((f) => decodeMessage(f.buf!))

// repeated double (empaquetado o no)
function doubles(m: Map<number, Field[]>, n: number): number[] {
  const out: number[] = []
  for (const f of m.get(n) ?? []) {
    if (f.wire === 1) out.push(f.num!)
    else if (f.wire === 2 && f.buf) for (let i = 0; i + 8 <= f.buf.length; i += 8) out.push(f.buf.readDoubleLE(i))
  }
  return out
}

// repeated int32 (empaquetado o no)
function ints(m: Map<number, Field[]>, n: number): number[] {
  const out: number[] = []
  for (const f of m.get(n) ?? []) {
    if (f.wire === 0) out.push(f.num!)
    else if (f.wire === 2 && f.buf) {
      let p = 0
      while (p < f.buf.length) { const [v, p2] = readVarint(f.buf, p); out.push(Number(BigInt.asIntN(32, v))); p = p2 }
    }
  }
  return out
}

function stringMap(m: Map<number, Field[]>, n: number): Map<string, string> {
  const out = new Map<string, string>()
  for (const e of subs(m, n)) out.set(str(e, 1), str(e, 2))
  return out
}

// ── Análisis del perfil ──────────────────────────────────
export interface LagSlice { name: string; kind: 'source' | 'game'; percent: number; ms: number }
export interface LagReport {
  platform: string
  seconds: number
  ticks: number
  tps: number | null
  msptMean: number | null
  msptMax: number | null
  busyPercent: number          // del tiempo total, cuánto trabajó el hilo principal
  slices: LagSlice[]           // de mayor a menor (porcentaje del tiempo trabajando)
  world: { players: number | null; entities: number | null; tileEntities: number | null; chunks: number | null }
  verdict: string
}

// Métodos en los que el servidor está esperando el próximo tick (no es lag)
const IDLE = /^(waitUntilNextTick|managedBlock|waitForTasks|parkNanos|park|sleep|idle|pollTask|waitForNextTick|runAllTasksWithTimeout|awaitNanos|await|onSpinWait|yield)$/

// Partes del juego (por nombre de clase; con nombres de Mojang en Paper/NeoForge)
const GAME: Array<[string, RegExp]> = [
  ['Generación y carga de chunks', /levelgen|ChunkMap|ChunkGenerator|ChunkStatus|ChunkHolder|ServerChunkCache|worldgen|NoiseBased|ChunkTaskScheduler|chunk\.|ChunkSystem|Structure/],
  ['Bloques con lógica (hornos, tolvas, redstone)', /BlockEntity|TileEntity|Hopper|Redstone|Piston|ScheduledTick|LevelTicks|neighborChanged|Comparator/],
  ['Mobs, animales e ítems tirados', /\.world\.entity\.|EntityTick|tickNonPassenger|PathNavigation|pathfinder|\.ai\.|Brain|Mob\b|ItemEntity|EntityLookup|Entity\b/],
  ['Guardado del mundo', /RegionFile|IOWorker|ChunkStorage|saveAll|SavedData|NbtIo|storage\./],
  ['Jugadores y red', /network|Connection|PlayerList|ServerGamePacketListener|ServerPlayer|PlayerChunkLoader|Packet/],
  ['Iluminación', /lighting|LightEngine|starlight/i],
]

interface Node { cls: string; method: string; time: number; children: number[] }

function classify(path: Node[], sources: Map<string, string>): { name: string; kind: 'source' | 'game' } | 'idle' {
  // De la más profunda a la raíz: la primera que pertenezca a un plugin/mod manda
  for (let i = path.length - 1; i >= 0; i--) {
    if (IDLE.test(path[i].method)) return 'idle'
  }
  for (let i = path.length - 1; i >= 0; i--) {
    const s = sources.get(path[i].cls)
    if (s) return { name: s, kind: 'source' }
  }
  for (let i = path.length - 1; i >= 0; i--) {
    for (const [name, re] of GAME) if (re.test(path[i].cls) || re.test(path[i].method)) return { name, kind: 'game' }
  }
  return { name: 'Resto del juego', kind: 'game' }
}

export function parseProfile(raw: Buffer): LagReport {
  const b = raw[0] === 0x1f && raw[1] === 0x8b ? gunzipSync(raw) : raw
  const data = decodeMessage(b)
  const meta = sub(data, 1)
  const platform = sub(meta, 7)
  const stats = sub(meta, 8)
  const start = num(meta, 2)
  const end = num(meta, 11)
  const sources = stringMap(data, 3)

  // Tiempo propio de cada nodo, repartido por dueño
  const totals = new Map<string, { kind: 'source' | 'game'; time: number }>()
  let idle = 0
  let all = 0
  const threads = subs(data, 2)
  for (const thread of threads) {
    const name = str(thread, 1)
    if (!/server thread|main/i.test(name) && threads.length > 1) continue
    const nodes: Node[] = subs(thread, 3).map((n) => ({
      cls: str(n, 3), method: str(n, 4),
      time: doubles(n, 8).reduce((a, x) => a + x, 0),
      children: ints(n, 9),
    }))
    let roots = ints(thread, 5)
    if (!roots.length) roots = nodes.map((_, i) => i).filter((i) => !nodes.some((n) => n.children.includes(i)))
    all += doubles(thread, 4).reduce((a, x) => a + x, 0) || roots.reduce((a, r) => a + (nodes[r]?.time ?? 0), 0)

    // Recorrido sin recursión (los árboles pueden ser muy hondos)
    const stack: Array<{ i: number; path: Node[] }> = roots.filter((r) => nodes[r]).map((r) => ({ i: r, path: [nodes[r]] }))
    let guard = 0
    while (stack.length) {
      if (++guard > 2_000_000) break
      const { i, path: p } = stack.pop()!
      const node = nodes[i]
      const kids = node.children.filter((c) => nodes[c])
      const self = Math.max(0, node.time - kids.reduce((a, c) => a + nodes[c].time, 0))
      if (self > 0) {
        const c = classify(p, sources)
        if (c === 'idle') idle += self
        else {
          const t = totals.get(c.name) ?? { kind: c.kind, time: 0 }
          t.time += self
          totals.set(c.name, t)
        }
      }
      for (const k of kids) stack.push({ i: k, path: [...p, nodes[k]] })
    }
  }

  const busy = [...totals.values()].reduce((a, t) => a + t.time, 0)
  const slices: LagSlice[] = [...totals.entries()]
    .map(([name, t]) => ({ name, kind: t.kind, ms: Math.round(t.time), percent: busy ? Math.round((t.time / busy) * 1000) / 10 : 0 }))
    .filter((s) => s.percent >= 0.5)
    .sort((a, b) => b.ms - a.ms)
    .slice(0, 12)

  // Promedios de las ventanas de tiempo (jugadores, entidades, chunks)
  const windows = subs(data, 7).map((e) => sub(e, 2))
  const avg = (n: number) => windows.length ? Math.round(windows.reduce((a, w) => a + num(w, n), 0) / windows.length) : null

  const tpsMsg = sub(stats, 4)
  const mspt = sub(sub(stats, 5), 1)
  const tps = tpsMsg.size ? Math.min(20, Math.round(num(tpsMsg, 1) * 10) / 10) : null
  const msptMean = mspt.size ? Math.round(num(mspt, 1) * 10) / 10 : null
  const msptMax = mspt.size ? Math.round(num(mspt, 2) * 10) / 10 : null
  const total = all || busy + idle
  const busyPercent = total ? Math.min(100, Math.round((busy / total) * 100)) : 0

  return {
    platform: [str(platform, 2), str(platform, 3)].filter(Boolean).join(' '),
    seconds: start && end ? Math.round((end - start) / 1000) : 0,
    ticks: num(meta, 12),
    tps, msptMean, msptMax, busyPercent, slices,
    world: { players: avg(7), entities: avg(8), tileEntities: avg(9), chunks: avg(10) },
    verdict: verdictFor(tps, msptMean, slices),
  }
}

export function verdictFor(tps: number | null, mspt: number | null, slices: LagSlice[]): string {
  const top = slices[0]
  const lag = (tps !== null && tps < 18) || (mspt !== null && mspt > 45)
  if (!lag) {
    return mspt !== null && mspt > 30
      ? 'Va bien, pero está cerca del límite: si entran más jugadores puede empezar a ir lento.'
      : 'Va bien: el servidor tiene tiempo de sobra en cada tick.'
  }
  if (!top) return 'Va lento, pero no se pudo ver qué lo causa.'
  if (top.kind === 'source') return `Va lento y lo que más pesa es "${top.name}" (${top.percent}% del trabajo).`
  return `Va lento y lo que más pesa es: ${top.name.toLowerCase()} (${top.percent}% del trabajo).`
}

// ── "spark tps" ──────────────────────────────────────────
export interface TpsNow { tps: number | null; msptMedian: number | null; msptMax: number | null; cpuProcess: number | null; cpuSystem: number | null }

export function parseSparkTps(lines: string[]): TpsNow {
  const clean = lines.map((l) => l.replace(/^\[(?:⚡|\?|\S{1,2})\]\s*/, '').trim())
  const out: TpsNow = { tps: null, msptMedian: null, msptMax: null, cpuProcess: null, cpuSystem: null }
  for (let i = 0; i < clean.length; i++) {
    const next = clean[i + 1] ?? ''
    if (/^TPS from last/i.test(clean[i])) {
      // 5s, 10s, 1m, ... → se usa el de 1 minuto (tercero) o el primero que haya
      const v = next.split(',').map((x) => parseFloat(x.replace(/[^\d.]/g, ''))).filter((x) => !isNaN(x))
      if (v.length) out.tps = Math.min(20, v[2] ?? v[0])
    }
    if (/^Tick durations/i.test(clean[i])) {
      // min/med/95%ile/max; … (10s; 1m)
      const parts = next.split(';').map((x) => x.trim().split('/').map(Number))
      const p = parts[1]?.length === 4 ? parts[1] : parts[0]
      if (p?.length === 4 && p.every((x) => !isNaN(x))) { out.msptMedian = p[1]; out.msptMax = p[3] }
    }
    if (/^CPU usage/i.test(clean[i])) {
      for (const l of clean.slice(i + 1, i + 3)) {
        const v = l.match(/([\d.]+)%/)
        if (!v) continue
        if (/system/i.test(l)) out.cpuSystem = parseFloat(v[1])
        if (/process/i.test(l)) out.cpuProcess = parseFloat(v[1])
      }
    }
  }
  return out
}

// ── ¿Tiene Spark? ────────────────────────────────────────
// Paper y Purpur lo traen desde la 1.21; si no, hay que instalarlo.
export function sparkBuiltIn(software: string, version: string): boolean {
  // Folia lo trae pero desactivado: ahí cuenta solo si se instaló el plugin
  if (!['paper', 'purpur'].includes(software)) return false
  const m = version.match(/^(\d+)\.(\d+)/)
  if (!m) return false
  const major = Number(m[1]); const minor = Number(m[2])
  return major > 1 || minor >= 21
}

export function sparkInstalled(dir: string): boolean {
  for (const folder of ['plugins', 'mods']) {
    try {
      if (fs.readdirSync(path.join(dir, folder)).some((f) => /^spark[-_.].*\.jar$/i.test(f) || /^spark\.jar$/i.test(f))) return true
    } catch { /* no existe */ }
  }
  return false
}

// ¿Se puede usar Spark en este servidor? (Java, no proxy, no vanilla)
const NO_SPARK = new Set(['vanilla'])
export function sparkStatus(row: { software: string; version: string; edition: string }, dir: string) {
  const supported = row.edition === 'java' && !isProxy(row.software) && !NO_SPARK.has(row.software)
  const builtIn = supported && sparkBuiltIn(row.software, row.version)
  const installed = supported && (builtIn || sparkInstalled(dir))
  return { supported, builtIn, installed }
}

// Líneas que responde spark: "[⚡] …" (o "[?] …" si la consola no es UTF-8)
export const isSparkLine = (text: string) => /^\[(?:⚡|\?)\]/.test(text)

// Ruta del perfil que anunció spark ("Data has been written to: …")
export function profilePathFrom(line: string, serverDir: string): string | null {
  const m = line.match(/written to:\s*(\S+\.sparkprofile)/i)
  if (!m) return null
  const p = path.resolve(serverDir, m[1])
  return p.startsWith(path.resolve(serverDir) + path.sep) ? p : null
}
