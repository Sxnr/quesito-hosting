// =========================================================
// Comandos para el autocompletado de la consola de Minecraft
// ---------------------------------------------------------
// Cada argumento es "<tipo>" (obligatorio) o "[tipo]" (opcional).
// Tipos con sugerencias: jugador, gamemode, dificultad, regla,
// booleano, clima, tiempo, item, efecto, objetivo, accion-wl, ...
// También sirven listas literales: "<on|off>".
// =========================================================

export interface Cmd { name: string; args: string[]; desc: string; only?: "paper" | "mods" | "proxy" }

export const COMMANDS: Cmd[] = [
  { name: "say", args: ["<mensaje>"], desc: "Escribe un mensaje a todos" },
  { name: "tell", args: ["<jugador>", "<mensaje>"], desc: "Mensaje privado a un jugador" },
  { name: "list", args: [], desc: "Quién está conectado" },
  { name: "op", args: ["<jugador>"], desc: "Da permisos de operador" },
  { name: "deop", args: ["<jugador>"], desc: "Quita permisos de operador" },
  { name: "kick", args: ["<jugador>", "[motivo]"], desc: "Expulsa a un jugador" },
  { name: "ban", args: ["<jugador>", "[motivo]"], desc: "Prohíbe la entrada a un jugador" },
  { name: "ban-ip", args: ["<ip|jugador>", "[motivo]"], desc: "Prohíbe una IP" },
  { name: "pardon", args: ["<jugador>"], desc: "Quita el ban a un jugador" },
  { name: "pardon-ip", args: ["<ip>"], desc: "Quita el ban a una IP" },
  { name: "banlist", args: ["[ips|players]"], desc: "Lista de baneados" },
  { name: "whitelist", args: ["<accion-wl>", "[jugador]"], desc: "Lista blanca: add, remove, on, off, list, reload" },
  { name: "gamemode", args: ["<gamemode>", "[jugador]"], desc: "Cambia el modo de juego" },
  { name: "defaultgamemode", args: ["<gamemode>"], desc: "Modo de juego de los nuevos" },
  { name: "difficulty", args: ["<dificultad>"], desc: "Cambia la dificultad" },
  { name: "gamerule", args: ["<regla>", "[valor]"], desc: "Cambia o muestra una regla del mundo" },
  { name: "time", args: ["<set|add|query>", "<tiempo>"], desc: "Cambia la hora (day, night, noon, midnight o ticks)" },
  { name: "weather", args: ["<clima>", "[segundos]"], desc: "Cambia el clima" },
  { name: "tp", args: ["<jugador>", "<jugador|x y z>"], desc: "Teletransporta" },
  { name: "teleport", args: ["<jugador>", "<jugador|x y z>"], desc: "Teletransporta" },
  { name: "give", args: ["<jugador>", "<item>", "[cantidad]"], desc: "Da un ítem" },
  { name: "clear", args: ["[jugador]", "[item]", "[cantidad]"], desc: "Vacía el inventario" },
  { name: "effect", args: ["<give|clear>", "<jugador>", "[efecto]", "[segundos]", "[nivel]"], desc: "Da o quita efectos" },
  { name: "enchant", args: ["<jugador>", "<encantamiento>", "[nivel]"], desc: "Encanta el ítem en la mano" },
  { name: "xp", args: ["<add|set|query>", "<jugador>", "<cantidad>", "[points|levels]"], desc: "Experiencia" },
  { name: "kill", args: ["[objetivo]"], desc: "Mata entidades (ej. @e[type=item] limpia ítems tirados)" },
  { name: "summon", args: ["<entidad>", "[x y z]"], desc: "Hace aparecer una entidad" },
  { name: "spawnpoint", args: ["[jugador]", "[x y z]"], desc: "Punto de aparición de un jugador" },
  { name: "setworldspawn", args: ["[x y z]"], desc: "Punto de aparición del mundo" },
  { name: "worldborder", args: ["<set|add|center|get>", "[valor]"], desc: "Borde del mundo" },
  { name: "seed", args: [], desc: "Muestra la semilla del mundo" },
  { name: "locate", args: ["<structure|biome|poi>", "<id>"], desc: "Busca la estructura o bioma más cercano" },
  { name: "save-all", args: ["[flush]"], desc: "Guarda el mundo ahora" },
  { name: "save-off", args: [], desc: "Pausa el guardado automático" },
  { name: "save-on", args: [], desc: "Reactiva el guardado automático" },
  { name: "reload", args: [], desc: "Recarga data packs (en Paper también plugins: no recomendado)" },
  { name: "stop", args: [], desc: "Apaga el servidor" },
  { name: "help", args: ["[comando]"], desc: "Ayuda de comandos" },
  { name: "me", args: ["<acción>"], desc: "Mensaje de acción" },
  { name: "title", args: ["<objetivo>", "<title|subtitle|actionbar|clear>", "[texto]"], desc: "Texto grande en pantalla" },
  { name: "tellraw", args: ["<objetivo>", "<json>"], desc: "Mensaje con formato JSON" },
  { name: "playsound", args: ["<sonido>", "<master|music|record|weather|block|hostile|neutral|player|ambient|voice>", "<objetivo>"], desc: "Reproduce un sonido" },
  { name: "scoreboard", args: ["<objectives|players>", "..."], desc: "Marcadores" },
  { name: "team", args: ["<add|remove|join|leave|list|modify>", "..."], desc: "Equipos" },
  { name: "datapack", args: ["<list|enable|disable>", "[nombre]"], desc: "Data packs del mundo" },
  { name: "forceload", args: ["<add|remove|query>", "..."], desc: "Chunks siempre cargados" },
  { name: "spreadplayers", args: ["<x>", "<z>", "<distancia>", "<rango>", "<true|false>", "<objetivo>"], desc: "Reparte jugadores al azar" },
  { name: "tick", args: ["<query|rate|freeze|unfreeze|step|sprint>", "[valor]"], desc: "Velocidad del juego (1.20.3+)" },
  // Paper / Spigot
  { name: "tps", args: [], desc: "Ticks por segundo (20 = perfecto)", only: "paper" },
  { name: "mspt", args: [], desc: "Milisegundos por tick", only: "paper" },
  { name: "plugins", args: [], desc: "Plugins instalados", only: "paper" },
  { name: "version", args: ["[plugin]"], desc: "Versión del servidor o de un plugin", only: "paper" },
  { name: "paper", args: ["<version|dumpplugins|heap|entity|chunkinfo|mobcaps>"], desc: "Herramientas de Paper", only: "paper" },
  { name: "spark", args: ["<tps|health|profiler|gc|heapsummary>"], desc: "Medir el rendimiento con Spark" },
  // Mods
  { name: "forge", args: ["<tps|entity|track|generate>"], desc: "Herramientas de Forge", only: "mods" },
  { name: "neoforge", args: ["<tps|entity|track|generate>"], desc: "Herramientas de NeoForge", only: "mods" },
  // Velocity
  { name: "velocity", args: ["<version|reload|plugins|dump|info>"], desc: "Herramientas del proxy", only: "proxy" },
  { name: "server", args: ["[servidor]"], desc: "Lista los servidores de la red", only: "proxy" },
  { name: "send", args: ["<jugador|all|current>", "<servidor>"], desc: "Manda jugadores a otro servidor", only: "proxy" },
  { name: "glist", args: ["[all]"], desc: "Jugadores en toda la red", only: "proxy" },
  { name: "shutdown", args: [], desc: "Apaga el proxy", only: "proxy" },
  { name: "end", args: [], desc: "Apaga el proxy", only: "proxy" },
]

