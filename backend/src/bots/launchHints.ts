// =========================================================
// Bots — ayudas al arrancar
//  · comandos con && | ; se corren con shell
//  · avisa si el archivo del comando no existe (y sugiere otro)
//  · traduce errores típicos (token malo, intents, módulos, sox/opus)
//    a un mensaje claro; los que no se arreglan solos frenan el
//    reinicio automático
// =========================================================

import fs from 'fs'
import path from 'path'

const SHELL_OPS = /&&|\|\||[|;<>`]|\$\(|\$\{?[A-Za-z_]/

/** Cómo lanzar el comando de inicio */
export function buildSpawn(runCommand: string): { cmd: string; args: string[] } {
  const c = runCommand.trim()
  if (SHELL_OPS.test(c)) return { cmd: '/bin/sh', args: ['-c', c] }
  const parts = c.split(/\s+/)
  return { cmd: parts[0], args: parts.slice(1) }
}

const ENTRY_EXT = /\.(py|js|mjs|cjs|ts|jar)$/i
const RUNNERS = new Set(['python', 'node', 'bun', 'deno', 'tsx', 'ts-node', 'java'])

/** Si el comando apunta a un archivo que no existe, devuelve un mensaje con sugerencias */
export function missingEntry(runCommand: string, dir: string): string | null {
  if (SHELL_OPS.test(runCommand)) return null
  const parts = runCommand.trim().split(/\s+/)
  const runner = path.basename(parts[0]).replace(/^(python)[\d.]*$/, '$1')
  if (!RUNNERS.has(runner)) return null
  const file = parts.slice(1).find((a) => !a.startsWith('-') && ENTRY_EXT.test(a))
  if (!file || fs.existsSync(path.resolve(dir, file))) return null
  const ext = path.extname(file).toLowerCase()
  let others: string[] = []
  try { others = fs.readdirSync(dir).filter((f) => path.extname(f).toLowerCase() === ext) } catch { /* sin carpeta */ }
  const tip = others.length === 1
    ? ` ¿Quisiste decir «${parts[0]} ${others[0]}»?`
    : others.length ? ` Archivos ${ext} en la carpeta: ${others.slice(0, 6).join(', ')}.` : ' Sube los archivos del bot en la pestaña Archivos.'
  return `No existe «${file}» en la carpeta del bot.${tip} Cámbialo en Ajustes → Comando de inicio.`
}

export interface Hint { key: string; text: string; fatal: boolean }

const RULES: { re: RegExp; hint: (m: RegExpMatchArray) => Omit<Hint, 'key'>; key: string }[] = [
  {
    key: 'discord-token',
    re: /Improper token has been passed|TokenInvalid|An invalid token was provided|Authentication failed.*token/i,
    hint: () => ({
      fatal: true,
      text: 'Discord rechazó el token. Revisa la variable con el token (por ejemplo DISCORD_TOKEN) en Variables de entorno: '
        + 'tiene que ser el token del bot (Developer Portal → Bot → Reset Token), pegado completo, sin comillas ni la palabra «Bot». '
        + 'Si lo regeneraste, el anterior ya no sirve.',
    }),
  },
  {
    key: 'discord-intents',
    re: /PrivilegedIntentsRequired|Used disallowed intents|privileged intents/i,
    hint: () => ({
      fatal: true,
      text: 'El bot pide permisos especiales (intents) que no están activados. En el Developer Portal → Bot, activa '
        + '«Message Content Intent» (y «Server Members» o «Presence» si los usa) y vuelve a iniciarlo.',
    }),
  },
  {
    key: 'py-module',
    re: /ModuleNotFoundError: No module named '([^']+)'/,
    hint: (m) => ({
      fatal: true,
      text: `Falta la librería de Python «${m[1].split('.')[0]}». Agrégala a requirements.txt y vuelve a iniciar (se instala sola).`,
    }),
  },
  {
    key: 'node-module',
    re: /Cannot find module '([^'./][^']*)'/,
    hint: (m) => ({
      fatal: true,
      text: `Falta el paquete «${m[1]}». Agrégalo a package.json (dependencies) y vuelve a iniciar.`,
    }),
  },
  {
    key: 'sox',
    re: /No such file or directory: '(sox)'|sox: not found|sox FAIL formats: no handler for file extension `mp3'/i,
    hint: () => ({ fatal: false, text: 'El bot usa «sox» para el audio. En el servidor: sudo apt install -y sox libsox-fmt-mp3' }),
  },
  {
    key: 'ffmpeg',
    re: /No such file or directory: '(ffmpeg)'|ffmpeg was not found|ffmpeg: not found/i,
    hint: () => ({ fatal: false, text: 'El bot usa «ffmpeg» para el audio. En el servidor: sudo apt install -y ffmpeg' }),
  },
  {
    key: 'opus',
    re: /OpusNotLoaded|opus.*(not loaded|could not be loaded)/i,
    hint: () => ({ fatal: false, text: 'Falta la librería de voz Opus. En el servidor: sudo apt install -y libopus0' }),
  },
]

/** Ayuda para una línea de salida del bot (o null) */
export function hintFor(output: string): Hint | null {
  for (const r of RULES) {
    const m = output.match(r.re)
    if (m) return { key: r.key, ...r.hint(m) }
  }
  return null
}

/** Avisos sobre variables de entorno con formato raro (antes de arrancar) */
export function envWarnings(env: Record<string, string | undefined>): string[] {
  const out: string[] = []
  for (const [k, v] of Object.entries(env)) {
    if (!/TOKEN$/i.test(k) || v === undefined) continue
    if (v === '') out.push(`La variable ${k} está vacía.`)
    else if (/^Bot\s/i.test(v)) out.push(`La variable ${k} empieza con «Bot »: pega solo el token, sin esa palabra.`)
    else if (/\s/.test(v)) out.push(`La variable ${k} tiene espacios dentro: revisa que el token esté pegado completo y en una sola línea.`)
    else if (/^["']|["']$/.test(v)) out.push(`La variable ${k} tiene comillas que sobran.`)
  }
  return out
}
