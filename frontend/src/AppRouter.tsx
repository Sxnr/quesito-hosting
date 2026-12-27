// Define todas las rutas con guard de autenticación real
import { Suspense } from 'react'
import { Routes, Route, Navigate } from 'react-router-dom'
import { getStoredUser } from './services/auth'
import { PersistentLayout } from './layouts/DashboardLayout'
import { pages } from './lazyPages'

// Cada página se descarga recién cuando se abre (el primer
// archivo queda chico y la landing carga al tiro)
const LoginPage = pages.Login
const LandingPage = pages.Landing
const DashboardPage = pages.Dashboard
const ProcessesPage = pages.Processes
const SettingsPage = pages.Settings
const MinecraftPage = pages.Minecraft
const MinecraftDetailPage = pages.MinecraftDetail
const BotsPage = pages.Bots
const BotsDetailPage = pages.BotsDetail
const TerrariaPage = pages.Terraria
const TeamSpeakPage = pages.TeamSpeak
const GamesPage = pages.Games
const MonitoringPage = pages.Monitoring
const NewsPage = pages.News
const StatsPage = pages.Stats
const HostPage = pages.Host
const ModesPage = pages.Modes
const CommunityPage = pages.Community
const PowerPage = pages.Power
const DatabasesPage = pages.Databases
const WebPage = pages.Web

// Mientras baja la página: fondo del tema, sin parpadeo de contenido
function PageLoading() {
  return <div className="page-loading" role="status" aria-label="Cargando" />
}

// Verifica si hay token válido en sesión
function PrivateRoute({ children }: { children: React.ReactNode }) {
  const token = sessionStorage.getItem('token')
  return token ? <>{children}</> : <Navigate to="/login" replace />
}

// Páginas solo para admin (procesos, energía, web, bases de datos)
function AdminRoute({ children }: { children: React.ReactNode }) {
  if (!sessionStorage.getItem('token')) return <Navigate to="/login" replace />
  return getStoredUser()?.role === 'admin' ? <>{children}</> : <Navigate to="/panel" replace />
}

export default function AppRouter() {
  return (
    <Suspense fallback={<PageLoading />}>
    <Routes>
      <Route path="/login" element={<LoginPage />} />

      {/* Página pública de presentación */}
      <Route path="/" element={<LandingPage />} />

      {/* Panel: el layout queda fijo y solo cambia la página */}
      <Route element={<PrivateRoute><PersistentLayout /></PrivateRoute>}>
      {/* Panel (exige iniciar sesión) */}
      <Route path="/panel" element={
        <DashboardPage />
      } />

      {/* Nueva ruta de procesos */}
      <Route path="/processes" element={
        <AdminRoute><ProcessesPage /></AdminRoute>
      } />

      <Route path="/minecraft" element={
        <MinecraftPage />
      } />
      <Route path="/minecraft/:id" element={
        <MinecraftDetailPage />
      } />

      <Route path="/bots" element={
        <BotsPage />
      } />
      <Route path="/bots/:id" element={
        <BotsDetailPage />
      } />

      <Route path="/terraria" element={
        <TerrariaPage />
      } />
      <Route path="/teamspeak" element={
        <TeamSpeakPage />
      } />

      <Route path="/juegos" element={
        <GamesPage />
      } />

      <Route path="/monitoring" element={
        <MonitoringPage />
      } />

      <Route path="/estadisticas" element={
        <StatsPage />
      } />

      <Route path="/novedades" element={
        <NewsPage />
      } />

      <Route path="/comunidad" element={
        <CommunityPage />
      } />

      <Route path="/modos" element={
        <AdminRoute><ModesPage /></AdminRoute>
      } />

      <Route path="/equipo" element={
        <AdminRoute><HostPage /></AdminRoute>
      } />

      <Route path="/power" element={
        <AdminRoute><PowerPage /></AdminRoute>
      } />

      <Route path="/databases" element={
        <AdminRoute><DatabasesPage /></AdminRoute>
      } />

      <Route path="/web" element={
        <AdminRoute><WebPage /></AdminRoute>
      } />

      <Route path="/settings" element={
        <SettingsPage />
      } />

      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </Suspense>
  )
}