export const VALUES: Record<string, string[]> = {
  gamemode: ["survival", "creative", "adventure", "spectator"],
  dificultad: ["peaceful", "easy", "normal", "hard"],
  booleano: ["true", "false"],
  clima: ["clear", "rain", "thunder"],
  tiempo: ["day", "noon", "night", "midnight"],
  "accion-wl": ["add", "remove", "on", "off", "list", "reload"],
  objetivo: ["@a", "@p", "@r", "@s", "@e", "@e[type=item]", "@e[type=!player]"],
  regla: [
    "keepInventory", "doDaylightCycle", "doWeatherCycle", "doMobSpawning", "mobGriefing", "doFireTick",
    "playersSleepingPercentage", "showDeathMessages", "naturalRegeneration", "doInsomnia", "doImmediateRespawn",
    "fallDamage", "fireDamage", "drowningDamage", "freezeDamage", "pvp", "announceAdvancements", "randomTickSpeed",
    "spawnRadius", "doPatrolSpawning", "doTraderSpawning", "disableRaids", "doEntityDrops", "doTileDrops",
    "doMobLoot", "maxEntityCramming", "commandBlockOutput", "sendCommandFeedback", "logAdminCommands",
  ],
  item: [
    "diamond", "iron_ingot", "gold_ingot", "netherite_ingot", "emerald", "coal", "oak_log", "cobblestone", "stone",
    "torch", "bread", "cooked_beef", "golden_apple", "enchanted_golden_apple", "ender_pearl", "elytra", "totem_of_undying",
    "diamond_sword", "diamond_pickaxe", "diamond_axe", "netherite_sword", "netherite_pickaxe", "bow", "arrow", "shield",
    "experience_bottle", "firework_rocket", "shulker_box", "beacon", "name_tag", "saddle", "lead",
  ],
  efecto: ["speed", "haste", "strength", "regeneration", "resistance", "fire_resistance", "water_breathing", "night_vision",
    "invisibility", "jump_boost", "slow_falling", "saturation", "absorption", "glowing", "slowness", "weakness", "poison"],
  encantamiento: ["sharpness", "efficiency", "unbreaking", "fortune", "silk_touch", "mending", "protection", "looting",
    "power", "infinity", "feather_falling", "respiration", "aqua_affinity", "fire_aspect", "knockback", "sweeping_edge"],
  entidad: ["zombie", "skeleton", "creeper", "spider", "enderman", "villager", "cow", "pig", "sheep", "chicken", "horse",
    "wolf", "cat", "iron_golem", "lightning_bolt", "ender_dragon", "wither", "warden"],
}

