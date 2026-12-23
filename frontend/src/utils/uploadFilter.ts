// Qué archivos no vale la pena subir a un bot (se regeneran al instalar)
const JUNK_DIRS = new Set([
  'node_modules', '__pycache__', '.venv', 'venv', 'env', '.env.d', '.git', '.idea', '.vscode',
  '.mypy_cache', '.pytest_cache', '.ruff_cache', '.tox', '.gradle', '.next', '.cache',
])
const JUNK_FILES = /(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini)$|\.py[co]$/i

/** true si la ruta está dentro de una carpeta que se regenera (node_modules, .venv…) o es basura del sistema */
export function isJunk(rel: string): boolean {
  const parts = rel.split('/')
  if (parts.slice(0, -1).some((p) => JUNK_DIRS.has(p))) return true
  return JUNK_FILES.test(rel)
}

/** Carpetas venv con otro nombre (las que traen pyvenv.cfg) */
export function venvRoots(paths: string[]): string[] {
  return paths.filter((p) => p.endsWith('/pyvenv.cfg')).map((p) => p.slice(0, -'pyvenv.cfg'.length))
}

/** Si todo viene dentro de una misma carpeta ("MiBot/…"), devuelve ese nombre */
export function commonRoot(paths: string[]): string | null {
  if (!paths.length) return null
  const first = paths[0].split('/')[0]
  if (!first || paths.some((p) => !p.startsWith(first + '/'))) return null
  return first
}
