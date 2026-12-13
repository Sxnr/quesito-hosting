// =========================================================
// ACCIONES CON PERMISOS — Lo poco que necesita root.
// Si el panel corre como root lo hace directo; si corre con el
// usuario "quesito", pasa por /usr/local/sbin/quesito-helper vía
// sudo (solo ese programa, con órdenes fijas y datos validados).
// Ver deploy/sin-root/.
// =========================================================

import { execFileSync } from 'child_process'

export const HELPER = process.env.QUESITO_HELPER || '/usr/local/sbin/quesito-helper'

export const isRoot = (): boolean => typeof process.getuid === 'function' && process.getuid() === 0

// Ejecuta el helper con sudo sin pedir contraseña (-n). Lanza error con
// el mensaje del helper si falla.
export function helper(args: string[], timeout = 20_000): string {
  try {
    return execFileSync('sudo', ['-n', HELPER, ...args], { timeout, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  } catch (err) {
    const e = err as { stderr?: string; message: string }
    const msg = (e.stderr || '').trim() || e.message
    if (/a password is required|no tty present|not allowed|no está permitido/i.test(msg)) {
      throw new Error('El panel no tiene permiso para esta acción. Corre deploy/sin-root/migrar-a-usuario.sh de nuevo para instalar el helper.')
    }
    throw new Error(msg.split('\n').slice(-3).join(' '))
  }
}
