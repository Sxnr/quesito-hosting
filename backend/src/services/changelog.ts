// =========================================================
// CHANGELOG — Avisos a Discord de lo que cambia en el panel
// ---------------------------------------------------------
// 1) Actualizaciones del panel: al arrancar compara el commit actual
//    con el último avisado y manda un embed por cada commit nuevo.
// 2) Actividad: cambios hechos desde el panel (servidores creados o
//    borrados, permisos, usuarios, energía…), agrupados en un mensaje.
// Usa su propio webhook o, si está vacío, el de las alertas.
// =========================================================

import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import axios from 'axios'
import type { Pool } from 'pg'
import type { MonitorService } from './monitor'

export interface ActivityEvent {
  actor?: string
  title: string
  detail?: string
  kind?: 'create' | 'delete' | 'change' | 'power'
}

interface Commit { hash: string; subject: string; body: string; date: string }

const STATE_KEY = 'last_announced_commit'
const NOTIFY_KEY = 'last_notified_commit'
const MAX_EMBEDS = 10           // límite de Discord por mensaje
const MAX_TOTAL_CHARS = 5500    // Discord corta en 6000 por mensaje
const FLUSH_MS = 5000
const COLORS = { update: 0xf59e0b, create: 0x22c55e, delete: 0xef4444, change: 0x3b82f6, power: 0xa855f7 }

// Líneas que no se publican: firmas y enlaces internos de los commits
const TRAILER_RE = /^(co-authored-by|claude-session|signed-off-by|reviewed-by|change-id)\s*:/i

export function cleanBody(body: string): string {
  const lines = body.split('\n').filter((l) => !TRAILER_RE.test(l.trim()))
  // Git corta las líneas a ~72 columnas: se vuelven a unir los párrafos
  // y las viñetas ("- ...") para que Discord no las muestre partidas
  const out: string[] = []
  for (const raw of lines) {
    const l = raw.trimEnd()
    const t = l.trim()
    const prev = out.length ? out[out.length - 1] : ''
    const isBullet = /^([-*•]|\d+[.)])\s/.test(t)
    if (!t) out.push('')
    else if (prev && !isBullet && (/^\s+/.test(l) || !/^([-*•]|\d+[.)])\s/.test(prev.trim()))) out[out.length - 1] = `${prev} ${t}`
    else out.push(isBullet ? t.replace(/^[*•]\s/, '- ') : t)
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

function clip(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s
}

export class ChangelogService {
  private queue: ActivityEvent[] = []
  private timer: NodeJS.Timeout | null = null

  constructor(
    private db: Pool,
    private monitor: MonitorService,
    private logger: { info: (m: string) => void; error: (m: string) => void },
    private repoDir = path.resolve(process.cwd(), '..'),
  ) {}

  private webhook(): string {
    const s = this.monitor.getSettings()
    return s.changelogWebhook || s.discordWebhook
  }

  // Anuncio suelto (eventos de Minecraft, etc.) al webhook de Discord configurado
  async announce(embed: { title: string; description?: string; color?: number }): Promise<boolean> {
    const s = this.monitor.getSettings()
    const url = s.discordWebhook || s.changelogWebhook
    if (!url) return false
    await this.post(url, { username: 'Quesito Hosting', embeds: [{ color: 0xf59e0b, ...embed }] })
    return true
  }

  // Se puede reemplazar en pruebas
  post = async (url: string, payload: unknown): Promise<void> => {
    await axios.post(url, payload, { timeout: 10_000 })
  }

  // ── Git ───────────────────────────────────────────────

