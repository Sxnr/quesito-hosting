// =========================================================
// IMPORTAR UN MUNDO DE MINECRAFT desde un .zip / .tar.gz / .rar
// ---------------------------------------------------------
// - Busca el mundo (carpeta con level.dat) a cualquier profundidad:
//   "world/", "MiMapa/world/", o el level.dat suelto en la raíz.
// - Soporta el formato de Paper/Spigot (mundo, mundo_nether, mundo_the_end).
// - Detecta mundos de Bedrock (no sirven en un servidor Java).
// =========================================================

import fs from 'fs'
import path from 'path'
import { extractToTemp, FsError } from '../utils/fileManager'

const NAME_RE = /^[A-Za-z0-9_\-. ]{1,64}$/

export function validWorldName(name: string): string {
  const n = (name || 'world').trim()
  if (!NAME_RE.test(n) || n.startsWith('.') || n.includes('..')) {
    throw new FsError('Nombre de mundo no válido (letras, números, espacios, _ - .)')
  }
  return n
}

// Carpetas con level.dat, de menor a mayor profundidad
function findWorlds(root: string, maxDepth = 6): { dir: string; depth: number }[] {
  const out: { dir: string; depth: number }[] = []
  const walk = (dir: string, depth: number) => {
    if (depth > maxDepth) return
    if (fs.existsSync(path.join(dir, 'level.dat'))) out.push({ dir, depth })
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory() && !e.name.startsWith('.')) walk(path.join(dir, e.name), depth + 1)
    }
  }
  walk(root, 0)
  return out.sort((a, b) => a.depth - b.depth)
}

const isBedrock = (dir: string) =>
  fs.existsSync(path.join(dir, 'db')) && !fs.existsSync(path.join(dir, 'region')) &&
  (fs.existsSync(path.join(dir, 'levelname.txt')) || fs.readdirSync(path.join(dir, 'db')).some((f) => f.endsWith('.ldb')))

function setLevelName(serverDir: string, worldName: string) {
  const propsPath = path.join(serverDir, 'server.properties')
  let props = fs.existsSync(propsPath) ? fs.readFileSync(propsPath, 'utf8') : ''
  props = /^level-name=/m.test(props)
    ? props.replace(/^level-name=.*$/m, `level-name=${worldName}`)
    : `${props.replace(/\n?$/, '\n')}level-name=${worldName}\n`
  fs.writeFileSync(propsPath, props, 'utf8')
}

export async function importMinecraftWorld(serverDir: string, archive: string, worldNameIn: string): Promise<{ worldName: string; parts: string[] }> {
  const worldName = validWorldName(worldNameIn)
  const tmp = await extractToTemp(serverDir, archive)
  try {
    const found = findWorlds(tmp)
    if (!found.length) {
      const anyBedrock = fs.readdirSync(tmp).some((f) => /\.mcworld$/i.test(f)) || isBedrock(tmp)
      if (anyBedrock) throw new FsError('Es un mundo de Bedrock (celular/consola/Windows). Conviértelo primero a Java gratis en chunker.app (elige "Java Edition" y la versión de tu servidor) y sube el .zip que te da')
      throw new FsError('No encontré un mundo dentro del archivo (falta el level.dat). Comprime la carpeta del mundo, no su contenido suelto ni la carpeta "saves".')
    }
    // Preferir el mundo principal: el menos profundo que tenga region/ (Overworld)
    const shallow = found.filter((f) => f.depth === found[0].depth)
    const main = shallow.find((f) => fs.existsSync(path.join(f.dir, 'region')) && !/_(nether|the_end)$/i.test(f.dir)) ??
      shallow.find((f) => !/_(nether|the_end)$/i.test(f.dir)) ?? shallow[0]
    if (isBedrock(main.dir)) throw new FsError('Es un mundo de Bedrock (celular/consola/Windows). Conviértelo primero a Java gratis en chunker.app (elige "Java Edition" y la versión de tu servidor) y sube el .zip que te da')

    const parts: [string, string][] = [[main.dir, worldName]]
    // Formato Paper/Spigot: dimensiones en carpetas hermanas
    const parent = path.dirname(main.dir)
    const baseName = path.basename(main.dir)
    for (const suffix of ['_nether', '_the_end']) {
      const sib = path.join(parent, baseName + suffix)
      if (main.dir !== tmp && fs.existsSync(sib) && fs.statSync(sib).isDirectory()) parts.push([sib, worldName + suffix])
    }

    // Reemplazar el mundo actual (y sus dimensiones si eran de Paper/Spigot)
    for (const suffix of ['', '_nether', '_the_end']) {
      fs.rmSync(path.join(serverDir, worldName + suffix), { recursive: true, force: true })
    }
    for (const [src, name] of parts) {
      fs.renameSync(src, path.join(serverDir, name))
      fs.rmSync(path.join(serverDir, name, 'session.lock'), { force: true })
    }
    setLevelName(serverDir, worldName)
    return { worldName, parts: parts.map(([, n]) => n) }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}
