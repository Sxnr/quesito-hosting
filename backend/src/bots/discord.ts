// =========================================================
// Panel del bot de Discord — consulta la API de Discord con el
// token del propio bot (del .env o de un secreto compartido):
// en qué servidores está, cuántos miembros hay, quiénes son y
// qué comandos de barra tiene registrados. El token nunca sale
// del servidor.
// =========================================================

export const DISCORD_API = process.env.DISCORD_API_BASE || 'https://discord.com/api/v10'

// Un token de bot tiene 3 partes separadas por puntos (id en base64 . fecha . firma)
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{20,}$/
const PREFERRED = ['DISCORD_TOKEN', 'BOT_TOKEN', 'DISCORD_BOT_TOKEN', 'TOKEN']

/** Busca el token del bot entre sus variables. Devuelve también el nombre de la variable. */
export function findToken(env: Record<string, string | undefined>): { key: string; token: string } | null {
  const clean = (v: string | undefined) => (v ?? '').trim().replace(/^Bot\s+/i, '')
  for (const k of PREFERRED) {
    const v = clean(env[k])
    if (TOKEN_SHAPE.test(v)) return { key: k, token: v }
  }
  for (const [k, raw] of Object.entries(env)) {
    if (!/TOKEN/i.test(k)) continue
    const v = clean(raw)
    if (TOKEN_SHAPE.test(v)) return { key: k, token: v }
  }
  return null
}

export class DiscordError extends Error {
  constructor(public status: number, message: string) { super(message) }
}

// Flags de la aplicación: qué intents privilegiados están activados en el portal
const FLAGS = {
  presence: (1 << 12) | (1 << 13),
  members: (1 << 14) | (1 << 15),
  messageContent: (1 << 18) | (1 << 19),
}

export interface DiscordCommand {
  id: string; name: string; description: string; type: number
  options: number; guildId: string | null; nsfw: boolean
}

function mapCommand(c: { id: string; name: string; description?: string; type?: number; options?: unknown[]; guild_id?: string; nsfw?: boolean }): DiscordCommand {
  return {
    id: c.id, name: c.name, description: c.description ?? '', type: c.type ?? 1,
    options: Array.isArray(c.options) ? c.options.length : 0, guildId: c.guild_id ?? null, nsfw: !!c.nsfw,
  }
}

const avatarUrl = (userId: string, hash: string | null, size = 64) =>
  hash ? `https://cdn.discordapp.com/avatars/${userId}/${hash}.png?size=${size}` : null
const iconUrl = (guildId: string, hash: string | null) =>
  hash ? `https://cdn.discordapp.com/icons/${guildId}/${hash}.png?size=64` : null

export class DiscordClient {
  constructor(private token: string, private fetcher: typeof fetch = fetch, private base = DISCORD_API) {}

  async call<T>(method: string, route: string, retry = true): Promise<T> {
    const res = await this.fetcher(`${this.base}${route}`, {
      method,
      headers: {
        authorization: `Bot ${this.token}`,
        'user-agent': 'DiscordBot (https://github.com/sxnr/quesito-hosting, 1.0)',
        'content-type': 'application/json',
      },
      signal: AbortSignal.timeout(10_000),
    })
    // Límite de Discord: espera lo que pida (hasta 5 s) y reintenta una vez
    if (res.status === 429 && retry) {
      const body = await res.json().catch(() => ({})) as { retry_after?: number }
      await new Promise((r) => setTimeout(r, Math.min(5, body.retry_after ?? 1) * 1000))
      return this.call<T>(method, route, false)
    }
    if (res.status === 204) return undefined as T
    const body = await res.json().catch(() => null) as { message?: string; code?: number } | null
    if (!res.ok) {
      const msg = res.status === 401 ? 'Discord rechazó el token: revisa que sea el token del bot (Bot → Reset Token en el portal de desarrolladores)'
        : res.status === 403 ? 'El bot no tiene permiso para ver esto'
        : body?.message || `Discord respondió ${res.status}`
      throw new DiscordError(res.status, msg)
    }
    return body as T
  }

