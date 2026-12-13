// =========================================================
// API SERVICE — Cliente HTTP centralizado
// Todas las llamadas al backend pasan por aquí
// =========================================================

import axios from 'axios'

// URL base del backend — en desarrollo apunta a localhost
const BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:3001'

// Extrae un mensaje de error legible a partir de cualquier error (axios, fetch o genérico)
export function getApiError(err: unknown, fallback = 'Error inesperado'): string {
  if (typeof err === 'object' && err !== null) {
    const e = err as { response?: { data?: { message?: unknown } }; message?: unknown }
    const msg = e.response?.data?.message ?? e.message
    if (typeof msg === 'string' && msg.trim()) return msg
  }
  if (err instanceof Error && err.message) return err.message
  return fallback
}

// Instancia de axios con configuración base
export const api = axios.create({
  baseURL: BASE_URL,
  headers: { 'Content-Type': 'application/json' },
})

// ── Interceptor de requests ───────────────────────────────
// Agrega el token JWT automáticamente a cada request
api.interceptors.request.use((config) => {
  const token = sessionStorage.getItem('token')
  if (token) {
    config.headers.Authorization = `Bearer ${token}`
  }
  return config
})

// ── Interceptor de responses ──────────────────────────────
// Si el backend devuelve 401, limpia la sesión y redirige al login
api.interceptors.response.use(
  (response) => response,
  (error) => {
    // Las rutas de login y las que piden confirmar la contraseña devuelven 401
    // por un dato mal escrito: ahí se muestra el error, sin cerrar la sesión.
    const url: string = error.config?.url ?? ''
    const isCredentialCheck = /^\/api\/(auth\/|settings\/(2fa|password))/.test(url)
    if (error.response?.status === 401 && !isCredentialCheck) {
      sessionStorage.removeItem('token')
      sessionStorage.removeItem('user')
      // Redirige al login sin usar React Router (funciona desde cualquier contexto)
      window.location.href = '/login'
    }
    return Promise.reject(error)
  }
)