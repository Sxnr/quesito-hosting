// =========================================================
// BOTS SERVICE — cliente API del módulo de Bots
// =========================================================

import { api } from './api'
import type { Access } from '../utils/access'

export type BotSource = 'upload' | 'git' | 'template'

export interface BotTemplate {
  id: string
  name: string
  runtime: 'node' | 'python'
  runCommand: string
  description: string
  env: string[]
}

export interface Bot {
  id: number
  name: string
  source: BotSource
  repo?: string
  branch?: string
  subdir?: string
  template?: string
  runCommand: string
  autostart: boolean
  createdAt: string
  status?: 'offline' | 'starting' | 'online' | 'stopping' | 'crashed' | 'installing'
  startedAt?: string | null
  pid?: number | null
  access?: Access
  memoryMb?: number | null
  runtimeKind?: string | null
  memoryLimitMb?: number
}

function buildQuery(params: Record<string, string | number | boolean>) {
  const usp = new URLSearchParams()
  Object.entries(params).forEach(([k, v]) => usp.set(k, String(v)))
  return usp.toString()
}

export const botsService = {
  async list(): Promise<Bot[]> {
    const { data } = await api.get('/api/bots')
    return Array.isArray(data?.bots) ? data.bots : []
  },

  async get(id: number): Promise<Bot> {
    const { data } = await api.get(`/api/bots/${id}`)
    return data
  },

  async templates(): Promise<BotTemplate[]> {
    const { data } = await api.get('/api/bots/templates')
    return Array.isArray(data?.templates) ? data.templates : []
  },

  async create(payload: {
    name: string
    source: BotSource
    repo?: string
    subdir?: string
    template?: string
    runCommand?: string
    env?: Record<string, string>
    autostart?: boolean
  }): Promise<Bot> {
    const { data } = await api.post('/api/bots', payload)
    return data.bot
  },

  async delete(id: number): Promise<void> {
    await api.delete(`/api/bots/${id}`)
  },

  async start(id: number): Promise<void> {
    await api.post(`/api/bots/${id}/start`)
  },

  async stop(id: number): Promise<void> {
    await api.post(`/api/bots/${id}/stop`)
  },

  async restart(id: number): Promise<void> {
    await api.post(`/api/bots/${id}/restart`)
  },

  async pull(id: number): Promise<void> {
    await api.post(`/api/bots/${id}/pull`)
  },

  async forcePull(id: number): Promise<void> {
    await api.post(`/api/bots/${id}/pull/force`)
  },

  async install(id: number): Promise<void> {
    await api.post(`/api/bots/${id}/install`)
  },

  async rebuild(id: number): Promise<void> {
    await api.post(`/api/bots/${id}/rebuild`)
  },

  async restartInstall(id: number): Promise<void> {
    await api.post(`/api/bots/${id}/restart-install`)
  },

  async redeploy(id: number): Promise<void> {
    await api.post(`/api/bots/${id}/redeploy`)
  },

  async updateEnv(id: number, content: string): Promise<void> {
    await api.put(`/api/bots/${id}/env`, { content })
  },

  async getEnvRaw(id: number): Promise<string> {
    const { data } = await api.get(`/api/bots/${id}/env`)
    return typeof data?.content === 'string' ? data.content : ''
  },

  async sendCommand(id: number, command: string): Promise<void> {
    await api.post(`/api/bots/${id}/command`, { command })
  },

  async console(id: number): Promise<string[]> {
    const { data } = await api.get(`/api/bots/${id}/console`)
    return data.lines
  },

  async clearConsole(id: number): Promise<void> {
    await api.post(`/api/bots/${id}/console/clear`)
  },

  async listFiles(id: number, dir = ''): Promise<{
    entries: Array<{ name: string; path: string; isDir: boolean; size?: number; mtime?: string }>
    current: string
  }> {
    const { data } = await api.get(`/api/bots/${id}/files?${buildQuery({ dir })}`)
    return data
  },

  async readFile(id: number, filePath: string): Promise<{ path: string; content: string; isText: boolean }> {
    const { data } = await api.get(`/api/bots/${id}/file?${buildQuery({ path: filePath })}`)
    return data
  },

  async writeFile(id: number, filePath: string, content: string): Promise<void> {
    await api.put(`/api/bots/${id}/file`, { path: filePath, content })
  },

  async deletePath(id: number, filePath: string): Promise<void> {
    await api.delete(`/api/bots/${id}/file?${buildQuery({ path: filePath })}`)
  },

  uploadUrl(id: number): string {
    return `/api/bots/${id}/upload`
  },
}

export default botsService
