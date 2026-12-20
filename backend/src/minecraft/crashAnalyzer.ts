// =========================================================
// DETECTOR DE CRASHEOS
// ---------------------------------------------------------
// Cuando un servidor se cae (o no llega a encender) se leen las últimas
// líneas de la consola y el crash report más nuevo, y se explica en
// simple qué pasó, qué mod o plugin lo causó (si se puede saber) y qué
// hacer. Es una lista de reglas: la primera que calza gana.
// =========================================================

import fs from 'fs'
import path from 'path'

export type CrashKind =
  | 'memory' | 'memory-host' | 'java' | 'port' | 'mod-deps' | 'mod-incompatible' | 'client-mod'
  | 'mixin' | 'duplicate' | 'ticking' | 'freeze' | 'world' | 'jar' | 'config' | 'unknown'

export interface CrashAnalysis {
  kind: CrashKind
  title: string
  explanation: string
  advice: string[]
  culprit: string | null       // mod/plugin sospechoso (nombre legible)
  culpritFile: string | null   // su .jar, si se encontró en mods/ o plugins/
  excerpt: string[]            // líneas relevantes del log
  crashReport: string | null   // archivo en crash-reports/
}

export interface CrashInput {
  lines: string[]              // consola (más nueva al final)
  crashReport?: string | null  // contenido del crash report
  crashReportName?: string | null
  jars?: string[]              // .jar de mods/ y plugins/
  ramMb?: number
  signal?: string | null       // SIGKILL → lo cerró el sistema
}

// Paquetes que no son de mods/plugins (para adivinar el culpable por el stack)
const NOT_ADDON = /^(java|javax|jdk|sun|com\.sun|net\.minecraft|com\.mojang|org\.spongepowered|net\.fabricmc|cpw|net\.minecraftforge|net\.neoforged|io\.netty|org\.bukkit|org\.spigotmc|io\.papermc|com\.destroystokyo|ca\.spottedleaf|org\.apache|org\.slf4j|com\.google|it\.unimi|org\.objectweb|org\.lwjgl|oshi|joptsimple|org\.jline|net\.kyori|com\.velocitypowered|me\.lucko\.spark|org\.purpurmc|org\.yaml|com\.electronwill|kotlin|scala|org\.jetbrains|org\.openjdk|dev\.architectury\.transformer|com\.llamalad7|org\.quiltmc|cpw\.mods)\./

const jarKey = (f: string) => f.toLowerCase().replace(/\.jar(\.disabled)?$/, '').replace(/[^a-z0-9]/g, '')

// Busca el .jar que corresponde a un nombre o id de mod
export function findJar(name: string, jars: string[]): string | null {
  const k = name.toLowerCase().replace(/[^a-z0-9]/g, '')
  if (k.length < 3) return null
  return jars.find((j) => jarKey(j).startsWith(k))
    ?? jars.find((j) => jarKey(j).includes(k))
    ?? null
}

