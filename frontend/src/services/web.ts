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
  deploy_webhook?: boolean
  deploy_branch?: string | null
  build_command?: string | null
  publish_dir?: string | null
}

export interface WebDeploy {
  id: number; started_at: string; finished_at: string | null
  trigger: 'push' | 'manual'; by_user: string | null
  commit: string | null; message: string | null; status: 'running' | 'ok' | 'error'
}
export interface WebDeployStatus {
  git: boolean
  head: { branch: string | null; commit: string | null; message: string | null; remote: string | null }
  webhook: boolean; path: string
  branch: string | null; buildCommand: string | null; publishDir: string | null; buildEnvNames?: string[]
  running: boolean; deploys: WebDeploy[]
}

export const getPhpVersions = () =>
  api.get<{ versions: string[] }>('/api/web/php-versions').then(r => r.data.versions)
export const setSitePhp = (id: number, enabled: boolean, version: string | null) =>
  api.put<{ success: boolean; site: WebSite }>(`/api/web/${id}/php`, { enabled, version }).then(r => r.data.site)
export const getDeploy = (id: number) =>
  api.get<WebDeployStatus>(`/api/web/${id}/deploy`).then(r => r.data)
export const saveDeploy = (id: number, body: { branch?: string | null; buildCommand?: string | null; publishDir?: string | null; token?: string | null; buildEnv?: string }) =>
  api.put(`/api/web/${id}/deploy`, body).then(r => r.data)
export const deployNow = (id: number) =>
  api.post<{ success: boolean; state: 'started' | 'queued' }>(`/api/web/${id}/deploy`, {}).then(r => r.data)
export const getDeployOutput = (id: number, did: number) =>
  api.get<{ output: string }>(`/api/web/${id}/deploys/${did}`).then(r => r.data.output)
export const enableDeployHook = (id: number) =>
  api.post<{ success: boolean; path: string; secret: string }>(`/api/web/${id}/deploy/webhook`, {}).then(r => r.data)
export const disableDeployHook = (id: number) =>
  api.delete(`/api/web/${id}/deploy/webhook`).then(r => r.data)

export interface WebTemplate { id: string; name: string; php: boolean; description: string }

export const listSites = () =>
  api.get<{ sites: WebSite[] }>('/api/web').then(r => r.data.sites)

export const getWebInfo = () =>
  api.get<{ sites: WebSite[]; domain: string; subdomains: boolean }>('/api/web').then(r => r.data)

export const createSite = (body: { name?: string; subdomain?: string; phpEnabled?: boolean; phpVersion?: string; ssl?: boolean; template?: string; repo?: string; repoToken?: string }) =>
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
