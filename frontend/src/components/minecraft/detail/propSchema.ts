// =========================================================
// Minecraft · detalle de instancia — propiedades conocidas de server.properties
// =========================================================

export type PropType = "boolean" | "select" | "number" | "text" | "url";

export interface PropSchema {
  label: string;
  description: string;
  type: PropType;
  options?: { value: string; label: string }[];
  min?: number;
  max?: number;
  group: string;
}

export const PROP_SCHEMA: Record<string, PropSchema> = {
  motd: {
    label: "Mensaje del día (MOTD)",
    description:
      "Texto que aparece debajo del nombre del servidor en la lista de servidores.",
    type: "text",
    group: "General",
  },
  "server-port": {
    label: "Puerto del servidor",
    description: "Puerto TCP/UDP donde escucha el servidor. Por defecto 25565.",
    type: "number",
    min: 1024,
    max: 65535,
    group: "General",
  },
  "server-ip": {
    label: "IP del servidor",
    description:
      "Deja en blanco para escuchar en todas las interfaces de red disponibles.",
    type: "text",
    group: "General",
  },
  "online-mode": {
    label: "Modo online",
    description:
      "Verifica cuentas con los servidores de Mojang. Desactívalo solo en redes privadas o con proxy (Velocity, BungeeCord).",
    type: "boolean",
    group: "General",
  },
  "white-list": {
    label: "Whitelist",
    description:
      "Solo los jugadores en la whitelist pueden conectarse al servidor.",
    type: "boolean",
    group: "General",
  },
  "enforce-whitelist": {
    label: "Forzar whitelist",
    description:
      "Expulsa automáticamente a jugadores que no estén en la whitelist cuando se activa.",
    type: "boolean",
    group: "General",
  },

  "max-players": {
    label: "Máximo de jugadores",
    description: "Número máximo de jugadores conectados simultáneamente.",
    type: "number",
    min: 1,
    max: 1000,
    group: "Jugadores",
  },
  pvp: {
    label: "PvP (Jugador vs Jugador)",
    description:
      "Permite que los jugadores se ataquen entre sí en el servidor.",
    type: "boolean",
    group: "Jugadores",
  },
  "allow-flight": {
    label: "Permitir vuelo",
    description:
      "Permite volar en modo supervivencia. Actívalo si usas mods de vuelo para evitar expulsiones.",
    type: "boolean",
    group: "Jugadores",
  },
  gamemode: {
    label: "Modo de juego por defecto",
    description:
      "Modo de juego asignado a los nuevos jugadores al conectarse por primera vez.",
    type: "select",
    group: "Jugadores",
    options: [
      { value: "survival", label: "Supervivencia" },
      { value: "creative", label: "Creativo" },
      { value: "adventure", label: "Aventura" },
      { value: "spectator", label: "Espectador" },
    ],
  },
  "force-gamemode": {
    label: "Forzar modo de juego",
    description:
      "Fuerza el modo de juego por defecto cada vez que un jugador se reconecta.",
    type: "boolean",
    group: "Jugadores",
  },
  difficulty: {
    label: "Dificultad",
    description:
      "Nivel de dificultad del servidor. Afecta el daño de monstruos y el hambre.",
    type: "select",
    group: "Jugadores",
    options: [
      { value: "peaceful", label: "Pacífico — sin monstruos hostiles" },
      { value: "easy", label: "Fácil" },
      { value: "normal", label: "Normal" },
      { value: "hard", label: "Difícil" },
    ],
  },
  hardcore: {
    label: "Modo Hardcore",
    description:
      "Al morir, el jugador queda en modo espectador permanentemente. Dificultad forzada a Difícil.",
    type: "boolean",
    group: "Jugadores",
  },
  "player-idle-timeout": {
    label: "Tiempo de inactividad (minutos)",
    description:
      "Expulsa jugadores inactivos tras este tiempo en minutos. 0 = desactivado.",
    type: "number",
    min: 0,
    group: "Jugadores",
  },

  "level-name": {
    label: "Nombre del mundo",
    description: "Nombre de la carpeta donde se guardan los datos del mundo.",
    type: "text",
    group: "Mundo",
  },
  "level-seed": {
    label: "Semilla del mundo",
    description:
      "Semilla para la generación del terreno. Déjalo vacío para usar una semilla aleatoria.",
    type: "text",
    group: "Mundo",
  },
  "level-type": {
    label: "Tipo de mundo",
    description: "Controla cómo se genera el terreno del mundo.",
    type: "select",
    group: "Mundo",
    options: [
      { value: "minecraft:normal", label: "Normal" },
      { value: "minecraft:flat", label: "Plano" },
      { value: "minecraft:large_biomes", label: "Biomas grandes" },
      { value: "minecraft:amplified", label: "Amplificado" },
    ],
  },
  "spawn-protection": {
    label: "Radio de protección del spawn",
    description:
      "Bloquea modificaciones de bloques en un radio alrededor del punto de spawn. 0 = desactivado.",
    type: "number",
    min: 0,
    max: 100,
    group: "Mundo",
  },
  "allow-nether": {
    label: "Permitir el Nether",
    description:
      "Permite que los jugadores entren al Nether a través de portales.",
    type: "boolean",
    group: "Mundo",
  },
  "generate-structures": {
    label: "Generar estructuras",
    description:
      "Genera aldeas, templos, fortalezas del Nether y otras estructuras al crear el mundo.",
    type: "boolean",
    group: "Mundo",
  },
  "spawn-animals": {
    label: "Generar animales",
    description:
      "Permite que aparezcan animales pasivos como vacas, ovejas y cerdos.",
    type: "boolean",
    group: "Mundo",
  },
  "spawn-monsters": {
    label: "Generar monstruos",
    description:
      "Permite que aparezcan monstruos hostiles como zombies, esqueletos y creepers.",
    type: "boolean",
    group: "Mundo",
  },
  "spawn-npcs": {
    label: "Generar aldeanos",
    description: "Permite que aparezcan aldeanos (NPCs) en el mundo.",
    type: "boolean",
    group: "Mundo",
  },

  "enable-command-block": {
    label: "Bloques de comandos",
    description:
      "Activa el uso de bloques de comandos en el mundo. Necesario para mapas de aventura y minijuegos.",
    type: "boolean",
    group: "Comandos",
  },
  "op-permission-level": {
    label: "Nivel de permisos OP",
    description: "Define qué pueden hacer los operadores del servidor.",
    type: "select",
    group: "Comandos",
    options: [
      { value: "1", label: "Nivel 1 — Ignorar límite de spawn" },
      { value: "2", label: "Nivel 2 — Comandos básicos (recomendado)" },
      { value: "3", label: "Nivel 3 — Banear, expulsar y cambiar modos" },
      { value: "4", label: "Nivel 4 — Acceso total al servidor" },
    ],
  },
  "function-permission-level": {
    label: "Nivel de permisos de funciones",
    description:
      "Nivel mínimo requerido para ejecutar funciones de data packs.",
    type: "select",
    group: "Comandos",
    options: [
      { value: "1", label: "Nivel 1" },
      { value: "2", label: "Nivel 2 (por defecto)" },
      { value: "3", label: "Nivel 3" },
      { value: "4", label: "Nivel 4" },
    ],
  },
  "enable-rcon": {
    label: "Habilitar RCON",
    description:
      "Permite el control remoto del servidor mediante protocolo RCON por TCP.",
    type: "boolean",
    group: "Comandos",
  },
  "rcon.port": {
    label: "Puerto RCON",
    description: "Puerto TCP para conexiones RCON. Por defecto 25575.",
    type: "number",
    min: 1024,
    max: 65535,
    group: "Comandos",
  },
  "enable-query": {
    label: "Habilitar Query",
    description:
      "Permite consultas de estado del servidor mediante protocolo GameSpy4.",
    type: "boolean",
    group: "Comandos",
  },

  "view-distance": {
    label: "Distancia de visualización",
    description:
      "Chunks cargados alrededor de cada jugador (3–32). Valores altos consumen más RAM y CPU.",
    type: "number",
    min: 3,
    max: 32,
    group: "Rendimiento",
  },
  "simulation-distance": {
    label: "Distancia de simulación",
    description:
      "Distancia en chunks donde se simulan entidades y mecánicas de bloques. Menor = mejor rendimiento.",
    type: "number",
    min: 3,
    max: 32,
    group: "Rendimiento",
  },
  "max-tick-time": {
    label: "Tiempo máximo de tick (ms)",
    description:
      "Si un tick tarda más de este tiempo, el servidor se detiene como medida de seguridad. -1 = desactivado.",
    type: "number",
    min: -1,
    group: "Rendimiento",
  },
  "network-compression-threshold": {
    label: "Umbral de compresión de red (bytes)",
    description:
      "Comprime paquetes mayores a este tamaño. Reduce el ancho de banda pero aumenta el uso de CPU. -1 = sin compresión.",
    type: "number",
    min: -1,
    group: "Rendimiento",
  },
  "max-world-size": {
    label: "Tamaño máximo del mundo (bloques)",
    description:
      "Radio máximo en bloques del mundo desde el centro. Por defecto 29999984.",
    type: "number",
    min: 1,
    group: "Rendimiento",
  },
  "entity-broadcast-range-percentage": {
    label: "Rango de entidades visible (%)",
    description:
      "Porcentaje de la distancia de visualización donde se envían actualizaciones de entidades al cliente.",
    type: "number",
    min: 10,
    max: 1000,
    group: "Rendimiento",
  },
  "rate-limit": {
    label: "Límite de paquetes por segundo",
    description: "Máximo de paquetes por segundo por cliente. 0 = sin límite.",
    type: "number",
    min: 0,
    group: "Rendimiento",
  },

  "resource-pack": {
    label: "URL del resource pack",
    description:
      "Enlace directo al archivo .zip del resource pack que se envía a los jugadores al conectarse.",
    type: "url",
    group: "Resource Pack",
  },
  "resource-pack-sha1": {
    label: "SHA1 del resource pack",
    description:
      "Hash SHA1 del archivo .zip para verificar la integridad. Si no coincide, el cliente rechaza la descarga.",
    type: "text",
    group: "Resource Pack",
  },
  "require-resource-pack": {
    label: "Requerir resource pack",
    description:
      "Expulsa a los jugadores que rechacen instalar el resource pack del servidor.",
    type: "boolean",
    group: "Resource Pack",
  },
  "resource-pack-prompt": {
    label: "Mensaje al pedir el resource pack",
    description:
      "Texto que se muestra al jugador en el diálogo de instalación del resource pack.",
    type: "text",
    group: "Resource Pack",
  },
};

export const GROUP_ORDER = [
  "General",
  "Jugadores",
  "Mundo",
  "Comandos",
  "Rendimiento",
  "Resource Pack",
];
