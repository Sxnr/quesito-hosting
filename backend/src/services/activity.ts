// =========================================================
// ACTIVIDAD — Qué cambios del panel se avisan a Discord
// ---------------------------------------------------------
// Un hook global mira cada petición que escribe (POST/PUT/DELETE).
// Si la ruta está en ACTIVITY y respondió bien, arma un aviso con
// quién lo hizo y sobre qué servidor. Los nombres se buscan antes de
// ejecutar la ruta (así un servidor borrado igual sale con su nombre).
// Nunca se incluyen contraseñas, tokens ni variables de entorno.
// =========================================================

import type { FastifyInstance, FastifyRequest } from 'fastify'
import { MC_CONFIG } from '../config/minecraft'
import type { ActivityEvent } from './changelog'

type Req = FastifyRequest & { activityName?: string | null }
type Body = Record<string, unknown>

interface Rule {
  // Busca el nombre del objeto afectado (antes de ejecutar la ruta)
  name?: (f: FastifyInstance, r: Req) => Promise<string | null>
  build: (r: Req, body: Body, name: string | null) => Omit<ActivityEvent, 'actor'> | null
}

const param = (r: FastifyRequest, k: string) => parseInt((r.params as Record<string, string>)[k] ?? '')

const nameFrom = (table: string, k = 'id') => async (f: FastifyInstance, r: Req) => {
  const id = param(r, k)
  if (Number.isNaN(id)) return null
  const { rows } = await f.db.query(`SELECT name FROM ${table} WHERE id = $1`, [id])
  return rows[0]?.name ?? null
}
const mcName = nameFrom('minecraft_instances')
const trName = nameFrom('terraria_instances')
const tsName = nameFrom('teamspeak_instances')
const userName = async (f: FastifyInstance, r: Req) => {
  const { rows } = await f.db.query('SELECT username FROM users WHERE id = $1', [param(r, 'id')])
  return rows[0]?.username ?? null
}
const botName = async (f: FastifyInstance, r: Req) => f.bots.getMeta(param(r, 'id'))?.name ?? null
const mcByBackup = async (f: FastifyInstance, r: Req) => {
  const { rows } = await f.db.query(
    'SELECT m.name FROM minecraft_backups b JOIN minecraft_instances m ON m.id = b.instance_id WHERE b.id = $1',
    [param(r, 'backupId')],
  )
  return rows[0]?.name ?? null
}
const trByBackup = async (f: FastifyInstance, r: Req) => {
  const { rows } = await f.db.query(
    'SELECT t.name FROM terraria_backups b JOIN terraria_instances t ON t.id = b.instance_id WHERE b.id = $1',
    [param(r, 'backupId')],
  )
  return rows[0]?.name ?? null
}
const trBySchedule = async (f: FastifyInstance, r: Req) => {
  const { rows } = await f.db.query(
    'SELECT t.name FROM terraria_schedules s JOIN terraria_instances t ON t.id = s.instance_id WHERE s.id = $1',
    [param(r, 'scheduleId')],
  )
  return rows[0]?.name ?? null
}
const mcBySchedule = async (f: FastifyInstance, r: Req) => {
  const { rows } = await f.db.query(
    'SELECT m.name FROM minecraft_schedules s JOIN minecraft_instances m ON m.id = s.instance_id WHERE s.id = $1',
    [param(r, 'scheduleId')],
  )
  return rows[0]?.name ?? null
}

const str = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v)).slice(0, 100)
const ROLE = (r: unknown) => (r === 'admin' ? 'admin' : 'amigo')

