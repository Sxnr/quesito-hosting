// Niveles de acceso a un servidor (igual que en el backend)
//   view < operate < manage < files < admin
import { getStoredUser } from '../services/auth'

export type Level = 'view' | 'operate' | 'manage' | 'files'
export type Access = Level | 'admin'

const RANK: Record<Access, number> = { view: 1, operate: 2, manage: 3, files: 4, admin: 99 }

// Sin `access` (respuesta antigua) se asume admin solo si el usuario lo es
export function can(access: Access | undefined | null, need: Level): boolean {
  const a = access ?? (isAdmin() ? 'admin' : null)
  return !!a && RANK[a] >= RANK[need]
}

export function isAdmin(): boolean {
  return getStoredUser()?.role === 'admin'
}

export const LEVEL_LABEL: Record<Level, string> = {
  view: 'Ver',
  operate: 'Operar',
  manage: 'Gestionar',
  files: 'Archivos',
}

export const LEVEL_HELP: Record<Level, string> = {
  view: 'Ve el servidor y su consola.',
  operate: 'Además enciende, apaga, reinicia y manda comandos.',
  manage: 'Además cambia la configuración, hace backups, tareas y mundos.',
  files: 'Además usa el administrador de archivos y sube plugins/mods. Puede ejecutar código en el servidor: solo para gente de confianza.',
}
