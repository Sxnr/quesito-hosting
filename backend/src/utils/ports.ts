// Puertos TCP en escucha en el host (lee /proc/net/tcp y tcp6, estado LISTEN)
import fs from 'fs'

export function hostListeningPorts(): Set<number> {
  const set = new Set<number>()
  for (const file of ['/proc/net/tcp', '/proc/net/tcp6']) {
    try {
      for (const line of fs.readFileSync(file, 'utf8').split('\n').slice(1)) {
        const parts = line.trim().split(/\s+/)
        if (parts.length < 4 || parts[3] !== '0A') continue
        const port = parseInt(parts[1].split(':').pop() || '', 16)
        if (!Number.isNaN(port)) set.add(port)
      }
    } catch { /* sin /proc */ }
  }
  return set
}