  private git(args: string[]): string {
    return execFileSync('git', ['-C', this.repoDir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  }

  private hasRepo(): boolean {
    return fs.existsSync(path.join(this.repoDir, '.git'))
  }

  private commits(range: string[], limit: number): Commit[] {
    const out = this.git(['log', `-n${limit}`, '--format=%H%x1f%s%x1f%b%x1f%cI%x1e', ...range])
    return out
      .split('\x1e')
      .map((c) => c.trim())
      .filter(Boolean)
      .map((c) => {
        const [hash, subject, body, date] = c.split('\x1f')
        return { hash, subject, body: cleanBody(body ?? ''), date }
      })
  }

  // ── Muro de novedades ─────────────────────────────────

  /** Últimos cambios del panel, para la página de novedades */
  recent(limit = 60): { hash: string; subject: string; body: string; date: string }[] {
    if (!this.hasRepo()) return []
    try {
      return this.commits(['HEAD'], Math.min(200, Math.max(1, limit)))
        .map((c) => ({ ...c, hash: c.hash.slice(0, 7) }))
    } catch { return [] }
  }

  /**
   * Al arrancar: si el panel se actualizó, deja un aviso en la campanita
   * (aparte del aviso a Discord, que puede estar apagado).
   */
  async notifyUpdate(push: (n: { kind: string; level: 'info'; title: string; body: string; link: string }) => unknown): Promise<number> {
    if (!this.hasRepo()) return 0
    let head: string
    try { head = this.git(['rev-parse', 'HEAD']) } catch { return 0 }
    const { rows } = await this.db.query('SELECT value FROM panel_state WHERE key = $1', [NOTIFY_KEY])
    const last: string | null = rows[0]?.value ?? null
    const save = () => this.db.query(
      `INSERT INTO panel_state (key, value) VALUES ($1, $2)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`, [NOTIFY_KEY, head])
    if (last === head) return 0
    if (!last) { await save(); return 0 }   // primera vez: no avisa todo el historial
    let commits: Commit[] = []
    try {
      this.git(['cat-file', '-e', `${last}^{commit}`])
      commits = this.commits([`${last}..HEAD`], 100)
    } catch { commits = this.commits(['HEAD'], 1) }
    await save()
    if (!commits.length) return 0
    const n = commits.length
    await push({
      kind: 'update', level: 'info',
      title: `Panel actualizado: ${n} novedad${n === 1 ? '' : 'es'}`,
      body: commits.slice(0, 5).map((c) => `• ${c.subject}`).join('\n') + (n > 5 ? `\n…y ${n - 5} más` : ''),
      link: '/novedades',
    })
    return n
  }

  private async lastAnnounced(): Promise<string | null> {
    const { rows } = await this.db.query('SELECT value FROM panel_state WHERE key = $1', [STATE_KEY])
    return rows[0]?.value ?? null
  }

  private async setLastAnnounced(hash: string) {
    await this.db.query(
      `INSERT INTO panel_state (key, value) VALUES ($1, $2)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [STATE_KEY, hash],
    )
  }

  // ── 1) Actualizaciones del panel ──────────────────────

  // Avisa los commits nuevos desde el último anuncio. `latestOnly` manda
  // solo el último (para el botón de prueba).
  async announceUpdate(opts: { latestOnly?: boolean } = {}): Promise<{ sent: number; reason?: string }> {
    const settings = this.monitor.getSettings()
    if (!opts.latestOnly && !settings.changelogEnabled) return { sent: 0, reason: 'disabled' }
    const url = this.webhook()
    if (!url) return { sent: 0, reason: 'no_webhook' }
    if (!this.hasRepo()) return { sent: 0, reason: 'no_git' }

    let head: string
    try {
      head = this.git(['rev-parse', 'HEAD'])
    } catch {
      return { sent: 0, reason: 'no_git' }
    }

    let commits: Commit[]
    let total: number
    const last = opts.latestOnly ? null : await this.lastAnnounced()
    if (opts.latestOnly || !last) {
      // Primera vez: solo el commit actual, para no mandar todo el historial
      commits = this.commits(['HEAD'], 1)
      total = commits.length
    } else if (last === head) {
      return { sent: 0, reason: 'up_to_date' }
    } else {
      let known = true
      try { this.git(['cat-file', '-e', `${last}^{commit}`]) } catch { known = false }
      const range = known ? [`${last}..HEAD`] : ['HEAD']
      commits = this.commits(range, 50)
      total = commits.length
      commits = commits.slice(0, MAX_EMBEDS)
    }
    commits.reverse() // del más antiguo al más nuevo
    if (commits.length === 0) {
      if (!opts.latestOnly) await this.setLastAnnounced(head)
      return { sent: 0, reason: 'no_commits' }
    }

    let branch = ''
    try { branch = this.git(['rev-parse', '--abbrev-ref', 'HEAD']) } catch { /* sin rama */ }

    // Reparte el espacio del mensaje entre los commits
    const budget = Math.max(200, Math.floor(MAX_TOTAL_CHARS / commits.length) - 120)
    const embeds = commits.map((c) => ({
      title: clip(`🧀 ${c.subject}`, 256),
      description: c.body ? clip(c.body, budget) : undefined,
      color: COLORS.update,
      footer: { text: `${c.hash.slice(0, 7)}${branch && branch !== 'HEAD' ? ` · ${branch}` : ''}` },
      timestamp: c.date,
    }))
    const extra = total > commits.length ? ` (se muestran los ${commits.length} más recientes de ${total})` : ''
    const content = opts.latestOnly
      ? '**Prueba de avisos de cambios** — así se verá cada actualización del panel:'
      : `**Panel actualizado** en ${os.hostname()} — ${total} cambio${total === 1 ? '' : 's'}${extra}`

    try {
      await this.post(url, { username: 'Quesito Hosting', content, embeds, allowed_mentions: { parse: [] } })
    } catch (err) {
      this.logger.error(`Changelog: Discord rechazó el aviso de actualización: ${(err as Error).message}`)
      return { sent: 0, reason: 'discord_error' }
    }
    if (!opts.latestOnly) await this.setLastAnnounced(head)
    this.logger.info(`Changelog: ${commits.length} cambio(s) avisados en Discord`)
    return { sent: commits.length }
  }

  // ── 2) Actividad en el panel ──────────────────────────

  activity(e: ActivityEvent) {
    if (!this.monitor.getSettings().activityEnabled || !this.webhook()) return
    this.queue.push(e)
    if (!this.timer) this.timer = setTimeout(() => void this.flush(), FLUSH_MS)
  }

  async flush(): Promise<void> {
    this.timer = null
    const url = this.webhook()
    while (this.queue.length) {
      const batch = this.queue.splice(0, MAX_EMBEDS)
      if (!url) continue
      const embeds = batch.map((e) => ({
        author: e.actor ? { name: e.actor } : undefined,
        title: clip(e.title, 256),
        description: e.detail ? clip(e.detail, 400) : undefined,
        color: COLORS[e.kind ?? 'change'],
        timestamp: new Date().toISOString(),
      }))
      try {
        await this.post(url, { username: 'Quesito Hosting', embeds, allowed_mentions: { parse: [] } })
      } catch (err) {
        this.logger.error(`Changelog: no se pudo avisar la actividad: ${(err as Error).message}`)
      }
    }
  }
}
