// =========================================================
// Pestaña "Discord" de un bot: en qué servidores está, cuántos
// miembros tiene cada uno, quiénes son, qué comandos de barra
// tiene registrados y qué permisos especiales (intents) tiene
// activados. Usa el token del propio bot; nunca llega al navegador.
// =========================================================

import { useCallback, useEffect, useState } from 'react'
import { api, getApiError } from '../../services/api'
import { toast } from '../Toast'

interface Command { id: string; name: string; description: string; type: number; options: number; guildId: string | null }
interface GuildRow { id: string; name: string; icon: string | null; owner: boolean; members: number | null; online: number | null }
interface Overview {
  bot: { id: string; username: string; displayName: string; avatar: string | null; verified: boolean }
  app: { id: string; name: string; description: string; public: boolean; intents: { members: boolean; presence: boolean; messageContent: boolean } }
  invite: string
  guilds: GuildRow[]
  commands: Command[]
  totals: { guilds: number; members: number }
  tokenVar: string
}
interface GuildDetail {
  id: string; name: string; icon: string | null; description: string | null
  members: number | null; online: number | null; boostTier: number
  channels: { text: number; voice: number; total: number }
  roles: Array<{ id: string; name: string; color: string | null }>
  commands: Command[]
  memberList: Array<{ id: string; name: string; username: string; avatar: string | null; bot: boolean; owner: boolean; joinedAt: string; roles: string[] }>
  membersError: string | null
}

const INTENTS = [
  { key: 'members', label: 'Miembros', hint: 'Ver la lista de miembros y saber cuando alguien entra o sale.' },
  { key: 'presence', label: 'Presencia', hint: 'Ver quién está conectado y a qué juega.' },
  { key: 'messageContent', label: 'Contenido de mensajes', hint: 'Leer el texto de los mensajes (comandos con prefijo como !ayuda).' },
] as const

const CMD_TYPE: Record<number, string> = { 1: '/', 2: 'Usuario', 3: 'Mensaje' }

function Initials({ name, src, size = 36 }: { name: string; src: string | null; size?: number }) {
  if (src) return <img className="dc-avatar" src={src} alt="" width={size} height={size} loading="lazy" />
  const txt = name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase()
  return <span className="dc-avatar dc-avatar--txt" style={{ width: size, height: size }}>{txt}</span>
}

