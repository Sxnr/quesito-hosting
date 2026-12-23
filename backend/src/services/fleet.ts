// =========================================================
// FLOTA — Todos los servidores en una sola lista
// ---------------------------------------------------------
// La usan la paleta de comandos (Ctrl+K), el dashboard y las
// acciones en grupo (encender, apagar, reiniciar o respaldar
// varios servidores de una vez). Respeta los permisos de cada
// usuario: un amigo solo ve y toca lo que se le compartió.
// =========================================================

import type { FastifyInstance } from 'fastify'
import { atLeast, type Access, type Game, type Level } from './permissions'

export type FleetKind = 'minecraft' | 'terraria' | 'teamspeak' | 'bot'
export type FleetAction = 'start' | 'stop' | 'restart' | 'backup'

export interface FleetItem {
  kind: FleetKind
  id: number
  name: string
  status: string            // online | offline | starting | stopping | crashed…
  players: number | null
  access: Access
  path: string              // a dónde lleva en el panel
}

export interface FleetResult { kind: FleetKind; id: number; name: string; ok: boolean; message: string }

const NEED: Record<FleetAction, Level> = { start: 'operate', stop: 'operate', restart: 'operate', backup: 'manage' }

export const isFleetKind = (k: unknown): k is FleetKind =>
  k === 'minecraft' || k === 'terraria' || k === 'teamspeak' || k === 'bot'

export class Fleet {
  constructor(private app: FastifyInstance) {}

  private async raw(): Promise<Omit<FleetItem, 'access'>[]> {
    const a = this.app
    const out: Omit<FleetItem, 'access'>[] = []
    try {
      for (const s of await a.minecraft.listInstances()) {
        out.push({ kind: 'minecraft', id: s.id, name: s.name, status: s.status, players: s.playerCount ?? 0, path: `/minecraft/${s.id}` })
      }
    } catch { /* sin Minecraft */ }
    try {
      for (const s of await a.terraria.list()) {
        out.push({ kind: 'terraria', id: s.id, name: s.name, status: s.status, players: s.playerCount ?? 0, path: `/terraria?id=${s.id}` })
      }
    } catch { /* sin Terraria */ }
    try {
      for (const s of await a.teamspeak.list()) {
        const r = s as { id: number; name: string; status?: string; playerCount?: number }
        out.push({ kind: 'teamspeak', id: r.id, name: r.name, status: r.status ?? 'offline', players: r.playerCount ?? null, path: `/teamspeak?id=${r.id}` })
      }
    } catch { /* sin TeamSpeak */ }
    try {
      for (const b of a.bots.listBots()) {
        out.push({ kind: 'bot', id: b.id, name: b.name, status: b.status, players: null, path: `/bots/${b.id}` })
      }
    } catch { /* sin bots */ }
    return out
  }

  /** Lo que este usuario puede ver, con su nivel de acceso */
  async list(user: { id: number; role?: string }): Promise<FleetItem[]> {
    const all = await this.raw()
    if (user.role === 'admin') return all.map((s) => ({ ...s, access: 'admin' as Access }))
    const out: FleetItem[] = []
    const vis = new Map<Game, 'all' | Map<number, Level>>()
    for (const s of all) {
      const game = s.kind as Game
      if (!vis.has(game)) vis.set(game, await this.app.perms.visible(user, game))
      const v = vis.get(game)!
      const lvl = v === 'all' ? 'admin' : v.get(s.id)
      if (lvl) out.push({ ...s, access: lvl })
    }
    return out
  }

  private async act(kind: FleetKind, id: number, action: FleetAction): Promise<string> {
    const a = this.app
    if (action === 'backup') {
      const svc = kind === 'minecraft' ? a.mcBackups : kind === 'terraria' ? a.trBackups : kind === 'teamspeak' ? a.tsBackups : a.botBackups
      const b = await svc.create(id, { kind: 'manual', note: 'Respaldo en grupo' }) as { size_bytes?: string | number }
      const bytes = Number(b?.size_bytes ?? 0)
      if (!bytes) return 'Backup listo'
      return bytes < 1024 * 1024 ? `Backup listo (${Math.max(1, Math.round(bytes / 1024))} KB)` : `Backup listo (${(bytes / 1024 / 1024).toFixed(1)} MB)`
    }
    switch (kind) {
      case 'minecraft':
        if (action === 'start') await a.minecraft.startInstance(id)
        else if (action === 'stop') await a.minecraft.stopInstance(id)
        else await a.minecraft.restartInstance(id)
        break
      case 'terraria':
        if (action === 'start') await a.terraria.start(id)
        else if (action === 'stop') await a.terraria.stop(id)
        else await a.terraria.restart(id)
        break
      case 'teamspeak':
        if (action === 'start') await a.teamspeak.start(id)
        else if (action === 'stop') await a.teamspeak.stop(id)
        else await a.teamspeak.restart(id)
        break
      case 'bot':
        if (action === 'start') a.bots.startBot(id)
        else if (action === 'stop') a.bots.stopBot(id)
        else a.bots.restartBot(id)
        break
    }
    return action === 'start' ? 'Encendiendo' : action === 'stop' ? 'Apagando' : 'Reiniciando'
  }

  /**
   * Hace la acción en cada servidor. Los backups van de a uno (son pesados
   * para el disco); encender/apagar van todos a la vez.
   */
  async bulk(user: { id: number; role?: string }, action: FleetAction, targets: { kind: FleetKind; id: number }[]): Promise<FleetResult[]> {
    const visible = new Map((await this.list(user)).map((s) => [`${s.kind}:${s.id}`, s]))
    const seen = new Set<string>()
    const jobs = targets.filter((t) => {
      const k = `${t.kind}:${t.id}`
      if (seen.has(k)) return false
      seen.add(k); return true
    })
    const one = async (t: { kind: FleetKind; id: number }): Promise<FleetResult> => {
      const s = visible.get(`${t.kind}:${t.id}`)
      if (!s) return { ...t, name: `#${t.id}`, ok: false, message: 'No encontrado' }
      if (!atLeast(s.access, NEED[action])) return { ...t, name: s.name, ok: false, message: 'Sin permiso' }
      try { return { ...t, name: s.name, ok: true, message: await this.act(t.kind, t.id, action) } }
      catch (e) { return { ...t, name: s.name, ok: false, message: (e as Error).message || 'Error' } }
    }
    if (action === 'backup') {
      const out: FleetResult[] = []
      for (const t of jobs) out.push(await one(t))
      return out
    }
    return Promise.all(jobs.map(one))
  }
}
