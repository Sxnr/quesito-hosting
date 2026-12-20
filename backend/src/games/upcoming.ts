// =========================================================
// JUEGOS QUE VIENEN — Catálogo de la sección "Más juegos"
// Todos tienen servidor dedicado que corre en Linux. Los votos
// ("Me interesa") ayudan a decidir cuál agregar primero.
// =========================================================

export type UpcomingStage = 'planned' | 'idea'

export interface UpcomingGame {
  id: string
  name: string
  genre: string
  /** Texto corto de qué es el juego */
  about: string
  /** Lo que tendría el panel para este juego */
  features: string[]
  players: string
  ramGb: number
  /** Puertos que habría que abrir (solo el tipo, nunca IPs) */
  ports: string
  stage: UpcomingStage
  /** Color del mosaico (hex) */
  color: string
}

export const UPCOMING_GAMES: UpcomingGame[] = [
  {
    id: 'valheim', name: 'Valheim', genre: 'Supervivencia vikinga', stage: 'planned', color: '#c9883a',
    about: 'Explorar, construir y pelear contra jefes en un mundo nórdico, en grupo.',
    features: ['Elegir mundo y semilla', 'Contraseña del servidor', 'Backups del mundo', 'Mods con BepInEx'],
    players: 'hasta 10', ramGb: 4, ports: '3 puertos UDP seguidos',
  },
  {
    id: 'palworld', name: 'Palworld', genre: 'Supervivencia y criaturas', stage: 'planned', color: '#4fb3d9',
    about: 'Atrapar criaturas, construir bases y sobrevivir con amigos.',
    features: ['Ajustes del mundo con interruptores', 'Lista de jugadores y expulsar', 'Backups automáticos', 'Reinicio si usa mucha memoria'],
    players: 'hasta 32', ramGb: 16, ports: '1 puerto UDP',
  },
  {
    id: 'project-zomboid', name: 'Project Zomboid', genre: 'Supervivencia zombie', stage: 'planned', color: '#8a9a5b',
    about: 'Sobrevivir a un apocalipsis zombie lo más que se pueda.',
    features: ['Mods del Workshop de Steam', 'Opciones del sandbox explicadas', 'Lista blanca y administradores', 'Backups del mundo'],
    players: 'hasta 32', ramGb: 8, ports: '2 puertos UDP',
  },
  {
    id: 'factorio', name: 'Factorio', genre: 'Fábricas y automatización', stage: 'planned', color: '#e0832f',
    about: 'Construir y automatizar una fábrica gigante en otro planeta.',
    features: ['Subir y cambiar partidas', 'Mods del portal oficial', 'Pausa cuando no hay nadie', 'Backups de partidas'],
    players: 'sin límite fijo', ramGb: 2, ports: '1 puerto UDP',
  },
  {
    id: 'satisfactory', name: 'Satisfactory', genre: 'Fábricas en 3D', stage: 'idea', color: '#f2a93b',
    about: 'Explorar un planeta y levantar fábricas enormes en 3D.',
    features: ['Partidas y autoguardado', 'Contraseña de administrador', 'Backups'],
    players: 'hasta 4 (más con ajustes)', ramGb: 12, ports: '1 puerto UDP y 1 TCP',
  },
  {
    id: '7dtd', name: '7 Days to Die', genre: 'Zombies y construcción', stage: 'idea', color: '#b5432f',
    about: 'Construir defensas y aguantar la horda cada 7 días.',
    features: ['Ajustes del servidor explicados', 'Mods', 'Backups del mundo'],
    players: 'hasta 8 (recomendado)', ramGb: 8, ports: 'varios puertos TCP y UDP',
  },
  {
    id: 'dst', name: "Don't Starve Together", genre: 'Supervivencia', stage: 'idea', color: '#7a6a58',
    about: 'Sobrevivir en grupo en un mundo extraño y peligroso.',
    features: ['Superficie y cuevas', 'Mods del Workshop', 'Backups'],
    players: 'hasta 6', ramGb: 2, ports: 'algunos puertos UDP',
  },
  {
    id: 'core-keeper', name: 'Core Keeper', genre: 'Exploración bajo tierra', stage: 'idea', color: '#5d7bd6',
    about: 'Cavar, cultivar y pelear en unas cavernas antiguas.',
    features: ['Código para que entren tus amigos', 'Backups del mundo'],
    players: 'hasta 8', ramGb: 2, ports: 'no hace falta abrir puertos',
  },
  {
    id: 'vintage-story', name: 'Vintage Story', genre: 'Supervivencia de bloques', stage: 'idea', color: '#6d8f4e',
    about: 'Supervivencia de bloques más dura y realista, con muchos mods.',
    features: ['Mods con un clic', 'Ajustes del mundo', 'Backups'],
    players: 'según la RAM', ramGb: 4, ports: '1 puerto TCP',
  },
  {
    id: 'unturned', name: 'Unturned', genre: 'Supervivencia zombie', stage: 'idea', color: '#9aa16b',
    about: 'Supervivencia zombie sencilla y gratis, buena para jugar entre muchos.',
    features: ['Mapas y mods del Workshop', 'Backups'],
    players: 'hasta 24', ramGb: 2, ports: '2 puertos UDP',
  },
]

export const UPCOMING_IDS = new Set(UPCOMING_GAMES.map((g) => g.id))
