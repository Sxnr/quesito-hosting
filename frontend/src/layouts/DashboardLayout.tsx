// =========================================================
// DASHBOARD LAYOUT — Layout principal con sidebar
// Incluye: tema dual (claro/oscuro), mascota Quesi-Cat
// interactiva, y transiciones Framer Motion entre módulos.
// =========================================================

import { useState, useEffect, createContext, useContext, Suspense } from 'react'
import { useNavigate, useLocation, Outlet } from 'react-router-dom'
import { motion } from 'framer-motion'
import ConnectionStatus from '../components/ConnectionStatus'
import { getStoredUser, logout } from '../services/auth'
import QuesiCat from '../components/QuesiCat'
import { useQuesiCatStore, type QuesiCatRouteMode } from '../stores/quesiCatStore'
import { useThemeStore } from '../stores/themeStore'
import useQuesiCatAlerts from '../hooks/useQuesiCatAlerts'
import CommandPalette, { type PaletteNav } from '../components/CommandPalette'
import ShortcutsHelp from '../components/ShortcutsHelp'
import { GO_KEYS } from '../utils/shortcuts'
import NotificationBell from '../components/NotificationBell'
import MaintenanceBanner from '../components/MaintenanceBanner'
import { useChatStore } from '../stores/chatStore'
import { useCatPrefs } from '../stores/catPrefsStore'
import WelcomeTour from '../components/cat/WelcomeTour'
import { prefetchPages } from '../lazyPages'
import CatEasterEgg from '../components/cat/CatEasterEgg'

/** ¿El foco está en un campo donde se escribe? Ahí los atajos no se activan */
function isTyping(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null
  if (!t) return false
  const tag = t.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable
}

const EXTRA_KEYWORDS: Record<string, string> = {
  '/panel': 'inicio dashboard resumen', '/monitoring': 'alertas graficas metricas',
  '/processes': 'pm2 servicios', '/power': 'apagar encender wake', '/settings': 'ajustes usuarios seguridad copias espacio',
  '/web': 'sitios paginas php', '/databases': 'sql postgres mysql', '/bots': 'discord', '/juegos': 'proximamente', '/novedades': 'cambios changelog actualizaciones mejoras', '/estadisticas': 'calendario uptime consumo ranking disco luz electricidad', '/comunidad': 'chat mensajes amigos pedir mods plugins solicitudes', '/modos': 'mantenimiento ahorro noche nocturno horario apagar encender temperatura', '/equipo': 'velocidad internet speedtest discos smart actualizaciones apt puertos router',
}

// ── Definición de los módulos de navegación ──────────────
const MOBILE_QUERY = '(max-width: 860px)'

// Grupos del menú: lo general arriba, luego juegos, servicios y sistema
type NavGroup = 'main' | 'games' | 'services' | 'system'
const NAV_GROUPS: Array<{ id: NavGroup; label: string | null }> = [
  { id: 'main', label: null },
  { id: 'games', label: 'Juegos y voz' },
  { id: 'services', label: 'Servicios' },
  { id: 'system', label: 'Sistema' },
]

