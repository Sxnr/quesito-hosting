// =========================================================
// SUBDOMINIOS — Una sola regla para todos (juegos y sitios web)
// Un subdominio de MC_DOMAIN solo puede tenerlo un servidor o sitio.
// =========================================================

import type { Pool } from 'pg'
import { MC_CONFIG } from '../config/minecraft'

export type SubdomainOwner = 'minecraft' | 'terraria' | 'teamspeak' | 'web'

export const RESERVED_SUBDOMAINS = ['www', 'dashboard', 'panel', 'api', 'mail', 'menu', 'adminer']

export function isReservedSubdomain(sub: string): boolean {
  return RESERVED_SUBDOMAINS.includes(sub) || (!!MC_CONFIG.baseRecord && sub === MC_CONFIG.baseRecord)
}

// ¿Lo usa alguien más? (`except` = el propio dueño, para poder re-publicar)
export async function subdomainTaken(db: Pool, sub: string, except?: { kind: SubdomainOwner; id: number }): Promise<boolean> {
  const ex = (k: SubdomainOwner) => (except?.kind === k ? `AND id <> ${Number(except.id) | 0}` : '')
  const { rows } = await db.query(
    `SELECT 1 FROM minecraft_instances WHERE subdomain = $1 ${ex('minecraft')}
     UNION ALL SELECT 1 FROM terraria_instances WHERE subdomain = $1 ${ex('terraria')}
     UNION ALL SELECT 1 FROM teamspeak_instances WHERE subdomain = $1 ${ex('teamspeak')}
     UNION ALL SELECT 1 FROM web_sites WHERE subdomain = $1 ${ex('web')}
     LIMIT 1`,
    [sub],
  )
  return rows.length > 0
}
