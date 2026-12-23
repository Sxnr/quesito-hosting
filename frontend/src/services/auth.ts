// =========================================================
// AUTH SERVICE — Llamadas de autenticación al backend
// =========================================================

import { api } from './api'

interface LoginResponse {
  token: string
  user: {
    id:       number
    username: string
    role:     'admin' | 'viewer'
  }
}

// Con verificación en dos pasos, el login devuelve un desafío en vez de sesión
export type LoginResult = { kind: 'ok'; data: LoginResponse } | { kind: '2fa'; challenge: string }

const saveSession = (data: LoginResponse) => {
  sessionStorage.setItem('token', data.token)
  sessionStorage.setItem('user', JSON.stringify(data.user))
}

export const login = async (username: string, password: string): Promise<LoginResult> => {
  const { data } = await api.post<LoginResponse & { need2fa?: boolean; challenge?: string }>('/api/auth/login', {
    username,
    password,
  })
  if (data.need2fa && data.challenge) return { kind: '2fa', challenge: data.challenge }
  saveSession(data)
  return { kind: 'ok', data }
}

// Segundo paso: código de 6 dígitos de la app o un código de recuperación
export const verify2fa = async (challenge: string, code: string): Promise<LoginResponse> => {
  const { data } = await api.post<LoginResponse>('/api/auth/2fa', { challenge, code })
  saveSession(data)
  return data
}

// Elimina la sesión localmente
export const logout = () => {
  // Cierra la sesión también en el servidor (si falla, igual se sale)
  if (sessionStorage.getItem('token')) void api.post('/api/auth/logout').catch(() => {})
  sessionStorage.removeItem('token')
  sessionStorage.removeItem('user')
}

// Devuelve el usuario guardado en sesión
export const getStoredUser = () => {
  const raw = sessionStorage.getItem('user')
  return raw ? JSON.parse(raw) : null
}