// Atajos «G + letra» para ir a cada sección del panel
export const GO_KEYS: { key: string; label: string; path: string; adminOnly?: boolean }[] = [
  { key: 'o', label: 'Overview', path: '/panel' },
  { key: 'n', label: 'Monitoreo', path: '/monitoring' },
  { key: 'u', label: 'Novedades', path: '/novedades' },
  { key: 'c', label: 'Comunidad', path: '/comunidad' },
  { key: 'a', label: 'Estadísticas', path: '/estadisticas' },
  { key: 'm', label: 'Minecraft', path: '/minecraft' },
  { key: 't', label: 'Terraria', path: '/terraria' },
  { key: 'v', label: 'TeamSpeak', path: '/teamspeak' },
  { key: 'b', label: 'Bots', path: '/bots' },
  { key: 'w', label: 'Web Hosting', path: '/web', adminOnly: true },
  { key: 'd', label: 'Bases de datos', path: '/databases', adminOnly: true },
  { key: 'p', label: 'Procesos', path: '/processes', adminOnly: true },
  { key: 'q', label: 'Equipo y red', path: '/equipo', adminOnly: true },
  { key: 'h', label: 'Modos y horarios', path: '/modos', adminOnly: true },
  { key: 'e', label: 'Energía', path: '/power', adminOnly: true },
  { key: 's', label: 'Configuración', path: '/settings' },
]
