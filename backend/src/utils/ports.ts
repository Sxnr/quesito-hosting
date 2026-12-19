// =========================================================
// PUERTOS — qué puertos TCP están en escucha en el host y
// cuál es el primero libre de un rango. Lo usan Minecraft
// y Terraria al crear servidores.
// =========================================================

import fs from 'fs'

// Lee el formato de /proc/net/tcp(6): "sl local_address rem_address st ..."
// y devuelve los puertos locales en estado LISTEN (0A).
export function parseListeningPorts(content: string): Set<number> {
  const set = new Set<number>()
  for (const line of content.split('\n').slice(1)) {
    const parts = line.trim().split(/\s+/)
    if (parts.length < 4 || parts[3] !== '0A') continue
    const port = parseInt(parts[1].split(':').pop() || '', 16)
    if (!Number.isNaN(port)) set.add(port)
  }
  return set
}

// Puertos TCP en escucha en el host (lee /proc/net/tcp y tcp6)
export function hostListeningPorts(): Set<number> {
  const set = new Set<number>()
  for (const file of ['/proc/net/tcp', '/proc/net/tcp6']) {
    try {
      for (const p of parseListeningPorts(fs.readFileSync(file, 'utf8'))) set.add(p)
    } catch { /* sin /proc */ }
  }
  return set
}

// Primer puerto de [base, base+count) que no esté reservado por el panel
// ni en uso por otro programa. null si el rango está lleno.
export function pickFreePort(base: number, count: number, ...taken: Iterable<number>[]): number | null {
  const used = new Set<number>()
  for (const t of taken) for (const p of t) used.add(p)
  for (let p = base; p < base + count; p++) if (!used.has(p)) return p
  return null
}
