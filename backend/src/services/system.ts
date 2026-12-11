// =========================================================
// SYSTEM SERVICE — Lee métricas reales del sistema operativo
// Usa el módulo nativo 'os' de Node.js + lectura de /proc
// =========================================================

import os from 'os'
import { readFile } from 'fs/promises'
import { readFileSync } from 'fs'

// ── CPU ──────────────────────────────────────────────────

// Lee el uso de CPU comparando dos snapshots de /proc/stat
// Node os.cpus() solo da valores acumulados, hay que calcular la diferencia
export const getCpuUsage = (): Promise<number> => {
  return new Promise(resolve => {
    const cpus1 = os.cpus()

    // Espera 200ms y toma otro snapshot para calcular la diferencia
    setTimeout(() => {
      const cpus2 = os.cpus()
      let idle = 0, total = 0

      for (let i = 0; i < cpus1.length; i++) {
        const t1 = Object.values(cpus1[i].times).reduce((a, b) => a + b, 0)
        const t2 = Object.values(cpus2[i].times).reduce((a, b) => a + b, 0)
        idle  += cpus2[i].times.idle  - cpus1[i].times.idle
        total += t2 - t1
      }

      // Porcentaje de uso = (1 - idle/total) * 100
      const usage = total > 0 ? Math.round((1 - idle / total) * 100) : 0
      resolve(usage)
    }, 200)
  })
}

// ── Temperatura CPU (Linux) ──────────────────────────────
// En PCs/servidores Intel la temperatura real del CPU está en hwmon
// "coretemp" (Package id 0); thermal_zone0 suele ser la placa (acpitz)
// y marca mucho menos. Se busca en este orden y se recuerda la ruta.
let tempPath: string | null | undefined

const findTempPath = async (): Promise<string | null> => {
  const { readdir } = await import('fs/promises')
  // 1) hwmon de CPU: coretemp (Intel), k10temp/zenpower (AMD)
  try {
    for (const h of await readdir('/sys/class/hwmon')) {
      const base = `/sys/class/hwmon/${h}`
      const name = (await readFile(`${base}/name`, 'utf-8').catch(() => '')).trim()
      if (!['coretemp', 'k10temp', 'zenpower', 'cpu_thermal'].includes(name)) continue
      const files = await readdir(base)
      // Prefiere la sonda "Package"/"Tctl"; si no, temp1
      for (const f of files.filter((x) => /^temp\d+_label$/.test(x))) {
        const label = (await readFile(`${base}/${f}`, 'utf-8')).trim()
        if (/package|tctl|tdie/i.test(label)) return `${base}/${f.replace('_label', '_input')}`
      }
      if (files.includes('temp1_input')) return `${base}/temp1_input`
    }
  } catch { /* sin hwmon */ }
  // 2) thermal_zone de tipo x86_pkg_temp, o la primera que exista
  try {
    const zones = (await readdir('/sys/class/thermal')).filter((z) => z.startsWith('thermal_zone'))
    for (const z of zones) {
      const type = (await readFile(`/sys/class/thermal/${z}/type`, 'utf-8').catch(() => '')).trim()
      if (type === 'x86_pkg_temp') return `/sys/class/thermal/${z}/temp`
    }
    if (zones.length) return `/sys/class/thermal/${zones[0]}/temp`
  } catch { /* sin thermal */ }
  return null
}

export const getCpuTemp = async (): Promise<number | undefined> => {
  if (tempPath === undefined) tempPath = await findTempPath()
  if (!tempPath) return undefined
  try {
    // Los archivos devuelven miligrados (ej: 45000 = 45°C)
    return Math.round(parseInt((await readFile(tempPath, 'utf-8')).trim()) / 1000)
  } catch {
    tempPath = undefined // se volverá a buscar
    return undefined
  }
}

// ── Métricas completas del sistema ───────────────────────
export const getSystemMetrics = async (net?: { state: NetState }) => {
  const [cpuUsage, cpuTemp] = await Promise.all([getCpuUsage(), getCpuTemp()])

  const totalMem = os.totalmem()
  const freeMem  = os.freemem()
  const usedMem  = totalMem - freeMem

  // Convierte bytes a GB con 2 decimales
  const toGB = (bytes: number) => Math.round((bytes / 1024 ** 3) * 100) / 100

  return {
    cpu: {
      usage:  cpuUsage,
      cores:  os.cpus().length,
      model:  os.cpus()[0]?.model?.trim() || 'Unknown',
      temp:   cpuTemp,
    },
    ram: {
      used:    toGB(usedMem),
      total:   toGB(totalMem),
      percent: Math.round((usedMem / totalMem) * 100),
    },
    network: (() => {
      const r = netRate(net?.state ?? null)
      if (net) net.state = r.state
      return { rx: r.rx, tx: r.tx }
    })(),
    uptime:  Math.floor(os.uptime()),
    hostname: os.hostname(),
    os:      `${os.type()} ${os.release()}`,
    loadAvg: os.loadavg().map(n => Math.round(n * 100) / 100),
  }
}

