// =========================================================
// NBT — Lector mínimo del formato de datos de Minecraft
// (level.dat, playerdata/<uuid>.dat). Solo lectura.
// Los Long se devuelven como number (pierden precisión sobre
// 2^53, suficiente para lo que muestra el panel).
// =========================================================

import zlib from 'zlib'

export type Nbt = number | string | Nbt[] | { [k: string]: Nbt } | number[]

const MAX_DEPTH = 64
const MAX_ITEMS = 1_000_000

class Reader {
  private o = 0
  constructor(private b: Buffer) {}
  private need(n: number) { if (this.o + n > this.b.length) throw new Error('NBT truncado') }
  u8() { this.need(1); return this.b.readUInt8(this.o++) }
  i8() { this.need(1); return this.b.readInt8(this.o++) }
  i16() { this.need(2); const v = this.b.readInt16BE(this.o); this.o += 2; return v }
  u16() { this.need(2); const v = this.b.readUInt16BE(this.o); this.o += 2; return v }
  i32() { this.need(4); const v = this.b.readInt32BE(this.o); this.o += 4; return v }
  i64() { this.need(8); const v = Number(this.b.readBigInt64BE(this.o)); this.o += 8; return v }
  f32() { this.need(4); const v = this.b.readFloatBE(this.o); this.o += 4; return v }
  f64() { this.need(8); const v = this.b.readDoubleBE(this.o); this.o += 8; return v }
  str() { const n = this.u16(); this.need(n); const s = this.b.toString('utf8', this.o, this.o + n); this.o += n; return s }
  len() { const n = this.i32(); if (n < 0 || n > MAX_ITEMS) throw new Error('NBT inválido'); return n }

  payload(type: number, depth: number): Nbt {
    if (depth > MAX_DEPTH) throw new Error('NBT demasiado profundo')
    switch (type) {
      case 1: return this.i8()
      case 2: return this.i16()
      case 3: return this.i32()
      case 4: return this.i64()
      case 5: return this.f32()
      case 6: return this.f64()
      case 7: { const n = this.len(); const a: number[] = []; for (let i = 0; i < n; i++) a.push(this.i8()); return a }
      case 8: return this.str()
      case 9: {
        const t = this.u8(); const n = this.len(); const a: Nbt[] = []
        for (let i = 0; i < n; i++) a.push(this.payload(t, depth + 1))
        return a
      }
      case 10: {
        const o: { [k: string]: Nbt } = {}
        for (;;) {
          const t = this.u8()
          if (t === 0) return o
          const k = this.str()
          o[k] = this.payload(t, depth + 1)
        }
      }
      case 11: { const n = this.len(); const a: number[] = []; for (let i = 0; i < n; i++) a.push(this.i32()); return a }
      case 12: { const n = this.len(); const a: number[] = []; for (let i = 0; i < n; i++) a.push(this.i64()); return a }
      default: throw new Error(`Tipo NBT desconocido: ${type}`)
    }
  }

  root(): Nbt {
    const t = this.u8()
    if (t !== 10) throw new Error('NBT sin compuesto raíz')
    this.str()
    return this.payload(10, 0)
  }
}

// Lee un archivo NBT (comprimido con gzip o sin comprimir)
export function parseNbt(buf: Buffer): Nbt {
  const raw = buf.length > 1 && buf[0] === 0x1f && buf[1] === 0x8b ? zlib.gunzipSync(buf, { maxOutputLength: 64 * 1024 * 1024 }) : buf
  return new Reader(raw).root()
}

// Acceso seguro: get(nbt, 'Data', 'SpawnX')
export function get(n: Nbt | undefined, ...keys: (string | number)[]): Nbt | undefined {
  let cur: Nbt | undefined = n
  for (const k of keys) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined
    cur = (cur as Record<string | number, Nbt>)[k]
  }
  return cur
}