export const ACTIVITY: Record<string, Rule> = {
  // Minecraft
  'POST /api/minecraft': { build: (_r, b) => ({ kind: 'create', title: 'Nuevo servidor de Minecraft', detail: `**${str(b.name)}** · ${str(b.software)} ${str(b.version)}` }) },
  'POST /api/minecraft/import/folder': { build: (_r, b) => ({ kind: 'create', title: 'Modpack importado', detail: `**${str(b.name)}**` }) },
  'POST /api/minecraft/import/zip': { build: () => ({ kind: 'create', title: 'Modpack importado desde un .zip' }) },
  'DELETE /api/minecraft/:id': { name: mcName, build: (_r, _b, n) => ({ kind: 'delete', title: 'Servidor de Minecraft eliminado', detail: `**${n ?? '?'}**` }) },
  'PUT /api/minecraft/:id/config': {
    name: mcName,
    build: (_r, b, n) => ({
      title: 'Configuración de Minecraft cambiada',
      detail: `**${n ?? '?'}**${b.ramMb ? ` · RAM ${Math.round(Number(b.ramMb) / 1024 * 10) / 10} GB` : ''}`,
    }),
  },
  'POST /api/minecraft/:id/network': { name: mcName, build: (_r, b, n) => ({ title: 'Dominio de Minecraft publicado', detail: `**${n ?? '?'}** → \`${str(b.subdomain)}.${MC_CONFIG.domain}\`` }) },
  'POST /api/minecraft/:id/world/import': { name: mcName, build: (_r, _b, n) => ({ title: 'Mundo de Minecraft subido', detail: `**${n ?? '?'}**` }) },
  'POST /api/minecraft/backups/:backupId/restore': { name: mcByBackup, build: (_r, _b, n) => ({ kind: 'change', title: 'Backup restaurado', detail: `**${n ?? '?'}**` }) },
  'POST /api/minecraft/:id/schedules': { name: mcName, build: (_r, b, n) => ({ kind: 'create', title: 'Tarea programada creada', detail: `**${n ?? '?'}** · ${str(b.action)} · \`${str(b.cron)}\`` }) },
  'DELETE /api/minecraft/schedules/:scheduleId': { name: mcBySchedule, build: (_r, _b, n) => ({ kind: 'delete', title: 'Tarea programada eliminada', detail: `**${n ?? '?'}**` }) },

  // Terraria
  'POST /api/terraria': { build: (_r, b) => ({ kind: 'create', title: 'Nuevo servidor de Terraria', detail: `**${str(b.name)}** · ${b.flavor === 'tshock' ? 'TShock' : 'Vanilla'} ${str(b.version)}` }) },
  'DELETE /api/terraria/:id': { name: trName, build: (_r, _b, n) => ({ kind: 'delete', title: 'Servidor de Terraria eliminado', detail: `**${n ?? '?'}**` }) },
  'PUT /api/terraria/:id': { name: trName, build: (_r, b, n) => ({ title: 'Ajustes de Terraria cambiados', detail: `**${n ?? '?'}**${b.password !== undefined ? ' · contraseña cambiada' : ''}` }) },
  'PUT /api/terraria/:id/subdomain': {
    name: trName,
    build: (_r, b, n) => ({ title: b.subdomain ? 'Dominio de Terraria publicado' : 'Dominio de Terraria quitado', detail: `**${n ?? '?'}**${b.subdomain ? ` → \`${str(b.subdomain)}.${MC_CONFIG.domain}\`` : ''}` }),
  },
  'POST /api/terraria/:id/world/import': { name: trName, build: (_r, _b, n) => ({ title: 'Mundo de Terraria subido', detail: `**${n ?? '?'}**` }) },
  'POST /api/terraria/backups/:backupId/restore': { name: trByBackup, build: (_r, _b, n) => ({ kind: 'change', title: 'Backup de Terraria restaurado', detail: `**${n ?? '?'}**` }) },
  'POST /api/terraria/:id/schedules': { name: trName, build: (_r, b, n) => ({ kind: 'create', title: 'Tarea de Terraria creada', detail: `**${n ?? '?'}** · ${str(b.action)} · \`${str(b.cron)}\`` }) },
  'DELETE /api/terraria/schedules/:scheduleId': { name: trBySchedule, build: (_r, _b, n) => ({ kind: 'delete', title: 'Tarea de Terraria eliminada', detail: `**${n ?? '?'}**` }) },
  'POST /api/terraria/:id/reinstall': { name: trName, build: (_r, _b, n) => ({ title: 'Servidor de Terraria reinstalado', detail: `**${n ?? '?'}**` }) },

  // Verificación en dos pasos
  'POST /api/settings/2fa/enable': { build: () => ({ title: 'Verificación en dos pasos activada', detail: 'Ahora pide un código del celular al entrar' }) },
  'POST /api/settings/2fa/disable': { build: () => ({ kind: 'delete', title: 'Verificación en dos pasos desactivada', detail: 'Se desactivó desde Ajustes' }) },

  // TeamSpeak
  'POST /api/teamspeak': { build: (_r, b) => ({ kind: 'create', title: 'Nuevo servidor de TeamSpeak', detail: `**${str(b.name)}**` }) },
  'DELETE /api/teamspeak/:id': { name: tsName, build: (_r, _b, n) => ({ kind: 'delete', title: 'Servidor de TeamSpeak eliminado', detail: `**${n ?? '?'}**` }) },
  'PUT /api/teamspeak/:id': { name: tsName, build: (_r, b, n) => ({ title: 'Ajustes de TeamSpeak cambiados', detail: `**${n ?? '?'}**${b.password !== undefined ? ' · contraseña cambiada' : ''}` }) },
  'PUT /api/teamspeak/:id/subdomain': {
    name: tsName,
    build: (_r, b, n) => ({ title: b.subdomain ? 'Dominio de TeamSpeak publicado' : 'Dominio de TeamSpeak quitado', detail: `**${n ?? '?'}**${b.subdomain ? ` → \`${str(b.subdomain)}.${MC_CONFIG.domain}\`` : ''}` }),
  },
  'POST /api/teamspeak/:id/ban': { name: tsName, build: (_r, b, n) => ({ title: 'Usuario baneado en TeamSpeak', detail: `**${n ?? '?'}** · ${Number(b.minutes) || 0} min` }) },
  'POST /api/teamspeak/:id/token': { name: tsName, build: (_r, _b, n) => ({ title: 'Nueva llave de admin de TeamSpeak', detail: `**${n ?? '?'}** (la llave no se muestra)` }) },
  'POST /api/teamspeak/:id/reinstall': { name: tsName, build: (_r, _b, n) => ({ title: 'Servidor de TeamSpeak reinstalado', detail: `**${n ?? '?'}**` }) },

  // Bots
  'POST /api/bots': { build: (_r, b) => ({ kind: 'create', title: 'Nuevo bot', detail: `**${str(b.name)}**` }) },
  'DELETE /api/bots/:id': { name: botName, build: (_r, _b, n) => ({ kind: 'delete', title: 'Bot eliminado', detail: `**${n ?? '?'}**` }) },
  'PUT /api/bots/:id/env': { name: botName, build: (_r, _b, n) => ({ title: 'Variables del bot actualizadas', detail: `**${n ?? '?'}** (los valores no se muestran)` }) },
  'POST /api/bots/:id/redeploy': { name: botName, build: (_r, _b, n) => ({ title: 'Bot actualizado (redeploy)', detail: `**${n ?? '?'}**` }) },

  // Usuarios y permisos
  'POST /api/settings/users': { build: (_r, b) => ({ kind: 'create', title: 'Usuario creado', detail: `**${str(b.username)}** (${ROLE(b.role)})` }) },
  'DELETE /api/settings/users/:id': { name: userName, build: (_r, _b, n) => ({ kind: 'delete', title: 'Usuario eliminado', detail: `**${n ?? '?'}**` }) },
  'PUT /api/settings/users/:id': {
    name: userName,
    build: (_r, b, n) => {
      const parts = [b.role !== undefined ? `ahora es ${ROLE(b.role)}` : '', b.password !== undefined ? 'contraseña restablecida' : ''].filter(Boolean)
      return parts.length ? { title: 'Usuario modificado', detail: `**${n ?? '?'}**: ${parts.join(' · ')}` } : null
    },
  },
  'PUT /api/settings/users/:id/permissions': {
    name: userName,
    build: (_r, b, n) => {
      const list = Array.isArray(b.permissions) ? b.permissions : []
      return { title: 'Permisos actualizados', detail: `**${n ?? '?'}** ahora tiene acceso a ${list.length} servidor${list.length === 1 ? '' : 'es'}` }
    },
  },

  // Servidor
  'POST /api/power/on': { build: () => ({ kind: 'power', title: 'Servidor encendido de forma remota' }) },
  'POST /api/power/off': { build: () => ({ kind: 'power', title: 'Servidor apagado desde el panel' }) },
  'POST /api/services/restart': { build: (_r, b) => ({ kind: 'power', title: 'Servicio reiniciado', detail: `\`${str(b.service)}\`` }) },
  'POST /api/databases': { build: (_r, b) => ({ kind: 'create', title: 'Base de datos creada', detail: `**${str(b.name)}** · ${str(b.engine ?? b.type)}` }) },
  'DELETE /api/databases/:id': { name: nameFrom('database_instances'), build: (_r, _b, n) => ({ kind: 'delete', title: 'Base de datos eliminada', detail: `**${n ?? '?'}**` }) },
  'POST /api/web': { build: (_r, b) => ({ kind: 'create', title: 'Sitio web creado', detail: `**${str(b.name || b.subdomain)}**` }) },
  'DELETE /api/web/:id': { name: nameFrom('web_sites'), build: (_r, _b, n) => ({ kind: 'delete', title: 'Sitio web eliminado', detail: `**${n ?? '?'}**` }) },
  'PUT /api/monitor/settings': { build: () => ({ title: 'Ajustes de monitoreo y avisos cambiados' }) },
}

const ruleKey = (r: FastifyRequest) => `${r.method} ${r.routeOptions?.url ?? ''}`

export function registerActivityHooks(fastify: FastifyInstance) {
  // Antes de la ruta: el nombre del objeto (después podría ya no existir)
  fastify.addHook('preHandler', async (request: Req) => {
    if (request.method === 'GET') return
    const rule = ACTIVITY[ruleKey(request)]
    if (!rule?.name) return
    try {
      request.activityName = await rule.name(fastify, request)
    } catch {
      request.activityName = null
    }
  })

  // Después de responder bien: el aviso
  fastify.addHook('onResponse', async (request: Req, reply) => {
    if (request.method === 'GET' || reply.statusCode >= 400) return
    const rule = ACTIVITY[ruleKey(request)]
    if (!rule) return
    try {
      const body = (request.body && typeof request.body === 'object' ? request.body : {}) as Body
      const ev = rule.build(request, body, request.activityName ?? null)
      if (!ev) return
      const actor = (request.user as { username?: string } | undefined)?.username
      fastify.changelog.activity({ ...ev, actor })
    } catch (err) {
      fastify.log.error(`Actividad: ${(err as Error).message}`)
    }
  })
}
