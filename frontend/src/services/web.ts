// =========================================================
// WEB SERVICE — Llamadas al módulo de Web Hosting
// =========================================================

import { api } from './api'

export interface WebSite {
  id: number
  name: string
  root_dir: string
  php_enabled: boolean
  php_version: string | null
  fpm_port: number | null
  ssl: boolean
  ssl_expires?: string | null
  subdomain?: string | null
  status: string
  git?: boolean
  created_by: number | null
}

export interface WebTemplate { id: string; name: string; php: boolean; description: string }

export const listSites = () =>
  api.get<{ sites: WebSite[] }>('/api/web').then(r => r.data.sites)

export const getWebInfo = () =>
  api.get<{ sites: WebSite[]; domain: string; subdomains: boolean }>('/api/web').then(r => r.data)

export const createSite = (body: { name?: string; subdomain?: string; phpEnabled?: boolean; phpVersion?: string; ssl?: boolean; template?: string; repo?: string }) =>
  api.post('/api/web', body, { timeout: 150_000 }).then(r => r.data)

export const deleteSite = (id: number) =>
  api.delete(`/api/web/${id}`).then(r => r.data)

export const startSite = (id: number) =>
  api.post(`/api/web/${id}/start`).then(r => r.data)

export const stopSite = (id: number) =>
  api.post(`/api/web/${id}/stop`).then(r => r.data)

export const enableSsl = (id: number) =>
  api.post<{ success: boolean; expires: string | null }>(`/api/web/${id}/ssl`, {}, { timeout: 320_000 }).then(r => r.data)

export const disableSsl = (id: number) =>
  api.delete(`/api/web/${id}/ssl`).then(r => r.data)

export const listWebTemplates = () =>
  api.get<{ templates: WebTemplate[] }>('/api/web/templates').then(r => r.data.templates)

export const gitPullSite = (id: number) =>
  api.post<{ success: boolean; output: string }>(`/api/web/${id}/git-pull`, {}, { timeout: 150_000 }).then(r => r.data)
