// Define todas las rutas con guard de autenticación real
import { Routes, Route, Navigate } from 'react-router-dom'
import LoginPage      from './pages/LoginPage'
import { getStoredUser } from './services/auth'
import LandingPage    from './pages/LandingPage'
import DashboardPage  from './pages/DashboardPage'
import ProcessesPage  from './pages/ProcessesPage'
import SettingsPage from './pages/SettingsPage'
import MinecraftPage from './pages/MinecraftPage'
import MinecraftDetailPage from './pages/MinecraftDetailPage'
import BotsPage from './pages/BotsPage'
import BotsDetailPage from './pages/BotsDetailPage'
import TerrariaPage from './pages/TerrariaPage'
import TeamSpeakPage from './pages/TeamSpeakPage'
import MonitoringPage from './pages/MonitoringPage'
import PowerPage from './pages/PowerPage'
import DatabasesPage from './pages/DatabasesPage'
import WebPage from './pages/WebPage'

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

      <Route path="/monitoring" element={
        <PrivateRoute><MonitoringPage /></PrivateRoute>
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
  )
}