const NAV_ITEMS: Array<{
  id: string; label: string; path: string; catMode: QuesiCatRouteMode; available: boolean
  adminOnly?: boolean; group: NavGroup; hue?: string; icon: React.ReactNode
}> = [
  {
    id: 'overview', label: 'Overview', path: '/panel',
    catMode: 'neutral', available: true, group: 'main',
    icon: (
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none"
        stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
        <rect x="3" y="3" width="7" height="7" rx="1"/>
        <rect x="14" y="3" width="7" height="7" rx="1"/>
        <rect x="3" y="14" width="7" height="7" rx="1"/>
        <rect x="14" y="14" width="7" height="7" rx="1"/>
      </svg>
    ),
  },
  {
    id: 'monitoring', label: 'Monitoreo', path: '/monitoring',
    catMode: 'neutral', available: true, group: 'main',
    icon: (
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none"
        stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
        <path d="M18 20V10"/><path d="M12 20V4"/><path d="M6 20v-6"/>
      </svg>
    ),
  },
  {
    id: 'stats', label: 'Estadísticas', path: '/estadisticas',
    catMode: 'neutral', available: true, group: 'main',
    icon: (
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none"
        stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="4" width="18" height="17" rx="2"/><path d="M3 9h18"/><path d="M8 2v4M16 2v4"/><path d="M8 14h2M14 14h2M8 17h2"/>
      </svg>
    ),
  },
  {
    id: 'community', label: 'Comunidad', path: '/comunidad',
    catMode: 'neutral', available: true, group: 'main',
    icon: (
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none"
        stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/><path d="M8.5 11h.01M12 11h.01M15.5 11h.01"/>
      </svg>
    ),
  },
  {
    id: 'news', label: 'Novedades', path: '/novedades',
    catMode: 'neutral', available: true, group: 'main',
    icon: (
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none"
        stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 3l1.9 4.6L18.5 9l-4.6 1.9L12 15.5l-1.9-4.6L5.5 9l4.6-1.4z"/><path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z"/>
      </svg>
    ),
  },
  {
    id: 'minecraft', label: 'Minecraft', path: '/minecraft',
    catMode: 'minecraft', available: true, group: 'games', hue: 'var(--hue-minecraft)',
    icon: (
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none"
        stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
        <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/>
        <polyline points="3.29 7 12 12 20.71 7"/>
        <line x1="12" y1="22" x2="12" y2="12"/>
      </svg>
    ),
  },
  {
    id: 'terraria', label: 'Terraria', path: '/terraria',
    catMode: 'terraria', available: true, group: 'games', hue: 'var(--hue-terraria)',
    icon: (
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none"
        stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
        <path d="M12 2v20"/>
        <path d="M5 9l7-7 7 7"/>
        <path d="M4 22h16"/>
        <path d="M8 15l4-4 4 4"/>
      </svg>
    ),
  },
  {
    id: 'teamspeak', label: 'TeamSpeak', path: '/teamspeak',
    catMode: 'teamspeak', available: true, group: 'games', hue: 'var(--hue-teamspeak)',
    icon: (
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none"
        stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 14v-2a9 9 0 0 1 18 0v2"/>
        <path d="M21 15a2 2 0 0 1-2 2h-1v-6h1a2 2 0 0 1 2 2z"/>
        <path d="M3 15a2 2 0 0 0 2 2h1v-6H5a2 2 0 0 0-2 2z"/>
        <path d="M18 17v1a3 3 0 0 1-3 3h-3"/>
      </svg>
    ),
  },
  {
    id: 'games', label: 'Más juegos', path: '/juegos',
    catMode: 'neutral', available: true, group: 'games',
    icon: (
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none"
        stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <rect x="2" y="7" width="20" height="12" rx="5"/>
        <path d="M7 11v4"/><path d="M5 13h4"/>
        <circle cx="16" cy="12" r="0.6"/><circle cx="18" cy="14" r="0.6"/>
      </svg>
    ),
  },
  {
    id: 'bots', label: 'Bots', path: '/bots',
    catMode: 'bots', available: true, group: 'services', hue: 'var(--hue-bots)',
    icon: (
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none"
        stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
        <rect x="3" y="11" width="18" height="10" rx="2"/>
        <circle cx="12" cy="5" r="2"/>
        <path d="M12 7v4"/>
        <line x1="8" y1="16" x2="8" y2="16"/>
        <line x1="16" y1="16" x2="16" y2="16"/>
      </svg>
    ),
  },
  {
    id: 'webhosting', label: 'Web Hosting', path: '/web',
    catMode: 'web', available: true, group: 'services', hue: 'var(--hue-web)', adminOnly: true,
    icon: (
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none"
        stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
        <circle cx="12" cy="12" r="10"/>
        <line x1="2" y1="12" x2="22" y2="12"/>
        <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1 4-10 15.3 15.3 0 0 1 4-10z"/>
      </svg>
    ),
  },
  {
    id: 'databases', label: 'Bases de Datos', path: '/databases',
    catMode: 'database', available: true, group: 'services', hue: 'var(--hue-database)', adminOnly: true,
    icon: (
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none"
        stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
        <ellipse cx="12" cy="5" rx="9" ry="3"/>
        <path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"/>
        <path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/>
      </svg>
    ),
  },
  {
    id: 'processes', label: 'Procesos', path: '/processes',
    catMode: 'neutral', available: true, group: 'system', adminOnly: true,
    icon: (
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none"
        stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
        <polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>
      </svg>
    ),
  },
  {
    id: 'modes', label: 'Modos y horarios', path: '/modos',
    catMode: 'neutral', available: true, group: 'system', adminOnly: true,
    icon: (
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none"
        stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>
      </svg>
    ),
  },
  {
    id: 'host', label: 'Equipo y red', path: '/equipo',
    catMode: 'neutral', available: true, group: 'system', adminOnly: true,
    icon: (
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none"
        stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/><path d="M7 10l2 2 3-4 2 3 3-2"/>
      </svg>
    ),
  },
  {
    id: 'power', label: 'Energía', path: '/power',
    catMode: 'neutral', available: true, group: 'system', adminOnly: true,
    icon: (
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none"
        stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
        <path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/>
      </svg>
    ),
  },
]