// ── Red — suma de las interfaces físicas ─────────────────
// Se calcula la velocidad comparando dos lecturas de /proc/net/dev.
// Cada consumidor (cada WebSocket, el monitor) guarda SU lectura
// anterior: si compartieran una sola, con dos pestañas abiertas los
// intervalos se pisan y la velocidad sale mal.
export type NetState = { rxBytes: number; txBytes: number; time: number } | null

// Interfaces que no son tráfico real hacia afuera (o que duplicarían
// el tráfico de la física, como las VPN/ZeroTier que viajan por ella)
const VIRTUAL_IFACE = /^(lo|veth|docker|br-|virbr|tun|tap|wg|zt|tailscale|vnet|cni|flannel)/

export const readNetCounters = (): { rxBytes: number; txBytes: number } => {
  let rxBytes = 0
  let txBytes = 0
  try {
    const content = readFileSync('/proc/net/dev', 'utf-8')
    for (const line of content.split('\n')) {
      const parts = line.trim().split(/:\s*/)
      if (parts.length < 2) continue
      if (VIRTUAL_IFACE.test(parts[0])) continue
      const nums = parts[1].split(/\s+/)
      rxBytes += parseInt(nums[0]) || 0 // bytes recibidos
      txBytes += parseInt(nums[8]) || 0 // bytes enviados
    }
  } catch { /* sin /proc */ }
  return { rxBytes, txBytes }
}

// Devuelve MB/s (con 4 decimales: 0,0005 MB/s = 0,5 KB/s) y el nuevo estado
export const netRate = (prev: NetState): { rx: number; tx: number; state: NetState } => {
  const { rxBytes, txBytes } = readNetCounters()
  const now = Date.now()
  const state = { rxBytes, txBytes, time: now }
  if (!prev) return { rx: 0, tx: 0, state }
  const dt = (now - prev.time) / 1000
  if (dt <= 0) return { rx: 0, tx: 0, state }
  const mb = 1024 * 1024
  const round = (n: number) => Math.max(0, Math.round(n * 10_000) / 10_000)
  return {
    rx: round((rxBytes - prev.rxBytes) / dt / mb),
    tx: round((txBytes - prev.txBytes) / dt / mb),
    state,
  }
}

// ── Disco — lectura de /proc/mounts o df ─────────────────
export const getDiskUsage = async () => {
  try {
    // Ejecutamos df para obtener uso del disco raíz
    const { execSync } = await import('child_process')
    const output = execSync("df -BGB / | tail -1").toString().trim()
    const parts  = output.split(/\s+/)

    // df devuelve: filesystem, size, used, avail, use%, mountpoint
    const total   = parseInt(parts[1])
    const used    = parseInt(parts[2])
    const percent = parseInt(parts[4])

    return { used, total, percent }
  } catch {
    // Fallback si df no está disponible
    return { used: 0, total: 0, percent: 0 }
  }
}

// ── Todos los discos montados ───────────────────────────
export const getDisks = async (): Promise<
  Array<{ filesystem: string; mount: string; total: number; used: number; percent: number }>
> => {
  try {
    const { execSync } = await import('child_process')
    // Excluye sistemas de archivos virtuales/tmpfs/overlay
    const output = execSync(
      "df -BGB -P -x tmpfs -x devtmpfs -x overlay -x squashfs -x udev 2>/dev/null || df -BGB -P",
    )
      .toString()
      .trim()
      .split('\n')
      .slice(1) // quita el header

    return output
      .map((line) => line.trim().split(/\s+/))
      .filter((p) => p.length >= 6)
      .map((p) => ({
        filesystem: p[0],
        total: parseInt(p[1]) || 0,
        used: parseInt(p[2]) || 0,
        // p[4] es "use%" → quitamos el %
        percent: parseInt(p[4]) || 0,
        mount: p[p.length - 1],
      }))
  } catch {
    return []
  }
}