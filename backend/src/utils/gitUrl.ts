// URL de repositorio aceptada para clonar (bots y sitios web).
// Solo https:// o git@host:ruta, sin caracteres de shell; git se llama
// siempre sin shell y con "--" antes de la URL.
export function isValidRepoUrl(url: string): boolean {
  if (/[\s'"`$;&|<>\\]/.test(url) || url.startsWith('-')) return false
  return /^https:\/\/([\w.%-]+(:[\w.%-]+)?@)?[\w.-]+(:\d+)?\/[\w./~-]+$/.test(url)
    || /^git@[\w.-]+:[\w./~-]+$/.test(url)
}

// Una carpeta dentro del repo: relativa, sin "..", sin caracteres raros
export function isValidSubdir(dir: string): boolean {
  if (!dir || dir.length > 200 || dir.startsWith('-')) return false
  return dir.split('/').every((p) => p !== '' && p !== '.' && p !== '..' && /^[\w.@+-]+$/.test(p))
}

export interface RepoRef { repo: string; branch: string | null; subdir: string | null }

// Acepta también el enlace a una CARPETA de un repo, como sale en el navegador:
//   https://github.com/usuario/repo/tree/main/carpeta/bot
//   https://gitlab.com/usuario/repo/-/tree/main/carpeta
// → repo https://github.com/usuario/repo, rama "main", carpeta "carpeta/bot".
// (Si la rama tiene "/" en el nombre, se toma solo la primera parte.)
export function parseRepoUrl(input: string): RepoRef {
  const url = input.trim().replace(/\/+$/, '')
  const m = url.match(/^(https:\/\/(?:github\.com|gitlab\.com|codeberg\.org)\/[\w.-]+\/[\w.-]+?)(?:\.git)?\/(?:-\/)?(?:tree|blob|src\/branch)\/([\w.-]+)(?:\/(.+))?$/)
  if (!m) return { repo: url, branch: null, subdir: null }
  const subdir = m[3] ? decodeURIComponent(m[3]).replace(/\/+$/, '') : null
  return { repo: m[1], branch: m[2], subdir: subdir || null }
}
