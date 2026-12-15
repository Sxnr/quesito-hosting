// URL de repositorio aceptada para clonar (bots y sitios web).
// Solo https:// o git@host:ruta, sin caracteres de shell; git se llama
// siempre sin shell y con "--" antes de la URL.
export function isValidRepoUrl(url: string): boolean {
  if (/[\s'"`$;&|<>\\]/.test(url) || url.startsWith('-')) return false
  return /^https:\/\/([\w.%-]+(:[\w.%-]+)?@)?[\w.-]+(:\d+)?\/[\w./~-]+$/.test(url)
    || /^git@[\w.-]+:[\w./~-]+$/.test(url)
}
