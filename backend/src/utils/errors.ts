// =========================================================
// Errores sin "any": lectura segura de lo que trae un catch
// =========================================================

/** Error de Node o de un proceso hijo: puede traer code, stdout/stderr o statusCode */
export interface PanelError extends Error {
  code?: string
  statusCode?: number
  stdout?: string
  stderr?: string
}

/** Lo que llega a un catch es unknown: se trata como PanelError */
export function asError(err: unknown): PanelError {
  if (err instanceof Error) return err as PanelError
  return new Error(typeof err === 'string' ? err : JSON.stringify(err)) as PanelError
}

/** Mensaje de un error cualquiera */
export function errMsg(err: unknown): string {
  return asError(err).message
}
