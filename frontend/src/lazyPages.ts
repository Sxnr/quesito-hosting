// =========================================================
// Páginas que se descargan por partes, con precarga.
// Si la página ya se bajó (precarga en segundo plano o visita
// anterior) se dibuja al tiro, sin pasar por "cargando": React
// espera ~300 ms antes de mostrar lo que estuvo en "cargando".
// =========================================================

import { createElement, lazy, type ComponentType } from 'react'

type Loader = () => Promise<{ default: ComponentType }>
export interface LazyPage { (): ReturnType<typeof createElement>; preload: () => Promise<unknown> }

function lazyPage(load: Loader): LazyPage {
  let ready: ComponentType | null = null
  let pending: Promise<{ default: ComponentType }> | null = null
  const preload = () => (pending ??= load().then((m) => { ready = m.default; return m }).catch((e) => { pending = null; throw e }))
  const Lazy = lazy(preload)
  const Page = (() => createElement(ready ?? Lazy)) as LazyPage
  Page.preload = preload
  return Page
}

export const pages = {
  Login: lazyPage(() => import('./pages/LoginPage')),
  Landing: lazyPage(() => import('./pages/LandingPage')),
  Dashboard: lazyPage(() => import('./pages/DashboardPage')),
  Processes: lazyPage(() => import('./pages/ProcessesPage')),
  Settings: lazyPage(() => import('./pages/SettingsPage')),
  Minecraft: lazyPage(() => import('./pages/MinecraftPage')),
  MinecraftDetail: lazyPage(() => import('./pages/MinecraftDetailPage')),
  Bots: lazyPage(() => import('./pages/BotsPage')),
  BotsDetail: lazyPage(() => import('./pages/BotsDetailPage')),
  Terraria: lazyPage(() => import('./pages/TerrariaPage')),
  TeamSpeak: lazyPage(() => import('./pages/TeamSpeakPage')),
  Games: lazyPage(() => import('./pages/GamesPage')),
  Monitoring: lazyPage(() => import('./pages/MonitoringPage')),
  News: lazyPage(() => import('./pages/NewsPage')),
  Stats: lazyPage(() => import('./pages/StatsPage')),
  Host: lazyPage(() => import('./pages/HostPage')),
  Modes: lazyPage(() => import('./pages/ModesPage')),
  Community: lazyPage(() => import('./pages/CommunityPage')),
  Power: lazyPage(() => import('./pages/PowerPage')),
  Databases: lazyPage(() => import('./pages/DatabasesPage')),
  Web: lazyPage(() => import('./pages/WebPage')),
}

const FOR_ALL: Array<keyof typeof pages> = ['Dashboard', 'Minecraft', 'MinecraftDetail', 'Bots', 'BotsDetail', 'Terraria', 'TeamSpeak', 'Monitoring', 'Stats', 'Community', 'News', 'Games', 'Settings']
const FOR_ADMIN: Array<keyof typeof pages> = ['Processes', 'Host', 'Modes', 'Power', 'Databases', 'Web']

let started = false
/** Baja las demás secciones cuando el navegador está libre, de a una */
export function prefetchPages(isAdmin: boolean) {
  if (started) return
  started = true
  const queue = [...FOR_ALL, ...(isAdmin ? FOR_ADMIN : [])]
  const idle = (cb: () => void) =>
    'requestIdleCallback' in window ? window.requestIdleCallback(cb, { timeout: 2000 }) : setTimeout(cb, 300)
  const next = () => {
    const k = queue.shift()
    if (k) idle(() => { pages[k].preload().catch(() => {}).finally(next) })
  }
  idle(next)
}