// Primer paquete "de terceros" en un stack trace → posible culpable
function stackSuspect(text: string, jars: string[]): { name: string; file: string | null } | null {
  for (const m of text.matchAll(/^\s*at\s+(?:[\w.$-]+\/\/?)?([a-zA-Z_][\w$]*(?:\.[a-zA-Z_][\w$]*)+)\.[\w$<>]+\(/gm)) {
    const cls = m[1]
    if (NOT_ADDON.test(cls + '.')) continue
    const parts = cls.split('.').slice(0, -1).filter((p) => !/^(com|net|org|me|io|dev|de|fr|it|uk|xyz|gg|common|core|api|mixin|mixins|impl|util|utils|server|client|world|main|plugin|mod|forge|fabric)$/i.test(p))
    for (const p of parts) {
      const file = findJar(p, jars)
      if (file) return { name: prettyName(file), file }
    }
    if (parts[0]) return { name: parts[0], file: null }
  }
  return null
}

export const prettyName = (file: string) =>
  file.replace(/\.jar(\.disabled)?$/i, '')
    .replace(/[-_+](mc|fabric|forge|neoforge|quilt|paper|bukkit|spigot)?[-_]?\d.*$/i, '')
    .replace(/[-_]/g, ' ')
    .trim() || file

function pick(lines: string[], re: RegExp, around = 2, max = 12): string[] {
  const i = lines.findIndex((l) => re.test(l))
  if (i < 0) return []
  return lines.slice(Math.max(0, i - around), i + max).map((l) => l.slice(0, 300))
}

function errorLines(lines: string[], max = 12): string[] {
  const interesting = lines.filter((l) => /ERROR|FATAL|Exception|Caused by|Error:|SEVERE/i.test(l) && !/^\s*at\s/.test(l))
  return interesting.slice(-max).map((l) => l.slice(0, 300))
}

export function analyzeCrash(input: CrashInput): CrashAnalysis {
  const jars = input.jars ?? []
  const lines = input.lines.map((l) => l.replace(/\u00a7./g, '').replace(/\x1b\[[0-9;]*m/g, ''))
  const report = input.crashReport ?? ''
  const all = lines.join('\n') + '\n' + report
  const base = { culprit: null as string | null, culpritFile: null as string | null, crashReport: input.crashReportName ?? null }
  const withCulprit = (name: string | null): Pick<CrashAnalysis, 'culprit' | 'culpritFile'> => {
    if (!name) return { culprit: null, culpritFile: null }
    const file = findJar(name, jars)
    return { culprit: file ? prettyName(file) : name, culpritFile: file }
  }
  const ram = input.ramMb ? `${input.ramMb} MB` : 'la actual'

  // ── Memoria ───────────────────────────────────────────
  if (/Could not reserve enough space for|Cannot allocate memory|There is insufficient memory for the Java Runtime/i.test(all)) {
    return { ...base, kind: 'memory-host', title: 'La máquina no tiene tanta RAM libre',
      explanation: `Java pidió ${ram} de RAM y el sistema no pudo dársela: hay otros programas o servidores usando la memoria.`,
      advice: ['Baja la RAM de este servidor en Configuración.', 'Apaga otros servidores que no estés usando.'],
      excerpt: pick(lines, /reserve enough space|Cannot allocate memory|insufficient memory/i, 0, 4) }
  }
  if (/java\.lang\.OutOfMemoryError/i.test(all)) {
    return { ...base, kind: 'memory', title: 'Se quedó sin memoria RAM',
      explanation: `El servidor usó toda la RAM que tiene asignada (${ram}) y Java no pudo seguir.`,
      advice: ['Súbele la RAM en Configuración (si la máquina tiene de sobra).', 'Baja la distancia de visión (view-distance) o la de simulación.',
        'Con muchos mods, prueba quitar los más pesados o pre-generar el mundo.'],
      excerpt: pick(lines, /OutOfMemoryError/i, 2, 6) }
  }
  if (input.signal === 'SIGKILL' && !/Stopping server|Stopping the server/i.test(all)) {
    return { ...base, kind: 'memory-host', title: 'El sistema cerró el servidor de golpe',
      explanation: 'Linux lo terminó a la fuerza, casi siempre porque la máquina se quedó sin RAM (entre todos los programas).',
      advice: ['Baja la RAM de los servidores o enciende menos a la vez.', 'Revisa en Monitoreo cuánta memoria queda libre.'],
      excerpt: lines.slice(-5) }
  }

  // ── Java ──────────────────────────────────────────────
  const cv = all.match(/class file version (\d+)(?:\.\d+)?\),? this version of the Java Runtime only recognizes class file versions up to (\d+)/i)
    ?? all.match(/UnsupportedClassVersionError.*?class file version (\d+)/i)
  if (cv) {
    const need = Number(cv[1]) - 44
    const have = cv[2] ? Number(cv[2]) - 44 : null
    const cls = all.match(/UnsupportedClassVersionError:\s*([\w/.$]+)/)?.[1]?.replace(/\//g, '.') ?? ''
    const sus = cls ? stackSuspect(`at ${cls}.x(`, jars) : null
    return { ...base, kind: 'java', title: `Necesita Java ${need}`,
      explanation: `Algo de este servidor${sus?.file ? ` (${sus.name})` : ''} está hecho para Java ${need}${have ? ` y se está usando Java ${have}` : ''}.`,
      advice: [`Instala Java ${need} en la máquina (Temurin ${need} u openjdk-${need}-jre-headless).`,
        'Si ya está instalado, elígelo en Configuración → Java.', ...(sus?.file ? [`O quita/cambia la versión de ${sus.name}.`] : [])],
      culprit: sus?.file ? sus.name : null, culpritFile: sus?.file ?? null,
      excerpt: pick(lines, /UnsupportedClassVersionError|class file version/i, 0, 3) }
  }
  const javaReq = all.match(/(?:requires|needs) Java (\d+)|Java (\d+) or (?:above|newer|later) is required/i)
  if (javaReq && /Incompatible|requires Java|is required|unsupported/i.test(all)) {
    const need = javaReq[1] ?? javaReq[2]
    return { ...base, kind: 'java', title: `Necesita Java ${need}`,
      explanation: `Esta versión necesita Java ${need} o más nuevo.`,
      advice: [`Instala Java ${need} y elígelo en Configuración → Java.`], excerpt: pick(lines, /Java \d+/i, 1, 4) }
  }

  // ── Puerto ocupado ────────────────────────────────────
  if (/FAILED TO BIND TO PORT|Address already in use|BindException/i.test(all)) {
    return { ...base, kind: 'port', title: 'El puerto ya está en uso',
      explanation: 'Otro programa (u otro servidor que quedó encendido) ya está usando el puerto de este servidor.',
      advice: ['Cambia el puerto en Configuración.', 'O apaga lo que lo está usando.'], excerpt: pick(lines, /BIND|Address already in use/i, 0, 4) }
  }

  // ── JAR dañado ────────────────────────────────────────
  if (/Invalid or corrupt jarfile|zip END header not found|Error: Unable to access jarfile|ZipException: (?:zip file is empty|invalid)/i.test(all)) {
    const bad = all.match(/(?:jarfile|Failed to read|reading)\s+(\S+\.jar)/i)?.[1]
    return { ...base, ...withCulprit(bad ? path.basename(bad) : null), kind: 'jar', title: 'Hay un archivo .jar dañado',
      explanation: 'Uno de los archivos del servidor está incompleto o dañado (una descarga que se cortó).',
      advice: [bad ? `Borra ${path.basename(bad)} y vuelve a instalarlo.` : 'Vuelve a descargar el archivo dañado.',
        'Si es el del servidor, en Administrar → Cambiar versión elige la misma versión para volver a bajarlo.'],
      excerpt: pick(lines, /corrupt jarfile|END header|access jarfile|ZipException/i, 0, 4) }
  }

  // ── Mods: dependencias e incompatibilidades ───────────
  // Fabric/Quilt: "- Mod 'Create' (create) 0.5 requires version 0.92 or later of mod 'Fabric API' (fabric-api), which is missing!"
  const fabricReq = [...all.matchAll(/Mod '([^']+)' \(([\w-]+)\)[^\n]*?(requires|is incompatible with|conflicts with|breaks)(?:[^\n]*?(?:of|with) (?:mod )?(?:'([^']+)'(?: \(([\w-]+)\))?|([\w-]+)))?[^\n]*/g)]
    .map((m) => ({ line: m[0].trim(), name: m[1], id: m[2], verb: m[3], depName: m[4] ?? m[6] ?? '', depId: (m[5] ?? m[6] ?? '').toLowerCase() }))
  // Una línea por mod (el log suele repetirlas)
  const seenReq = new Set<string>()
  const reqs = fabricReq.filter((r) => !seenReq.has(r.line) && seenReq.add(r.line))
  if (reqs.length || /Incompatible mods found|incompatible mod set|Mod resolution failed/i.test(all)) {
    const isLoader = (r: typeof reqs[number]) => /^(fabricloader|quilt_loader|quilt-loader)$/.test(r.depId) || /fabric loader|quilt loader/i.test(r.depName)
    const isMc = (r: typeof reqs[number]) => r.depId === 'minecraft' || /^minecraft$/i.test(r.depName)
    const isJava = (r: typeof reqs[number]) => r.depId === 'java'
    const missing = reqs.filter((r) => /requires/.test(r.verb) && /is missing|which is missing/i.test(r.line) && !isLoader(r) && !isMc(r) && !isJava(r))
    const incompatible = reqs.filter((r) => /incompatible|conflicts|breaks/.test(r.verb))
    const wrongMc = reqs.filter((r) => isMc(r) && /requires/.test(r.verb))
    const oldLoader = reqs.filter((r) => isLoader(r) && /requires/.test(r.verb))
    const fileOf = (r: typeof reqs[number]) => findJar(r.id, jars) ?? findJar(r.name, jars)
    const excerpt = reqs.slice(0, 8).map((r) => r.line.slice(0, 300))

    if (missing.length) {
      const r = missing[0]
      const names = [...new Set(missing.filter((m) => m.id === r.id).map((m) => m.depName).filter(Boolean))]
      return { ...base, culprit: r.name, culpritFile: fileOf(r), kind: 'mod-deps', title: 'A un mod le falta otro mod que necesita',
        explanation: `${r.name} necesita ${names.join(', ') || 'otro mod'} y no está instalado (o la versión no sirve).`
          + (missing.length > 1 ? ` Hay ${missing.length} dependencias faltantes en total.` : ''),
        advice: [names.length ? `Instala ${names.join(', ')} desde la pestaña Mods.` : 'Instala la dependencia que falta desde la pestaña Mods.', `O quita ${r.name}.`],
        excerpt }
    }
    if (wrongMc.length) {
      const r = wrongMc[0]
      return { ...base, culprit: r.name, culpritFile: fileOf(r), kind: 'mod-incompatible', title: 'Un mod es de otra versión de Minecraft',
        explanation: `${r.name} está hecho para otra versión de Minecraft${wrongMc.length > 1 ? ` (y ${wrongMc.length - 1} más)` : ''}.`,
        advice: [`Cambia ${r.name} por la versión para este Minecraft (pestaña Mods → actualizar) o quítalo.`], excerpt }
    }
    if (oldLoader.length) {
      const need = oldLoader.map((r) => r.line.match(/version ([\d.]+)/)?.[1]).filter(Boolean).sort((a, b) => b!.localeCompare(a!, undefined, { numeric: true }))[0]
      const have = oldLoader[0].line.match(/present: ([\d.]+)/)?.[1]
      return { ...base, culprit: null, culpritFile: null, kind: 'mod-deps', title: 'Los mods piden un Fabric Loader más nuevo',
        explanation: `${oldLoader.length} mod${oldLoader.length > 1 ? 's piden' : ' pide'} Fabric Loader ${need ?? 'más nuevo'}${have ? ` y el servidor tiene ${have}` : ''}.`,
        advice: ['Actualiza el Fabric Loader del servidor (en Administrar → Cambiar versión, la misma versión de Minecraft).',
          'O instala versiones más viejas de esos mods.'], excerpt }
    }
    const r = incompatible[0] ?? reqs[0]
    return { ...base, culprit: r?.name ?? null, culpritFile: r ? fileOf(r) : null, kind: 'mod-incompatible',
      title: 'Hay mods que no son compatibles entre sí',
      explanation: `${r?.name ?? 'Un mod'} no funciona junto con ${r?.depName || 'otro mod instalado'} (o con esta versión).`,
      advice: ['Quita uno de los dos mods o busca versiones que funcionen juntas.'], excerpt }
  }
  // Forge/NeoForge: "Mod ID: 'kotlinforforge', Requested by: 'theoneprobe', Expected range: '[4.3,)', Actual version: '[MISSING]'"
  const forgeReq = [...all.matchAll(/Mod ID: '([\w-]+)', Requested by: '([\w-]+)', Expected range: '([^']*)', Actual version: '([^']*)'/g)]
  if (forgeReq.length || /Missing or unsupported mandatory dependencies/i.test(all)) {
    const f = forgeReq[0]
    const deps = [...new Set(forgeReq.map((m) => m[1]))]
    return { ...base, ...withCulprit(f ? f[2] : null), kind: 'mod-deps', title: 'A un mod le falta otro mod que necesita',
      explanation: f
        ? `${f[2]} necesita ${deps.join(', ')}${f[4] === '[MISSING]' ? ' y no está instalado' : ` en otra versión (hay ${f[4]}, pide ${f[3]})`}.`
        : 'Faltan mods que otros mods necesitan.',
      advice: [deps.length ? `Instala ${deps.join(', ')} desde la pestaña Mods.` : 'Instala la dependencia que falta.', 'O quita el mod que la pide.'],
      excerpt: forgeReq.length ? forgeReq.slice(0, 8).map((m) => m[0]) : pick(lines, /Missing or unsupported/i, 0, 8) }
  }

  // ── Mod de cliente en el servidor ─────────────────────
  const clientOnly = all.match(/Attempted to load class (\S+) for invalid dist DEDICATED_SERVER|Cannot load class (\S+) in environment type SERVER|net\/minecraft\/client\/\S+.*NoClassDefFoundError|NoClassDefFoundError: net\/minecraft\/client/i)
  if (clientOnly) {
    const sus = stackSuspect(all, jars)
    return { ...base, culprit: sus?.name ?? null, culpritFile: sus?.file ?? null, kind: 'client-mod',
      title: 'Hay un mod que es solo para el juego (cliente)',
      explanation: `${sus?.name ? `"${sus.name}"` : 'Un mod'} es de los que van solo en el Minecraft de los jugadores (gráficos, menús, minimapas…) y no puede correr en un servidor.`,
      advice: [sus?.file ? `Quita ${sus.file} de la carpeta mods.` : 'Quita ese mod de la carpeta mods del servidor.', 'Los jugadores sí pueden seguir usándolo en su juego.'],
      excerpt: pick(lines, /invalid dist|environment type SERVER|net\/minecraft\/client/i, 0, 6) }
  }

  // ── Mixins ────────────────────────────────────────────
  const mixin = all.match(/Mixin apply for mod ([\w-]+) failed|Mixin \[([\w.-]+)\.mixins?\.json[^\]]*\] from mod ([\w-]+)|from mod ([\w-]+) failed injection|mixin(?:s)?\.json:[\w.$]+ from mod ([\w-]+)/i)
  if (mixin || /MixinApplyError|InvalidInjectionException|MixinTransformerError/i.test(all)) {
    const id = mixin ? (mixin[1] ?? mixin[3] ?? mixin[4] ?? mixin[5] ?? mixin[2]) : null
    const sus = id ? null : stackSuspect(all, jars)
    const c = id ? withCulprit(id) : { culprit: sus?.name ?? null, culpritFile: sus?.file ?? null }
    return { ...base, ...c, kind: 'mixin', title: 'Un mod no es compatible con esta versión',
      explanation: `${c.culprit ? `"${c.culprit}"` : 'Un mod'} intentó modificar el juego y no pudo: suele pasar cuando el mod es de otra versión de Minecraft o choca con otro mod.`,
      advice: [c.culpritFile ? `Actualiza o quita ${c.culpritFile}.` : 'Actualiza o quita el mod que aparece en el error.', 'Revisa que sea para esta misma versión de Minecraft y del loader.'],
      excerpt: pick(lines, /Mixin|InvalidInjection/i, 0, 8) }
  }

  // ── Mods duplicados ───────────────────────────────────
  if (/Found duplicate mods|Duplicate mods found|DuplicateModsFoundException|Found \d+ duplicate mods?/i.test(all)) {
    const dup = all.match(/Mod ID:? '?([\w-]+)'? from mod files?:? ([^\n]+)/i)
    return { ...base, ...withCulprit(dup?.[1] ?? null), kind: 'duplicate', title: 'Hay un mod repetido',
      explanation: `El mismo mod está dos veces en la carpeta mods${dup ? ` (${dup[1]})` : ''}, probablemente en dos versiones.`,
      advice: ['Borra la copia más vieja desde la pestaña Mods o Archivos.'], excerpt: pick(lines, /duplicate/i, 0, 6) }
  }

  // ── Mundo dañado ──────────────────────────────────────
  if (/Failed to load level|Exception reading .*level\.dat|Failed to read level|Couldn't load (?:level|world)|Error loading .*level\.dat|level\.dat.*(?:corrupt|EOF)|Failed to load data packs|Errors in currently selected data packs/i.test(all)) {
    const dp = /data packs?/i.test(all.match(/Failed to load data packs|Errors in currently selected data packs/i)?.[0] ?? '')
    return { ...base, kind: 'world', title: dp ? 'Un data pack del mundo tiene errores' : 'El mundo no se pudo cargar',
      explanation: dp ? 'Uno de los data packs del mundo tiene errores o es de otra versión.' : 'Los archivos del mundo están dañados o son de una versión más nueva que el servidor.',
      advice: dp ? ['Quita el data pack de la carpeta world/datapacks.'] : ['Restaura el último backup del mundo (pestaña Backups).', 'Si el mundo es de una versión más nueva, sube la versión del servidor.'],
      excerpt: pick(lines, /level|data pack/i, 0, 8) }
  }

  // ── Configuración rota ────────────────────────────────
  const cfg = all.match(/(?:Failed to (?:load|parse)|Could not load|Error (?:loading|parsing)) (?:config(?:uration)?|the config(?:uration)?)\s*(?:file)?\s*'?([^\s',]+\.(?:toml|yml|yaml|json|properties|json5))/i)
    ?? all.match(/(ParsingException|ScannerException|YAMLException|InvalidConfigException|Not a JSON Object)[^\n]*?([\w./-]+\.(?:toml|yml|yaml|json|json5))?/i)
  if (cfg && /config|\.toml|\.ya?ml/i.test(cfg[0])) {
    const file = cfg[2] && /\./.test(cfg[2]) ? cfg[2] : cfg[1] && /\./.test(cfg[1]) ? cfg[1] : null
    return { ...base, kind: 'config', title: 'Un archivo de configuración tiene un error',
      explanation: `${file ? `El archivo ${file}` : 'Un archivo de configuración'} tiene algo mal escrito y no se pudo leer.`,
      advice: [file ? `Revisa ${file} en Archivos (o bórralo para que se cree de nuevo).` : 'Revisa el archivo que aparece en el error (o bórralo para que se cree de nuevo).'],
      excerpt: pick(lines, /config|Parsing|YAML|toml/i, 0, 6) }
  }

  // ── Se congeló ────────────────────────────────────────
  if (/The server has stopped responding|A single server tick took|Server Watchdog|ServerHangWatchdog|Watching Server/i.test(all)) {
    const sus = stackSuspect(all.slice(all.search(/stopped responding|single server tick|Watchdog/i)), jars)
    return { ...base, culprit: sus?.name ?? null, culpritFile: sus?.file ?? null, kind: 'freeze', title: 'El servidor se congeló',
      explanation: `Un tick tardó tanto que el servidor se dio por muerto${sus ? `; lo que estaba haciendo era de "${sus.name}"` : ''}.`,
      advice: [...(sus?.file ? [`Revisa o actualiza ${sus.file}.`] : []), 'Usa el buscador de lag para ver qué consume más.',
        'Granjas grandes, muchas entidades o generar chunks lejos pueden causarlo.'],
      excerpt: pick(lines, /stopped responding|single server tick|Watchdog/i, 0, 10) }
  }

  // ── Entidad o bloque que crashea ──────────────────────
  if (/Ticking (?:block )?entity|Ticking entity|Exception ticking world|Ticking player/i.test(all)) {
    const type = report.match(/Entity Type: ([^\n(]+)/)?.[1]?.trim() ?? report.match(/Name: ([^\n/]+)\/\/[^\n]*/)?.[1]?.trim() ?? null
    const loc = report.match(/(?:Entity's Exact location|Block location): ([^\n]+)/)?.[1]?.trim() ?? null
    const sus = stackSuspect(report || all, jars)
    return { ...base, culprit: sus?.name ?? null, culpritFile: sus?.file ?? null, kind: 'ticking',
      title: 'Algo del mundo hace que se caiga',
      explanation: `${type ? `Una entidad o bloque (${type})` : 'Una entidad o bloque del mundo'} da error cada vez que se actualiza${loc ? `, en ${loc}` : ''}.${sus ? ` Parece venir de "${sus.name}".` : ''}`,
      advice: ['Restaura un backup del mundo de antes del problema.', ...(sus?.file ? [`Actualiza o quita ${sus.file}.`] : []),
        'Si sabes dónde está, puedes borrar esa entidad con un comando (kill) cuando encienda.'],
      excerpt: pick(report ? report.split('\n') : lines, /Ticking|Description/i, 0, 10) }
  }

  // ── Genérico ──────────────────────────────────────────
  const desc = report.match(/^Description: (.+)$/m)?.[1]?.trim()
  const suspected = report.match(/Suspected Mods?:\s*([^\n]+)/i)?.[1]?.trim()
  const sus = suspected && !/NONE|Unknown/i.test(suspected)
    ? { name: suspected.replace(/\s*\(.*$/, ''), file: findJar(suspected.replace(/\s*\(.*$/, ''), jars) }
    : stackSuspect(report || all, jars)
  return { ...base, culprit: sus?.name ?? null, culpritFile: sus?.file ?? null, kind: 'unknown',
    title: desc ? `Se cayó: ${desc}` : 'Se cerró con un error',
    explanation: sus ? `No es un error conocido, pero parece venir de "${sus.name}".` : 'No es un error conocido. Abajo están las líneas importantes del log.',
    advice: [...(sus?.file ? [`Prueba actualizar o quitar ${sus.file}.`] : []),
      'Si agregaste algo hace poco, quítalo o usa el arranque seguro.', 'Revisa la consola completa o el crash report en Archivos.'],
    excerpt: errorLines(lines).length ? errorLines(lines) : lines.slice(-8) }
}

// Crash report más nuevo (si es de hace poco)
export function latestCrashReport(serverDir: string, sinceMs: number): { name: string; text: string } | null {
  const dir = path.join(serverDir, 'crash-reports')
  try {
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.txt'))
      .map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs }))
      .filter((x) => x.t >= sinceMs)
      .sort((a, b) => b.t - a.t)
    if (!files.length) return null
    const fd = fs.openSync(path.join(dir, files[0].f), 'r')
    try {
      const buf = Buffer.alloc(256 * 1024)
      const n = fs.readSync(fd, buf, 0, buf.length, 0)
      return { name: files[0].f, text: buf.subarray(0, n).toString('utf8') }
    } finally { fs.closeSync(fd) }
  } catch {
    return null
  }
}

// .jar de mods/ y plugins/ (sin los desactivados)
export function listAddonJars(serverDir: string): Array<{ folder: 'mods' | 'plugins'; file: string }> {
  const out: Array<{ folder: 'mods' | 'plugins'; file: string }> = []
  for (const folder of ['mods', 'plugins'] as const) {
    try {
      for (const f of fs.readdirSync(path.join(serverDir, folder))) if (/\.jar$/i.test(f)) out.push({ folder, file: f })
    } catch { /* no existe */ }
  }
  return out
}
