// =========================================================
// CICLO DE VIDA — Apagado limpio y reencendido automático.
// Al recibir SIGTERM/SIGINT (pm2 restart, actualización, apagar el
// equipo) se anota qué estaba encendido, se apaga todo en orden
// guardando los mundos, y al volver a arrancar se prende de nuevo.
// =========================================================

import { spawnSync } from 'child_process'
import type { Pool } from 'pg'

export interface Service {
  game: string                     // 'database' | 'minecraft' | 'terraria' | 'teamspeak'
  running(): number[]
  shutdown(): Promise<void>
  start(id: number): Promise<void>
}

// Tiempo máximo para apagar todo (PM2 espera kill_timeout = 60 s)
const SHUTDOWN_LIMIT_MS = Number(process.env.SHUTDOWN_LIMIT_MS || 45_000)
// Pausa entre encendidos para no saturar CPU y disco al arrancar
const RESUME_GAP_MS = Number(process.env.RESUME_GAP_MS || 4_000)

export async function saveRunning(db: Pool, services: Service[]): Promise<number> {
  const rows = services.flatMap((s) => s.running().map((id) => [s.game, id] as const))
  await db.query('DELETE FROM resume_on_boot')
  for (const [game, id] of rows) {
    await db.query('INSERT INTO resume_on_boot (game, server_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [game, id])
  }
  return rows.length
}

// Apaga los juegos y después las bases de datos (los plugins pueden usarlas
// mientras guardan). Si algo no cierra a tiempo, mata a los procesos hijos.
export async function shutdownAll(games: Service[], databases: Service[], log: (m: string) => void): Promise<void> {
  let timer: NodeJS.Timeout | undefined
  const limit = new Promise<'timeout'>((r) => { timer = setTimeout(() => r('timeout'), SHUTDOWN_LIMIT_MS) })
  const work = (async () => {
    await Promise.all(games.map((s) => s.shutdown().catch(() => {})))
    await Promise.all(databases.map((s) => s.shutdown().catch(() => {})))
    return 'ok' as const
  })()
  const r = await Promise.race([work, limit])
  clearTimeout(timer)
  if (r === 'timeout') {
    log(`Apagado: pasaron ${SHUTDOWN_LIMIT_MS / 1000} s y quedan procesos; se fuerzan a cerrar`)
    spawnSync('pkill', ['-KILL', '-P', String(process.pid)])
  }
}

// Prende lo que estaba encendido: primero bases de datos, luego juegos
export async function resumeRunning(db: Pool, services: Service[], log: (m: string) => void): Promise<void> {
  const { rows } = await db.query<{ game: string; server_id: number }>(
    'DELETE FROM resume_on_boot RETURNING game, server_id')
  if (!rows.length) return
  const order = (g: string) => (g === 'database' ? 0 : 1)
  rows.sort((a, b) => order(a.game) - order(b.game) || a.server_id - b.server_id)
  log(`Reencendiendo ${rows.length} servidor(es) que estaban prendidos antes del reinicio`)
  for (const [i, r] of rows.entries()) {
    const svc = services.find((s) => s.game === r.game)
    if (!svc) continue
    if (i > 0) await new Promise((res) => setTimeout(res, RESUME_GAP_MS))
    try {
      await svc.start(r.server_id)
    } catch (err) {
      log(`No se pudo reencender ${r.game} #${r.server_id}: ${(err as Error).message}`)
    }
  }
}
