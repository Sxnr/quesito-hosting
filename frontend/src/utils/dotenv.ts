// =========================================================
// Lectura de archivos .env (CLAVE=valor)
// Acepta comentarios, líneas en blanco, "export CLAVE=…"
// y valores entre comillas simples o dobles.
// =========================================================

export interface EnvPair { key: string; value: string }

const KEY_RE = /^[A-Za-z_][A-Za-z0-9_.-]*$/

export function parseDotEnv(text: string): EnvPair[] {
  const out = new Map<string, string>()
  for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const eq = line.indexOf('=')
    if (eq === -1) continue
    const key = line.slice(0, eq).replace(/^export\s+/, '').trim()
    if (!KEY_RE.test(key)) continue
    let value = line.slice(eq + 1).trim()
    const q = value[0]
    if ((q === '"' || q === "'") && value.length > 1 && value.endsWith(q)) {
      value = value.slice(1, -1)
      if (q === '"') value = value.replace(/\\(n|"|\\)/g, (_, c: string) => (c === 'n' ? '\n' : c))
    } else {
      // Comentario al final de la línea: CLAVE=valor  # nota
      value = value.replace(/\s+#.*$/, '')
    }
    out.set(key, value)
  }
  return [...out].map(([key, value]) => ({ key, value }))
}

// Mezcla lo leído con filas ya escritas: rellena las claves que ya están
// (por ejemplo las que pide una plantilla) y agrega las nuevas al final.
export function mergeEnvRows(rows: EnvPair[], incoming: EnvPair[]): EnvPair[] {
  const result = rows.filter((r) => r.key.trim() || r.value.trim()).map((r) => ({ ...r }))
  for (const pair of incoming) {
    const hit = result.find((r) => r.key.trim() === pair.key)
    if (hit) hit.value = pair.value
    else result.push({ ...pair })
  }
  return result.length ? result : [{ key: '', value: '' }]
}

// Un .env grande no tiene sentido: evita leer archivos binarios por error
export const ENV_MAX_BYTES = 64 * 1024

export async function readEnvFile(file: File): Promise<string> {
  if (file.size > ENV_MAX_BYTES) throw new Error('El archivo es demasiado grande para ser un .env')
  const text = await file.text()
  if (text.includes('\u0000')) throw new Error('Eso no parece un archivo .env de texto')
  return text
}
