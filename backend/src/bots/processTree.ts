// =========================================================
// Apagar un proceso con todos sus hijos (Linux)
// Los bots se lanzan con detached:true, así que primero se
// manda la señal al grupo y luego se recorre /proc por si
// algún hijo quedó fuera del grupo.
// =========================================================

import fs from 'fs'
import type { ChildProcess } from 'child_process'

// Mata el proceso y todo su árbol hijo (grupo de procesos + walk de /proc)
export function killTree(proc: ChildProcess, signal: NodeJS.Signals): void {
  if (!proc.pid) return
  const pid = proc.pid
  // 1) Grupo de procesos (el bot se lanza con detached:true)
  try { process.kill(-pid, signal) } catch {}
  // 2) Walk recursivo de hijos leyendo /proc (Linux) — garantiza matar node/Discord
  try { killProcTree(pid, signal) } catch {}
  // 3) Por si acaso, el proceso directo
  try { proc.kill(signal) } catch {}
}

// Recorre /proc y mata todos los descendientes del pid dado (Linux)
export function killProcTree(pid: number, signal: NodeJS.Signals): void {
  let children: number[] = []
  try {
    children = fs.readdirSync('/proc')
      .map((p) => parseInt(p, 10))
      .filter((n) => Number.isInteger(n))
      .filter((p) => {
        try {
          const stat = fs.readFileSync(`/proc/${p}/stat`, 'utf8')
          const rest = stat.slice(stat.indexOf(')') + 2)
          const ppid = parseInt(rest.split(' ')[1], 10)
          return ppid === pid
        } catch {
          return false
        }
      })
  } catch {}
  for (const c of children) killProcTree(c, signal)
  try { process.kill(pid, signal) } catch {}
}

// Memoria (RSS) de un proceso y todos sus hijos, en MB
export function treeRssMb(pid: number): number {
  const parent = new Map<number, number>()
  let pids: number[] = []
  try { pids = fs.readdirSync('/proc').map((p) => parseInt(p, 10)).filter((n) => Number.isInteger(n)) } catch { return 0 }
  for (const p of pids) {
    try {
      const stat = fs.readFileSync(`/proc/${p}/stat`, 'utf8')
      parent.set(p, parseInt(stat.slice(stat.indexOf(')') + 2).split(' ')[1], 10))
    } catch { /* terminó */ }
  }
  const tree = new Set([pid])
  let grew = true
  while (grew) {
    grew = false
    for (const [p, pp] of parent) if (!tree.has(p) && tree.has(pp)) { tree.add(p); grew = true }
  }
  let pages = 0
  for (const p of tree) {
    try { pages += parseInt(fs.readFileSync(`/proc/${p}/statm`, 'utf8').split(' ')[1], 10) || 0 } catch { /* terminó */ }
  }
  return Math.round((pages * 4096) / 1048576)
}

/** Memoria (MB) y tiempo de CPU acumulado (ticks) de un proceso y sus hijos */
export function treeUsage(pid: number): { rssMb: number; ticks: number } | null {
  const parent = new Map<number, number>()
  const ticks = new Map<number, number>()
  let pids: number[] = []
  try { pids = fs.readdirSync('/proc').map((p) => parseInt(p, 10)).filter((n) => Number.isInteger(n)) } catch { return null }
  for (const p of pids) {
    try {
      const stat = fs.readFileSync(`/proc/${p}/stat`, 'utf8')
      const f = stat.slice(stat.indexOf(')') + 2).split(' ')
      parent.set(p, parseInt(f[1], 10))
      ticks.set(p, (Number(f[11]) || 0) + (Number(f[12]) || 0))
    } catch { /* terminó */ }
  }
  if (!parent.has(pid)) return null
  const tree = new Set([pid])
  let grew = true
  while (grew) {
    grew = false
    for (const [p, pp] of parent) if (!tree.has(p) && tree.has(pp)) { tree.add(p); grew = true }
  }
  let pages = 0; let t = 0
  for (const p of tree) {
    t += ticks.get(p) ?? 0
    try { pages += parseInt(fs.readFileSync(`/proc/${p}/statm`, 'utf8').split(' ')[1], 10) || 0 } catch { /* terminó */ }
  }
  return { rssMb: Math.round((pages * 4096) / 1048576), ticks: t }
}

// Procesos que corren dentro de las carpetas de los bots (<base>/bot_N/...).
// Sirve para encontrar bots huérfanos: si el panel se cae o se reinicia sin
// alcanzar a apagarlos, siguen vivos sin dueño (y sin a dónde escribir sus
// logs, lo que puede dejarlos al 100 % de CPU).
export function procsInBotDirs(baseDir: string): number[] {
  let base: string
  try { base = fs.realpathSync(baseDir) } catch { return [] }
  const out: number[] = []
  let pids: number[] = []
  try { pids = fs.readdirSync('/proc').map((p) => parseInt(p, 10)).filter((n) => Number.isInteger(n)) } catch { return [] }
  for (const p of pids) {
    if (p === process.pid) continue
    try {
      const cwd = fs.readlinkSync(`/proc/${p}/cwd`)
      const rel = cwd.startsWith(base + '/') ? cwd.slice(base.length + 1) : null
      if (rel && /^bot_\d+(\/|$)/.test(rel)) out.push(p)
    } catch { /* de otro usuario o ya terminó */ }
  }
  return out
}