  async overview() {
    type Me = { id: string; username: string; discriminator?: string; global_name?: string | null; avatar: string | null; verified?: boolean }
    type App = { id: string; name: string; flags?: number; bot_public?: boolean; approximate_guild_count?: number; description?: string }
    type Guild = { id: string; name: string; icon: string | null; owner?: boolean; approximate_member_count?: number; approximate_presence_count?: number }
    const [me, app] = await Promise.all([
      this.call<Me>('GET', '/users/@me'),
      this.call<App>('GET', '/oauth2/applications/@me'),
    ])
    // Hasta 200 servidores por página; un bot chico cabe de sobra
    const guilds: Guild[] = []
    let after = '0'
    for (let i = 0; i < 5; i++) {
      const page = await this.call<Guild[]>('GET', `/users/@me/guilds?with_counts=true&limit=200&after=${after}`)
      guilds.push(...page)
      if (page.length < 200) break
      after = page[page.length - 1].id
    }
    const commands = await this.call<Parameters<typeof mapCommand>[0][]>('GET', `/applications/${app.id}/commands`)
    const flags = app.flags ?? 0
    return {
      bot: {
        id: me.id, username: me.username, displayName: me.global_name || me.username,
        avatar: avatarUrl(me.id, me.avatar, 128), verified: !!me.verified,
      },
      app: {
        id: app.id, name: app.name, description: app.description ?? '', public: !!app.bot_public,
        intents: {
          members: !!(flags & FLAGS.members),
          presence: !!(flags & FLAGS.presence),
          messageContent: !!(flags & FLAGS.messageContent),
        },
      },
      invite: `https://discord.com/oauth2/authorize?client_id=${app.id}&scope=bot%20applications.commands&permissions=0`,
      guilds: guilds.map((g) => ({
        id: g.id, name: g.name, icon: iconUrl(g.id, g.icon), owner: !!g.owner,
        members: g.approximate_member_count ?? null, online: g.approximate_presence_count ?? null,
      })),
      commands: commands.map(mapCommand),
      totals: {
        guilds: guilds.length,
        members: guilds.reduce((n, g) => n + (g.approximate_member_count ?? 0), 0),
      },
    }
  }

  async guild(appId: string, guildId: string) {
    if (!/^\d{1,25}$/.test(guildId) || !/^\d{1,25}$/.test(appId)) throw new DiscordError(400, 'Servidor no válido')
    type G = { id: string; name: string; icon: string | null; owner_id: string; approximate_member_count?: number; approximate_presence_count?: number; roles?: Array<{ id: string; name: string; color: number; position: number }>; premium_tier?: number; description?: string | null }
    type M = { user: { id: string; username: string; global_name?: string | null; avatar: string | null; bot?: boolean }; nick?: string | null; roles: string[]; joined_at: string }
    type C = { id: string; type: number }
    const g = await this.call<G>('GET', `/guilds/${guildId}?with_counts=true`)
    const [channels, cmds] = await Promise.all([
      this.call<C[]>('GET', `/guilds/${guildId}/channels`).catch(() => [] as C[]),
      this.call<Parameters<typeof mapCommand>[0][]>('GET', `/applications/${appId}/guilds/${guildId}/commands`).catch(() => []),
    ])
    let members: M[] = []
    let membersError: string | null = null
    try {
      members = await this.call<M[]>('GET', `/guilds/${guildId}/members?limit=100`)
    } catch (err) {
      membersError = err instanceof DiscordError && err.status === 403
        ? 'Para ver la lista de miembros activa "Server Members Intent" en el portal de desarrolladores de Discord (Bot → Privileged Gateway Intents).'
        : (err as Error).message
    }
    const roleName = new Map((g.roles ?? []).map((r) => [r.id, r]))
    return {
      id: g.id, name: g.name, icon: iconUrl(g.id, g.icon), description: g.description ?? null,
      members: g.approximate_member_count ?? null, online: g.approximate_presence_count ?? null,
      boostTier: g.premium_tier ?? 0,
      channels: {
        text: channels.filter((c) => c.type === 0 || c.type === 5).length,
        voice: channels.filter((c) => c.type === 2 || c.type === 13).length,
        total: channels.length,
      },
      roles: (g.roles ?? []).filter((r) => r.name !== '@everyone').sort((a, b) => b.position - a.position)
        .map((r) => ({ id: r.id, name: r.name, color: r.color ? `#${r.color.toString(16).padStart(6, '0')}` : null })),
      commands: cmds.map(mapCommand),
      memberList: members.map((m) => ({
        id: m.user.id,
        name: m.nick || m.user.global_name || m.user.username,
        username: m.user.username,
        avatar: avatarUrl(m.user.id, m.user.avatar),
        bot: !!m.user.bot,
        owner: m.user.id === g.owner_id,
        joinedAt: m.joined_at,
        roles: m.roles.map((id) => roleName.get(id)?.name).filter(Boolean) as string[],
      })),
      membersError,
    }
  }

  async leaveGuild(guildId: string): Promise<void> {
    if (!/^\d{1,25}$/.test(guildId)) throw new DiscordError(400, 'Servidor no válido')
    return this.call<void>('DELETE', `/users/@me/guilds/${guildId}`)
  }

  async deleteCommand(appId: string, commandId: string, guildId?: string | null): Promise<void> {
    if (!/^\d{1,25}$/.test(commandId) || !/^\d{1,25}$/.test(appId) || (guildId && !/^\d{1,25}$/.test(guildId))) {
      throw new DiscordError(400, 'Comando no válido')
    }
    const route = guildId
      ? `/applications/${appId}/guilds/${guildId}/commands/${commandId}`
      : `/applications/${appId}/commands/${commandId}`
    return this.call<void>('DELETE', route)
  }
}