// Sugerencias para la palabra que se está escribiendo
export interface Suggestion { value: string; hint?: string }

export function suggest(input: string, players: string[], flavor: { paper: boolean; mods: boolean; proxy: boolean }):
  { items: Suggestion[]; syntax: string | null; desc: string | null } {
  const available = COMMANDS.filter((c) => !c.only || flavor[c.only])
  const raw = input.replace(/^\//, "")
  const words = raw.split(" ")
  const current = words[words.length - 1].toLowerCase()

  if (words.length === 1) {
    const items = available
      .filter((c) => c.name.startsWith(current))
      .slice(0, 8)
      .map((c) => ({ value: c.name, hint: c.desc }))
    const exact = available.find((c) => c.name === current)
    return { items: current ? items : [], syntax: exact ? [exact.name, ...exact.args].join(" ") : null, desc: exact?.desc ?? null }
  }

  const cmd = available.find((c) => c.name === words[0].toLowerCase())
  if (!cmd) return { items: [], syntax: null, desc: null }
  const argIdx = words.length - 2
  const spec = cmd.args[argIdx] ?? ""
  const type = spec.replace(/^[<[]|[>\]]$/g, "")
  let options: string[] = []
  for (const part of type.split("|")) {
    if (part === "jugador") options.push(...players, "@a", "@p", "@s")
    else if (VALUES[part]) options.push(...VALUES[part])
    else if (/^[a-z-]+$/.test(part) && type.includes("|")) options.push(part)
  }
  options = [...new Set(options)]
  const items = options
    .filter((o) => o.toLowerCase().startsWith(current) && o.toLowerCase() !== current)
    .slice(0, 8)
    .map((value) => ({ value }))
  const syntax = [cmd.name, ...cmd.args.map((a, i) => (i === argIdx ? `«${a}»` : a))].join(" ")
  return { items, syntax, desc: cmd.desc }
}

// Reemplaza la última palabra por la sugerencia elegida
export function applySuggestion(input: string, value: string): string {
  const slash = input.startsWith("/") ? "/" : ""
  const words = input.replace(/^\//, "").split(" ")
  words[words.length - 1] = value
  return slash + words.join(" ") + " "
}
