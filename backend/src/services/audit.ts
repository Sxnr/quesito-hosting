// =========================================================
// AUDITORÍA — Registro de quién hizo qué (tabla audit_log)
// ---------------------------------------------------------
// Cada petición que cambia algo (POST/PUT/PATCH/DELETE) queda
// guardada con usuario, IP, ruta, servidor afectado y resultado,
// también las que fallaron (403, 409…). Los intentos de inicio de
// sesión se guardan con el nombre que se escribió (nunca la clave).
// Se borran solos después de AUDIT_RETENTION_DAYS (180 por defecto).
// Usa los títulos de services/activity.ts cuando existen.
// =========================================================

import type { FastifyInstance, FastifyRequest } from 'fastify'
import { ACTIVITY } from './activity'

type Req = FastifyRequest & { activityName?: string | null; auditName?: string | null }

// Rutas que no vale la pena guardar (ruido o internas)
const SKIP = new Set([
  'POST /api/ws-ticket',
  'POST /api/auth/refresh',
  'POST /api/hooks/github/bots/:id',
  'POST /api/hooks/github/web/:id',
  'PUT /api/me/prefs/:key',
  'POST /api/notifications/read',
  'POST /api/chat',
  'POST /api/chat/read',
  'POST /api/minecraft/:id/stability/seen',
  'POST /api/minecraft/:id/lag/now',
  'POST /api/games/upcoming/:game/vote',
])

const KIND_BY_PREFIX: [string, string][] = [
  ['/api/minecraft', 'minecraft'], ['/api/terraria', 'terraria'], ['/api/teamspeak', 'teamspeak'],
  ['/api/bots', 'bot'], ['/api/databases', 'database'], ['/api/web', 'web'],
  ['/api/settings/users', 'user'], ['/api/power', 'power'], ['/api/services', 'service'],
  ['/api/monitor', 'monitor'], ['/api/auth', 'auth'], ['/api/settings', 'settings'],
]

const TABLE: Record<string, string> = {
  minecraft: 'minecraft_instances', terraria: 'terraria_instances', teamspeak: 'teamspeak_instances',
  database: 'database_instances', web: 'web_sites',
}

// Verbo final de la ruta → texto
const VERBS: Record<string, string> = {
  start: 'Encender', stop: 'Apagar', restart: 'Reiniciar', kill: 'Forzar apagado', command: 'Comando',
  backup: 'Backup', backups: 'Backup', restore: 'Restaurar', install: 'Instalar', reinstall: 'Reinstalar',
  upload: 'Subir archivo', file: 'Archivo', files: 'Archivos', config: 'Configuración', env: 'Variables',
  pull: 'git pull', redeploy: 'Redeploy', webhook: 'Auto-deploy', deploy: 'Publicar desde GitHub', php: 'Versión de PHP', ssl: 'HTTPS', adminer: 'Abrir Adminer',
  password: 'Contraseña', network: 'Dominio', subdomain: 'Dominio', router: 'Enrutador', plugins: 'Plugins',
  mods: 'Mods', bedrock: 'Bedrock', action: 'Jugador', list: 'Lista de jugadores', whitelist: 'Whitelist', say: 'Mensaje a todos', graves: 'Tumbas', permissions: 'Permisos', schedules: 'Tarea programada', world: 'Mundo', motd: 'MOTD', icon: 'Ícono del servidor', welcome: 'Bienvenida y reglas', pregen: 'Pre-generar mundo', map: 'Mapa del mundo', session: 'Abrir mapa', clone: 'Clonar servidor', version: 'Cambiar versión', expiry: 'Duración (temporal)', seasons: 'Temporada', control: 'Pre-generar (pausa/continuar)', events: 'Evento programado', link: 'Pack de mods: crear enlace', servers: 'Red de servidores', order: 'Red: orden de entrada', revoke: 'Pack de mods: revocar enlaces', stability: 'Estabilidad (ajustes)', crashes: 'Borrar historial de crasheos', 'safe-mode': 'Arranque seguro: mods/plugins desactivados', 'safe-start': 'Arranque seguro', profile: 'Buscar lag (Spark)', now: 'Ver TPS (Spark)',
  bulk: 'Acción en grupo', speedtest: 'Prueba de velocidad', smart: 'Revisar discos', updates: 'Actualizaciones del sistema', apply: 'Instalar', maintenance: 'Modo mantenimiento', undo: 'Deshacer un cambio', approve: 'Instalar mod pedido', reject: 'Rechazar mod pedido', 'mod-requests': 'Solicitud de mod', chat: 'Mensaje del chat', sessions: 'Cerrar sesión', 'logout-all': 'Cerrar todas las sesiones', others: 'Cerrar otras sesiones', limits: 'Límites de servidor', modes: 'Modos y horarios', weekly: 'Resumen semanal', cleanup: 'Liberar espacio en disco', purge: 'Borrar de la papelera',
  verify: 'Verificar backup', offsite: 'Copia fuera de casa', sync: 'Subir backups fuera de casa', test: 'Probar conexión',
  query: 'Consola SQL', schemas: 'Crear base de datos', history: 'Historial SQL', import: 'Importar .sql',
  settings: 'Ajustes', secrets: 'Secreto compartido', runtimes: 'Lenguaje de bots (versión)', guilds: 'Discord: salir de un servidor', commands: 'Discord: borrar comando',
  login: 'Inicio de sesión', '2fa': 'Verificación en dos pasos', logout: 'Cierre de sesión',
}
const METHOD: Record<string, string> = { POST: '', PUT: 'Cambiar', PATCH: 'Cambiar', DELETE: 'Borrar' }

