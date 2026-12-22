// =========================================================
// DATABASES SERVICE — Llamadas al módulo de Bases de Datos
// =========================================================

import { api } from './api'

export interface DBInstance {
  id: number
  name: string
  engine: 'postgresql' | 'mariadb' | 'mysql'
  version: string
  port: number
  db_user: string
  db_password: string
  datadir: string
  status: string
  created_by: number | null
}

export const listDatabases = () =>
  api.get<{ instances: DBInstance[] }>('/api/databases').then(r => r.data.instances)

export const createDatabase = (body: { name: string; engine: string; version: string }) =>
  api.post('/api/databases', body).then(r => r.data)

export const deleteDatabase = (id: number) =>
  api.delete(`/api/databases/${id}`).then(r => r.data)

export const startDatabase = (id: number) =>
  api.post(`/api/databases/${id}/start`).then(r => r.data)

export const stopDatabase = (id: number) =>
  api.post(`/api/databases/${id}/stop`).then(r => r.data)

export const restartDatabase = (id: number) =>
  api.post(`/api/databases/${id}/restart`).then(r => r.data)

export const backupDatabase = (id: number, fileName: string) =>
  api.post(`/api/databases/${id}/backup`, { fileName }).then(r => r.data)

export const restoreDatabase = (id: number, file: File) => {
  const fd = new FormData()
  fd.append('file', file)
  return api.post(`/api/databases/${id}/restore`, fd, {
    headers: { 'Content-Type': 'multipart/form-data' },
  }).then(r => r.data)
}

export const resetDbPassword = (id: number) =>
  api.post(`/api/databases/${id}/password`).then(r => r.data)

// Abre la base en Adminer: el backend deja una cookie limitada a /adminer
export const openAdminer = (id: number) =>
  api.post<{ url: string }>(`/api/databases/${id}/adminer`, {}, { withCredentials: true }).then(r => r.data.url)

// ── Consola SQL, importar y exportar ─────────────────────
export interface SqlResultSet {
  command: string; columns: string[]; rows: (string | null)[][]; rowCount: number | null; truncated: boolean
}
export interface SqlResult { results: SqlResultSet[]; durationMs: number }
export interface SqlHistoryItem {
  id: number; username: string | null; database: string | null; sql: string; ok: boolean
  rows: number | null; duration_ms: number | null; error: string | null; starred: boolean; created_at: string
}

export const listSchemas = (id: number) =>
  api.get<{ databases: string[]; default: string | null }>(`/api/databases/${id}/schemas`).then(r => r.data)
export const createSchema = (id: number, name: string) =>
  api.post(`/api/databases/${id}/schemas`, { name }).then(r => r.data)
export const listTables = (id: number, database: string | null) =>
  api.get<{ tables: { name: string; columns: string[] }[] }>(`/api/databases/${id}/tables`, { params: { database: database || undefined } }).then(r => r.data.tables)
export const runSql = (id: number, body: { sql: string; database: string | null; readOnly: boolean; confirm?: boolean }) =>
  api.post<SqlResult>(`/api/databases/${id}/query`, body, { timeout: 60_000 }).then(r => r.data)
export const sqlHistory = (id: number, q = '', starred = false) =>
  api.get<{ history: SqlHistoryItem[] }>(`/api/databases/${id}/history`, { params: { q: q || undefined, starred: starred ? '1' : undefined } }).then(r => r.data.history)
export const starSql = (id: number, hid: number, starred: boolean) =>
  api.put(`/api/databases/${id}/history/${hid}`, { starred }).then(r => r.data)
export const clearSqlHistory = (id: number, hid?: number) =>
  api.delete(`/api/databases/${id}/history`, { params: { hid } }).then(r => r.data)
export const exportSql = async (id: number, database: string | null) => {
  const res = await api.get<Blob>(`/api/databases/${id}/export`, { params: { database: database || undefined }, responseType: 'blob', timeout: 30 * 60_000 })
  const name = /filename="([^"]+)"/.exec(String(res.headers['content-disposition'] ?? ''))?.[1] ?? 'export.sql'
  const url = URL.createObjectURL(res.data)
  const a = document.createElement('a'); a.href = url; a.download = name; a.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
export const importSql = (id: number, database: string | null, file: File, onProgress?: (pct: number) => void) => {
  const fd = new FormData(); fd.append('file', file)
  return api.post<{ success: boolean; message: string }>(`/api/databases/${id}/import`, fd, {
    params: { database: database || undefined }, timeout: 60 * 60_000,
    onUploadProgress: e => { if (e.total && onProgress) onProgress(Math.round((e.loaded / e.total) * 100)) },
  }).then(r => r.data)
}
