// Igual que backend/src/utils/gitUrl.ts → parseRepoUrl: entiende el enlace a
// una carpeta de un repo (…/tree/main/mi-bot) para mostrar qué se va a clonar.
export function parseRepoUrl(input: string): { repo: string; branch: string | null; subdir: string | null } {
  const url = input.trim().replace(/\/+$/, '')
  const m = url.match(/^(https:\/\/(?:github\.com|gitlab\.com|codeberg\.org)\/[\w.-]+\/[\w.-]+?)(?:\.git)?\/(?:-\/)?(?:tree|blob|src\/branch)\/([\w.-]+)(?:\/(.+))?$/)
  if (!m) return { repo: url, branch: null, subdir: null }
  let subdir: string | null = null
  try { subdir = m[3] ? decodeURIComponent(m[3]).replace(/\/+$/, '') : null } catch { subdir = m[3] ?? null }
  return { repo: m[1], branch: m[2], subdir: subdir || null }
}