export function describe(method: string, route: string): string {
  const parts = route.split('/').filter((p) => p && p !== 'api' && !p.startsWith(':'))
  const last = parts[parts.length - 1] ?? ''
  if (parts[parts.length - 2] === 'events' && (last === 'start' || last === 'end')) {
    return last === 'start' ? 'Evento · Empezar ya' : 'Evento · Terminar ya'
  }
  const verb = VERBS[last]
  if (verb) return method === 'DELETE' ? `Borrar · ${verb}` : verb
  const area = parts[0] ?? route
  if (method === 'POST' && parts.length === 1) return `Crear (${area})`
  return `${METHOD[method] || method} · ${parts.join(' › ') || route}`
}

export function targetOf(route: string, params: Record<string, string> | undefined): { kind: string | null; id: number | null } {
  const kind = KIND_BY_PREFIX.find(([p]) => route === p || route.startsWith(p + '/'))?.[1] ?? null
  const raw = params?.id
  const id = raw !== undefined && /^\d+$/.test(raw) ? Number(raw) : null
  return { kind, id }
}

// Quita el formato de Discord (**negrita**, `código`)
const plain = (s: string | undefined) => (s ?? '').replace(/\*\*|`/g, '')

const clientIp = (r: FastifyRequest) =>
  ((r.headers['cf-connecting-ip'] as string | undefined) || (r.headers['x-real-ip'] as string | undefined) || r.ip || '').slice(0, 64)

export function registerAuditHook(fastify: FastifyInstance, opts: { retentionDays?: number } = {}) {
  const key = (r: FastifyRequest) => `${r.method} ${r.routeOptions?.url ?? ''}`

  // Nombre del objeto antes de ejecutar (si se borra, igual queda el nombre)
  fastify.addHook('preHandler', async (request: Req) => {
    if (request.method === 'GET' || request.method === 'HEAD' || request.method === 'OPTIONS') return
    const route = request.routeOptions?.url ?? ''
    const { kind, id } = targetOf(route, request.params as Record<string, string>)
    if (!kind || id === null) return
    if (kind === 'bot') { request.auditName = fastify.bots.getMeta(id)?.name ?? null; return }
    const table = kind === 'user' ? 'users' : TABLE[kind]
    if (!table) return
    try {
      const col = kind === 'user' ? 'username' : 'name'
      const { rows } = await fastify.db.query(`SELECT ${col} AS name FROM ${table} WHERE id = $1`, [id])
      request.auditName = rows[0]?.name ?? null
    } catch { request.auditName = null }
  })

  fastify.addHook('onResponse', async (request: Req, reply) => {
    if (request.method === 'GET' || request.method === 'HEAD' || request.method === 'OPTIONS') return
    const route = request.routeOptions?.url
    if (!route || !route.startsWith('/api/')) return
    const k = key(request)
    if (SKIP.has(k)) return
    const body = (request.body && typeof request.body === 'object' && !Buffer.isBuffer(request.body)
      ? request.body : {}) as Record<string, unknown>
    const user = request.user as { id?: number; username?: string } | undefined
    // Sin sesión solo se guardan los intentos de entrar
    const isLogin = route === '/api/auth/login' || route === '/api/auth/2fa'
    if (!user?.id && !isLogin) return

    let title = describe(request.method, route)
    let detail: string | null = null
    const rule = ACTIVITY[k]
    if (rule && reply.statusCode < 400) {
      try {
        const ev = rule.build(request, body, request.activityName ?? request.auditName ?? null)
        if (ev) { title = ev.title; detail = plain(ev.detail) || null }
      } catch { /* se queda el título genérico */ }
    }
    if (isLogin) {
      const ok = reply.statusCode < 400
      title = route === '/api/auth/2fa'
        ? (ok ? 'Inició sesión (código 2FA correcto)' : 'Código 2FA incorrecto')
        : (ok ? 'Inicio de sesión: contraseña correcta' : 'Intento de inicio de sesión fallido')
    }
    const { kind, id } = targetOf(route, request.params as Record<string, string>)
    const username = user?.username ?? (typeof body.username === 'string' ? body.username.slice(0, 100) : null)
    try {
      await fastify.db.query(
        `INSERT INTO audit_log (user_id, username, ip, method, route, target_kind, target_id, target_name, title, detail, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [user?.id ?? null, username, clientIp(request), request.method, route.slice(0, 200), kind, id,
          request.auditName ?? request.activityName ?? null, title.slice(0, 300), detail?.slice(0, 1000) ?? null, reply.statusCode],
      )
    } catch (err) {
      fastify.log.error(`Auditoría: ${(err as Error).message}`)
    }
  })

  // Limpieza diaria
  const days = opts.retentionDays ?? Number(process.env.AUDIT_RETENTION_DAYS || 180)
  const prune = () => fastify.db.query(`DELETE FROM audit_log WHERE at < NOW() - ($1 || ' days')::interval`, [String(days)]).catch(() => {})
  const timer = setInterval(prune, 24 * 60 * 60_000)
  timer.unref()
  void prune()
  fastify.addHook('onClose', async () => clearInterval(timer))
}
