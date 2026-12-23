// Define todas las rutas con guard de autenticación real
import { lazy, Suspense } from 'react'
import { Routes, Route, Navigate } from 'react-router-dom'
import { getStoredUser } from './services/auth'

// Cada página se descarga recién cuando se abre (el primer
// archivo queda chico y la landing carga al tiro)
const LoginPage           = lazy(() => import('./pages/LoginPage'))
const LandingPage         = lazy(() => import('./pages/LandingPage'))
const DashboardPage       = lazy(() => import('./pages/DashboardPage'))
const ProcessesPage       = lazy(() => import('./pages/ProcessesPage'))
const SettingsPage        = lazy(() => import('./pages/SettingsPage'))
const MinecraftPage       = lazy(() => import('./pages/MinecraftPage'))
const MinecraftDetailPage = lazy(() => import('./pages/MinecraftDetailPage'))
const BotsPage            = lazy(() => import('./pages/BotsPage'))
const BotsDetailPage      = lazy(() => import('./pages/BotsDetailPage'))
const TerrariaPage        = lazy(() => import('./pages/TerrariaPage'))
const TeamSpeakPage       = lazy(() => import('./pages/TeamSpeakPage'))
const GamesPage           = lazy(() => import('./pages/GamesPage'))
const MonitoringPage      = lazy(() => import('./pages/MonitoringPage'))
const NewsPage            = lazy(() => import('./pages/NewsPage'))
const StatsPage           = lazy(() => import('./pages/StatsPage'))
const HostPage            = lazy(() => import('./pages/HostPage'))
const ModesPage           = lazy(() => import('./pages/ModesPage'))
const CommunityPage       = lazy(() => import('./pages/CommunityPage'))
const PowerPage           = lazy(() => import('./pages/PowerPage'))
const DatabasesPage       = lazy(() => import('./pages/DatabasesPage'))
const WebPage             = lazy(() => import('./pages/WebPage'))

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

      {/* Panel (exige iniciar sesión) */}
      <Route path="/panel" element={
        <PrivateRoute><DashboardPage /></PrivateRoute>
      } />

      {/* Nueva ruta de procesos */}
      <Route path="/processes" element={
        <AdminRoute><ProcessesPage /></AdminRoute>
      } />

      <Route path="/minecraft" element={
        <PrivateRoute><MinecraftPage /></PrivateRoute>
      } />
      <Route path="/minecraft/:id" element={
        <PrivateRoute><MinecraftDetailPage /></PrivateRoute>
      } />

      <Route path="/bots" element={
        <PrivateRoute><BotsPage /></PrivateRoute>
      } />
      <Route path="/bots/:id" element={
        <PrivateRoute><BotsDetailPage /></PrivateRoute>
      } />

      <Route path="/terraria" element={
        <PrivateRoute><TerrariaPage /></PrivateRoute>
      } />
      <Route path="/teamspeak" element={
        <PrivateRoute><TeamSpeakPage /></PrivateRoute>
      } />

      <Route path="/juegos" element={
        <PrivateRoute><GamesPage /></PrivateRoute>
      } />

      <Route path="/monitoring" element={
        <PrivateRoute><MonitoringPage /></PrivateRoute>
      } />

      <Route path="/estadisticas" element={
        <PrivateRoute><StatsPage /></PrivateRoute>
      } />

      <Route path="/novedades" element={
        <PrivateRoute><NewsPage /></PrivateRoute>
      } />

      <Route path="/comunidad" element={
        <PrivateRoute><CommunityPage /></PrivateRoute>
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
        <PrivateRoute><SettingsPage /></PrivateRoute>
      } />

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </Suspense>
  )
}