export default function DiscordPanel({ botId }: { botId: number }) {
  const [data, setData] = useState<Overview | null>(null)
  const [error, setError] = useState<{ code: string; message: string } | null>(null)
  const [loading, setLoading] = useState(true)
  const [guild, setGuild] = useState<GuildDetail | null>(null)
  const [guildLoading, setGuildLoading] = useState<string | null>(null)
  const [memberQ, setMemberQ] = useState('')

  const load = useCallback(async (fresh = false) => {
    setLoading(true)
    try {
      const { data } = await api.get<Overview>(`/api/bots/${botId}/discord${fresh ? '?fresh=1' : ''}`)
      setData(data)
      setError(null)
    } catch (e) {
      const r = (e as { response?: { data?: { error?: string; message?: string } } }).response?.data
      setError({ code: r?.error ?? 'error', message: r?.message ?? getApiError(e) })
    } finally { setLoading(false) }
  }, [botId])
  useEffect(() => { void load() }, [load])

  const openGuild = async (g: GuildRow) => {
    setGuildLoading(g.id)
    setMemberQ('')
    try {
      const { data } = await api.get<GuildDetail>(`/api/bots/${botId}/discord/guilds/${g.id}`)
      setGuild(data)
    } catch (e) { toast.error(getApiError(e)) } finally { setGuildLoading(null) }
  }

  const leave = async (g: { id: string; name: string }) => {
    if (!confirm(`¿Sacar al bot de "${g.name}"? Para volver a agregarlo hay que invitarlo de nuevo.`)) return
    try {
      await api.delete(`/api/bots/${botId}/discord/guilds/${g.id}`)
      toast.success(`El bot salió de ${g.name}`)
      setGuild(null)
      await load(true)
    } catch (e) { toast.error(getApiError(e)) }
  }

  const delCmd = async (c: Command) => {
    if (!confirm(`¿Borrar el comando /${c.name} de Discord? Si el bot lo vuelve a registrar al arrancar, aparecerá de nuevo.`)) return
    try {
      await api.delete(`/api/bots/${botId}/discord/commands/${c.id}${c.guildId ? `?guild=${c.guildId}` : ''}`)
      toast.success(`Comando /${c.name} borrado`)
      if (c.guildId && guild) setGuild({ ...guild, commands: guild.commands.filter((x) => x.id !== c.id) })
      else await load(true)
    } catch (e) { toast.error(getApiError(e)) }
  }

  if (loading && !data) return <div className="skeleton" style={{ height: 260, borderRadius: 12, marginTop: 16 }} />

  if (error) {
    return (
      <div className="card dc-empty">
        <h3 className="bot-form-title">{error.code === 'no_token' ? 'Falta el token del bot' : error.code === 'bad_token' ? 'El token no funciona' : 'No se pudo hablar con Discord'}</h3>
        <p className="bot-config-hint">{error.message}</p>
        {error.code === 'no_token' && (
          <ol className="dc-steps">
            <li>Entra a <b>discord.com/developers/applications</b> y abre tu aplicación.</li>
            <li>En <b>Bot</b>, pulsa <b>Reset Token</b> y copia el token.</li>
            <li>Pégalo en <b>Configuración → Variables de entorno</b> como <code>DISCORD_TOKEN=…</code>.</li>
          </ol>
        )}
        <button className="btn btn-ghost" onClick={() => load(true)}>Reintentar</button>
      </div>
    )
  }
  if (!data) return null

  const members = guild?.memberList.filter((m) => !memberQ || `${m.name} ${m.username}`.toLowerCase().includes(memberQ.toLowerCase())) ?? []

  return (
    <div className="dc-wrap">
      <div className="card dc-head">
        <Initials name={data.bot.displayName} src={data.bot.avatar} size={56} />
        <div className="dc-head-text">
          <h3>{data.bot.displayName} <span className="dc-tag">BOT</span></h3>
          <span className="br-muted">@{data.bot.username} · aplicación {data.app.name} · token en <code>{data.tokenVar}</code></span>
        </div>
        <div className="dc-head-actions">
          <a className="btn btn-primary" href={data.invite} target="_blank" rel="noreferrer">+ Invitar a un servidor</a>
          <button className="btn btn-ghost" onClick={() => load(true)} disabled={loading}>{loading ? <span className="spinner" /> : '↻'}</button>
        </div>
      </div>

      <div className="dc-stats">
        <div className="card"><b>{data.totals.guilds}</b><span>servidores</span></div>
        <div className="card"><b>{data.totals.members.toLocaleString('es-CL')}</b><span>miembros en total</span></div>
        <div className="card"><b>{data.commands.length}</b><span>comandos globales</span></div>
      </div>

      <div className="card dc-intents">
        <h3 className="bot-form-title">Permisos especiales (intents)</h3>
        <p className="bot-config-hint">Se activan en el portal de desarrolladores de Discord → Bot → Privileged Gateway Intents. Si tu bot necesita uno y está apagado, no recibirá esa información.</p>
        <div className="dc-intent-list">
          {INTENTS.map((i) => (
            <div key={i.key} className={`dc-intent ${data.app.intents[i.key] ? 'on' : ''}`}>
              <span className="dc-dot" aria-hidden="true" />
              <div><b>{i.label}</b> · {data.app.intents[i.key] ? 'activado' : 'apagado'}<small>{i.hint}</small></div>
            </div>
          ))}
        </div>
      </div>

      <div className="dc-cols">
        <div className="card">
          <h3 className="bot-form-title">Servidores</h3>
          {data.guilds.length === 0 ? (
            <p className="bot-config-hint">El bot todavía no está en ningún servidor. Usa <b>Invitar a un servidor</b>.</p>
          ) : (
            <ul className="dc-guilds">
              {data.guilds.map((g) => (
                <li key={g.id}>
                  <button className={`dc-guild ${guild?.id === g.id ? 'on' : ''}`} onClick={() => openGuild(g)} disabled={guildLoading === g.id}>
                    <Initials name={g.name} src={g.icon} />
                    <span className="dc-guild-text">
                      <b>{g.name}</b>
                      <small>{g.members != null ? `${g.members.toLocaleString('es-CL')} miembros` : '—'}{g.online != null ? ` · ${g.online} conectados` : ''}</small>
                    </span>
                    {guildLoading === g.id ? <span className="spinner" /> : <span aria-hidden="true">›</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="card">
          <h3 className="bot-form-title">Comandos de barra registrados</h3>
          {data.commands.length === 0 ? (
            <p className="bot-config-hint">No hay comandos globales. Si tu bot registra comandos solo en un servidor, ábrelo en la lista.</p>
          ) : (
            <ul className="dc-cmds">
              {data.commands.map((c) => (
                <li key={c.id}>
                  <code>{CMD_TYPE[c.type] === '/' ? `/${c.name}` : c.name}</code>
                  <span className="dc-cmd-desc">{c.description || (CMD_TYPE[c.type] ? `Menú de ${CMD_TYPE[c.type].toLowerCase()}` : '')}{c.options ? ` · ${c.options} opción${c.options === 1 ? '' : 'es'}` : ''}</span>
                  <button className="btn btn-ghost btn-sm" onClick={() => delCmd(c)} aria-label={`Borrar /${c.name}`}>Borrar</button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {guild && (
        <div className="card dc-guild-detail">
          <div className="dc-gd-head">
            <Initials name={guild.name} src={guild.icon} size={48} />
            <div>
              <h3>{guild.name}</h3>
              <span className="br-muted">
                {guild.members?.toLocaleString('es-CL') ?? '—'} miembros · {guild.online ?? '—'} conectados ·
                {' '}{guild.channels.text} canales de texto · {guild.channels.voice} de voz{guild.boostTier ? ` · nivel de mejoras ${guild.boostTier}` : ''}
              </span>
            </div>
            <div className="dc-head-actions">
              <button className="btn btn-ghost btn-sm" onClick={() => setGuild(null)}>Cerrar</button>
              <button className="btn btn-danger btn-sm" onClick={() => leave(guild)}>Sacar al bot</button>
            </div>
          </div>

          {guild.roles.length > 0 && (
            <div className="dc-roles">
              {guild.roles.slice(0, 30).map((r) => (
                <span key={r.id} className="dc-role" style={r.color ? { ['--role' as string]: r.color } : undefined}>{r.name}</span>
              ))}
            </div>
          )}

          <div className="dc-cols">
            <div>
              <h4 className="dc-sub">Miembros</h4>
              {guild.membersError ? <p className="mg-warn">{guild.membersError}</p> : (
                <>
                  <input className="input" placeholder="Buscar miembro…" value={memberQ} onChange={(e) => setMemberQ(e.target.value)} />
                  <ul className="dc-members">
                    {members.map((m) => (
                      <li key={m.id}>
                        <Initials name={m.name} src={m.avatar} size={30} />
                        <span className="dc-guild-text">
                          <b>{m.name}{m.owner && <span className="dc-tag dc-tag--owner">DUEÑO</span>}{m.bot && <span className="dc-tag">BOT</span>}</b>
                          <small>@{m.username} · entró el {new Date(m.joinedAt).toLocaleDateString('es-CL')}{m.roles.length ? ` · ${m.roles.slice(0, 3).join(', ')}` : ''}</small>
                        </span>
                      </li>
                    ))}
                    {!members.length && <li className="br-muted">Nadie coincide.</li>}
                  </ul>
                  {(guild.members ?? 0) > guild.memberList.length && (
                    <p className="br-muted">Se muestran los primeros {guild.memberList.length}.</p>
                  )}
                </>
              )}
            </div>
            <div>
              <h4 className="dc-sub">Comandos solo de este servidor</h4>
              {guild.commands.length === 0 ? <p className="bot-config-hint">Ninguno.</p> : (
                <ul className="dc-cmds">
                  {guild.commands.map((c) => (
                    <li key={c.id}>
                      <code>/{c.name}</code>
                      <span className="dc-cmd-desc">{c.description}</span>
                      <button className="btn btn-ghost btn-sm" onClick={() => delCmd(c)}>Borrar</button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