// ── Íconos de la barra inferior ───────────────────────────
const BOTTOM_ITEMS = [
  {
    id: 'settings',
    label: 'Configuración',
    path: '/settings',
    icon: (
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none"
        stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
        <circle cx="12" cy="12" r="3"/>
        <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>
      </svg>
    ),
    available: true,
  },
]

interface DashboardLayoutProps {
  children: React.ReactNode
}

function DashboardShell({ children }: DashboardLayoutProps) {
  const navigate  = useNavigate()
  const location  = useLocation()

  const [collapsedPref, setCollapsed] = useState(false)
  // En pantallas chicas el menú es un cajón que se abre con ☰
  const [isMobile, setIsMobile] = useState(() => window.matchMedia(MOBILE_QUERY).matches)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const collapsed = isMobile ? false : collapsedPref
  const storedUser = getStoredUser() as { username?: string; role?: string } | null
  const isAdminUser = storedUser?.role === 'admin'

  // Tema global
  const theme = useThemeStore((s) => s.theme)
  const toggleTheme = useThemeStore((s) => s.toggle)

  // Mascota: modo según ruta activa
  const setRouteMode = useQuesiCatStore((s) => s.setRouteMode)

  // Monitoreo global del Quesi-Cat (conecta alertas PM2/bots)
  useQuesiCatAlerts()
  const loadCat = useCatPrefs((s) => s.load)
  useEffect(() => { void loadCat() }, [loadCat])

  // ── Paleta (Ctrl+K) y atajos de teclado ─────────────────
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const paletteNav: PaletteNav[] = [...NAV_ITEMS, ...BOTTOM_ITEMS.map(b => ({ ...b, adminOnly: false }))]
    .filter(i => !('available' in i) || i.available)
    .map(i => ({ label: i.label, path: i.path, adminOnly: 'adminOnly' in i ? !!i.adminOnly : false, keywords: EXTRA_KEYWORDS[i.path] }))

  useEffect(() => {
    let gAt = 0
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault(); setHelpOpen(false); setPaletteOpen(o => !o); return
      }
      if (e.ctrlKey || e.metaKey || e.altKey || isTyping(e)) return
      if (document.querySelector('[aria-modal="true"]')) return
      if (e.key === '/') { e.preventDefault(); setPaletteOpen(true); return }
      if (e.key === '?') { e.preventDefault(); setHelpOpen(true); return }
      const k = e.key.toLowerCase()
      if (k === 'g') { gAt = Date.now(); return }
      if (gAt && Date.now() - gAt < 1200) {
        gAt = 0
        const hit = GO_KEYS.find(g => g.key === k && (!g.adminOnly || isAdminUser))
        if (hit) { e.preventDefault(); navigate(hit.path) }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [navigate, isAdminUser])

  useEffect(() => {
    const mq = window.matchMedia(MOBILE_QUERY)
    const onChange = () => setIsMobile(mq.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  // Cerrar el cajón al navegar o con Escape; sin scroll del fondo mientras está abierto
  useEffect(() => { setDrawerOpen(false) }, [location.pathname])
  useEffect(() => {
    if (!drawerOpen) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setDrawerOpen(false) }
    document.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
    }
  }, [drawerOpen])

  // ── Sincronizar el modo del gato con la ruta ────────────
  useEffect(() => {
    const current = NAV_ITEMS.find(
      (item) =>
        location.pathname === item.path ||
        (item.path !== '/' && location.pathname.startsWith(item.path)),
    )
    if (current?.available) setRouteMode(current.catMode)
  }, [location.pathname, setRouteMode])

  // ── Cerrar sesión ───────────────────────────────────────
  // Contador de mensajes nuevos del chat
  const chatUnread = useChatStore((s) => s.unread)
  const refreshChat = useChatStore((s) => s.refresh)
  useEffect(() => {
    if (Date.now() - useChatStore.getState().loadedAt > 30_000) void refreshChat()
    const t = setInterval(() => { if (!document.hidden) void refreshChat() }, 60_000)
    return () => clearInterval(t)
  }, [refreshChat])

  const handleLogout = () => {
    logout()
    navigate('/login')
  }

  const handleNav = (item: typeof NAV_ITEMS[0]) => {
    if (item.available) navigate(item.path)
  }

  return (
    <div className={`dashboard-root ${collapsed ? 'sidebar-collapsed' : ''} ${drawerOpen ? 'drawer-open' : ''}`}>

      {/* ── Barra superior (solo celular) ──────────────── */}
      <header className="mobile-topbar">
        <button
          className="mobile-menu-btn"
          onClick={() => setDrawerOpen(true)}
          aria-label="Abrir menú"
          aria-expanded={drawerOpen}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/>
          </svg>
        </button>
        <span className="mobile-topbar-title font-display">
          {NAV_ITEMS.find(i => location.pathname === i.path || location.pathname.startsWith(i.path + '/'))?.label
            ?? BOTTOM_ITEMS.find(i => location.pathname === i.path)?.label
            ?? 'Quesito Hosting'}
        </span>
        {isMobile && <NotificationBell compact />}
        <button className="mobile-search-btn" onClick={() => setPaletteOpen(true)} aria-label="Buscar y hacer">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
            <circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" />
          </svg>
        </button>
      </header>
      {drawerOpen && <div className="sidebar-backdrop" onClick={() => setDrawerOpen(false)} />}

      {/* ── Sidebar ────────────────────────────────────── */}
      <aside className="sidebar" aria-hidden={isMobile && !drawerOpen ? true : undefined}>
        <div className="sidebar-header">
          {!collapsed && (
            <div className="sidebar-brand">
              <div className="sidebar-brand-icon">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none"
                  stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                  <path d="M14 4 L18 8 C20 10 22 12 22 16 C22 19 20 21 17 21 L7 21 C4 21 2 19 2 16 C2 12 4 10 6 8 L10 4 L12 6 L14 4 Z" />
                </svg>
              </div>
              <span className="sidebar-brand-name font-display">Quesito Hosting</span>
            </div>
          )}
          <button
            className="sidebar-collapse-btn"
            onClick={() => (isMobile ? setDrawerOpen(false) : setCollapsed(!collapsed))}
            aria-label={isMobile ? 'Cerrar menú' : collapsed ? 'Expandir sidebar' : 'Colapsar sidebar'}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none"
              stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              {collapsed
                ? <polyline points="9 18 15 12 9 6"/>
                : <polyline points="15 18 9 12 15 6"/>
              }
            </svg>
          </button>
        </div>

        {/* Mascota Quesi-Cat — estado según ruta */}
        {!collapsed && (
          <motion.div
            className="sidebar-cat"
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ type: 'spring', stiffness: 200, damping: 20 }}
          >
            <QuesiCat />
          </motion.div>
        )}

        <button
          className={`sidebar-search ${collapsed ? 'sidebar-search--collapsed' : ''}`}
          onClick={() => setPaletteOpen(true)}
          title="Buscar y hacer (Ctrl+K)"
          aria-label="Buscar y hacer (Ctrl+K)"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
            <circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" />
          </svg>
          {!collapsed && <span>Buscar…</span>}
          {!collapsed && <kbd>Ctrl K</kbd>}
        </button>

        <nav className="sidebar-nav" aria-label="Secciones">
          {NAV_GROUPS.map(group => {
            const items = NAV_ITEMS.filter(item => item.group === group.id && (!item.adminOnly || isAdminUser))
            if (!items.length) return null
            return (
              <div key={group.id} className="sidebar-group">
                {group.label && (collapsed
                  ? <span className="sidebar-group-sep" aria-hidden="true" />
                  : <span className="sidebar-group-label">{group.label}</span>)}
                {items.map(item => {
                  const active = location.pathname === item.path || location.pathname.startsWith(item.path + '/')
                  return (
                    <button
                      key={item.id}
                      className={`sidebar-item ${active ? 'active' : ''} ${!item.available ? 'disabled' : ''}`}
                      style={item.hue ? ({ '--item-hue': item.hue } as React.CSSProperties) : undefined}
                      onClick={() => handleNav(item)}
                      title={collapsed ? item.label : undefined}
                      aria-label={item.label}
                      aria-current={active ? 'page' : undefined}
                    >
                      <span className="sidebar-item-icon">{item.icon}</span>
                      {!collapsed && <span className="sidebar-item-label">{item.label}</span>}
                      {!collapsed && !item.available && <span className="sidebar-item-soon">Pronto</span>}
                      {item.id === 'community' && chatUnread > 0 && !active && (
                        <span className={collapsed ? 'sidebar-dot' : 'sidebar-badge'} aria-label={`${chatUnread} mensajes nuevos`}>{collapsed ? '' : chatUnread > 99 ? '99+' : chatUnread}</span>
                      )}
                    </button>
                  )
                })}
              </div>
            )
          })}
        </nav>

        <div className="sidebar-footer">
          <div className={`sidebar-user ${collapsed ? 'sidebar-user--collapsed' : ''}`}>
            {!collapsed && (
              <div className="sidebar-user-info">
                <span className="sidebar-user-avatar">
                  <span aria-hidden="true">{(storedUser?.username ?? '?').slice(0, 1).toUpperCase()}</span>
                  <ConnectionStatus dot />
                </span>
                <span className="sidebar-user-text">
                  <b>{storedUser?.username ?? 'Usuario'}</b>
                  <small>{isAdminUser ? 'Administrador' : 'Amigo'}</small>
                </span>
              </div>
            )}
            {collapsed && <ConnectionStatus dot />}
            <div className="sidebar-user-actions">
              {!isMobile && <NotificationBell />}
              {BOTTOM_ITEMS.map(item => (
                <button
                  key={item.id}
                  className={`sidebar-icon-btn ${location.pathname === item.path ? 'active' : ''}`}
                  onClick={() => navigate(item.path)}
                  title={item.label}
                  aria-label={item.label}
                >
                  {item.icon}
                </button>
              ))}
              <button
                className="sidebar-icon-btn sidebar-icon-btn--theme"
                onClick={toggleTheme}
                title={theme === 'dark' ? 'Modo claro' : 'Modo oscuro'}
                aria-label={theme === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
              >
                {theme === 'dark' ? (
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                    <circle cx="12" cy="12" r="4"/>
                    <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>
                  </svg>
                ) : (
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                    <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>
                  </svg>
                )}
              </button>
              <button
                className="sidebar-icon-btn sidebar-icon-btn--logout"
                onClick={handleLogout}
                title="Cerrar sesión"
                aria-label="Cerrar sesión"
              >
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                  <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>
                  <polyline points="16 17 21 12 16 7"/>
                  <line x1="21" y1="12" x2="9" y2="12"/>
                </svg>
              </button>
            </div>
          </div>
        </div>
      </aside>

      {/* ── Contenido principal con transición de entrada ── */}
      <main className="dashboard-main">
        <MaintenanceBanner />
        <WelcomeTour />
        <CatEasterEgg />
        {/* Solo el contenido cambia entre secciones, con un fundido corto */}
        <div key={location.pathname} className="page-enter">{children}</div>
      </main>

      {paletteOpen && <CommandPalette
        onClose={() => setPaletteOpen(false)}
        nav={paletteNav}
        isAdmin={isAdminUser}
        onLogout={handleLogout}
        onShortcuts={() => setHelpOpen(true)}
      />}
      {helpOpen && <ShortcutsHelp onClose={() => setHelpOpen(false)} isAdmin={isAdminUser} />}

    </div>
  )
}

// ── Layout fijo ─────────────────────────────────────────
// La barra lateral, Quesi-Cat, la campanita y la conexión en vivo
// se montan UNA vez; al cambiar de sección solo cambia el contenido.
// Las páginas siguen envolviéndose en <DashboardLayout>: dentro del
// layout fijo eso no hace nada (no se arma todo de nuevo).
const InShell = createContext(false)

export function PersistentLayout() {
  useEffect(() => { prefetchPages(getStoredUser()?.role === 'admin') }, [])
  return (
    <InShell.Provider value={true}>
      <DashboardShell>
        <Suspense fallback={<div className="page-loading" role="status" aria-label="Cargando" />}>
          <Outlet />
        </Suspense>
      </DashboardShell>
    </InShell.Provider>
  )
}

export default function DashboardLayout({ children }: DashboardLayoutProps) {
  const inShell = useContext(InShell)
  return inShell ? <>{children}</> : <DashboardShell>{children}</DashboardShell>
}
