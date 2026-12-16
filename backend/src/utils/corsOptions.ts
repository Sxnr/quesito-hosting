// =========================================================
// CORS del panel
// @fastify/cors 10+ (Fastify 5) solo permite GET, HEAD y POST
// si no se dicen los métodos: sin esta lista el navegador
// bloquea borrar (DELETE) y guardar (PUT/PATCH).
// =========================================================

import type { FastifyCorsOptions } from '@fastify/cors'

export const CORS_METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']

export function corsOptions(env: NodeJS.ProcessEnv = process.env): FastifyCorsOptions {
  return {
    origin:
      env.NODE_ENV === 'production'
        ? [
            'https://dashboard.quesitohosting.shop',
            'https://quesitohosting.shop',
            ...(env.CORS_ORIGIN || '').split(',').map((o) => o.trim()).filter(Boolean),
          ]
        : true,
    methods: CORS_METHODS,
    credentials: true,
  }
}
