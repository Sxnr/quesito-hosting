// =========================================================
// Documentación de la API (OpenAPI + Swagger UI)
// Solo se activa con API_DOCS=1: en producción queda apagada
// para no publicar el mapa de rutas. Se abre en /api/docs
// =========================================================

import type { FastifyInstance } from 'fastify'
import swagger from '@fastify/swagger'
import swaggerUi from '@fastify/swagger-ui'

// Nombre de cada grupo según el segundo tramo de la ruta (/api/<grupo>/…)
const GROUPS: Record<string, string> = {
  auth: 'Sesión y 2FA', minecraft: 'Minecraft', terraria: 'Terraria', teamspeak: 'TeamSpeak',
  bots: 'Bots', web: 'Web hosting', databases: 'Bases de datos', adminer: 'Bases de datos',
  metrics: 'Sistema', processes: 'Sistema', power: 'Sistema', settings: 'Ajustes',
  users: 'Usuarios', audit: 'Auditoría', events: 'Alertas', monitor: 'Alertas',
  hooks: 'Webhooks', public: 'Público', logs: 'Logs', services: 'Sistema', health: 'Sistema',
  'ws-ticket': 'Sesión y 2FA',
}

export function apiDocsEnabled(): boolean {
  return process.env.API_DOCS === '1'
}

export function groupOf(url: string): string {
  const seg = url.split('/')[2] ?? ''
  return GROUPS[seg] ?? (seg ? seg[0].toUpperCase() + seg.slice(1) : 'Otros')
}

export async function registerApiDocs(fastify: FastifyInstance): Promise<void> {
  await fastify.register(swagger, {
    openapi: {
      info: {
        title: 'Quesito Hosting API',
        description: 'API del panel. Casi todo pide `Authorization: Bearer <token>` (el de iniciar sesión).',
        version: '1.0.0',
      },
      components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } } },
      security: [{ bearer: [] }],
    },
    // Agrupa por sección y deja fuera lo que no es /api ni los WebSocket
    transform: ({ schema, url, route }) => {
      const hide = !url.startsWith('/api/') || url.startsWith('/api/docs') || route.websocket === true
      return { schema: { ...(schema ?? {}), tags: [groupOf(url)], hide }, url }
    },
  })
  await fastify.register(swaggerUi, {
    routePrefix: '/api/docs',
    staticCSP: true,
    // Swagger UI pone algunos estilos en línea (solo en esta página de documentación)
    transformStaticCSP: (h) => h.replace("style-src 'self' https:", "style-src 'self' 'unsafe-inline' https:"),
    uiConfig: { docExpansion: 'none', deepLinking: true, persistAuthorization: false },
  })
}
