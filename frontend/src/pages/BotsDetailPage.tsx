// =========================================================
// BOTS DETAIL PAGE — Consola, archivos y configuración
// =========================================================

import { useCallback, useEffect, useRef, useState } from 'react'
import { commonRoot, isJunk, venvRoots } from '../utils/uploadFilter'
import { useNavigate, useParams } from 'react-router-dom'
import DashboardLayout from '../layouts/DashboardLayout'
import EnvFileDrop from '../components/bots/EnvFileDrop'
import { parseDotEnv } from '../utils/dotenv'
import { can } from '../utils/access'
import { botsService, type Bot } from '../services/bots'
import { useBotsConsole, type BotStatus } from '../hooks/useBotsConsole'
import ConsoleLine from '../components/ConsoleLine'
import { toast } from '../components/Toast'
import { api, getApiError } from '../services/api'
import LogDownloadButton from '../components/LogDownloadButton'
import BotAutoDeploy from '../components/bots/BotAutoDeploy'
import BackupsTab from '../components/minecraft/BackupsTab'
import SchedulesTab from '../components/minecraft/SchedulesTab'
import LogSearch from '../components/logs/LogSearch'
import BotRuntimeTab from '../components/bots/BotRuntimeTab'
import DiscordPanel from '../components/bots/DiscordPanel'

type Tab = 'console' | 'logs' | 'discord' | 'files' | 'config' | 'runtime' | 'backups' | 'schedules'
const TABS: Tab[] = ['console', 'logs', 'discord', 'files', 'config', 'runtime', 'backups', 'schedules']
const TAB_LABEL: Record<Tab, string> = {
  console: 'Consola', logs: 'Registros', discord: 'Discord', files: 'Archivos', config: 'Configuración',
  runtime: 'Lenguaje y memoria', backups: 'Backups', schedules: 'Tareas',
}

// Qué pestañas puede abrir cada nivel de acceso
function tabAllowed(t: Tab, bot: Bot): boolean {
  if (t === 'files') return can(bot.access, 'files')
  if (t === 'config' || t === 'backups' || t === 'schedules' || t === 'runtime' || t === 'discord') return can(bot.access, 'manage')
  return true
}

const STATUS_CLASS: Record<BotStatus, string> = {
  offline:    'status-dot--offline',
  starting:   'status-dot--starting',
  online:     'status-dot--online',
  stopping:   'status-dot--stopping',
  crashed:    'status-dot--crashed',
  installing: 'status-dot--starting',
}

const STATUS_LABEL: Record<BotStatus, string> = {
  offline:    'Apagado',
  starting:   'Iniciando',
  online:     'En línea',
  stopping:   'Deteniendo',
  crashed:    'Caído',
  installing: 'Instalando',
}

const formatBytes = (b?: number | null) => {
  if (b == null) return '—'
  if (b < 1024) return `${b} B`
  if (b < 1024 ** 2) return `${(b / 1024).toFixed(1)} KB`
  if (b < 1024 ** 3) return `${(b / 1024 ** 2).toFixed(1)} MB`
  return `${(b / 1024 ** 3).toFixed(1)} GB`
}

const formatDate = (s?: string | null) =>
  s ? new Date(s).toLocaleString('es-CL') : '—'

export default function BotsDetailPage() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const botId = parseInt(id ?? '0')

  const [bot, setBot] = useState<Bot | null>(null)
  const [loading, setLoading] = useState(true)
  const [activeTab, setActiveTab] = useState<Tab>('console')
  const [actionLoading, setActionLoading] = useState<string | null>(null)

  const { lines, status, connected, sendCommand, clear } = useBotsConsole(bot ? botId : null)
  const consoleOutRef = useRef<HTMLDivElement>(null)

  // ── File manager state ──
  const [path, setPath] = useState('')
  const [files, setFiles] = useState<Array<{ name: string; path: string; isDir: boolean; size?: number; mtime?: string }>>([])
  const [loadingFiles, setLoadingFiles] = useState(false)
  const [filesError, setFilesError] = useState('')
  const [selectedFile, setSelectedFile] = useState<string | null>(null)
  const [fileContent, setFileContent] = useState('')
  const [fileLoading, setFileLoading] = useState(false)
  const [fileError, setFileError] = useState('')
  const [isBinary, setIsBinary] = useState(false)
  const [editorDirty, setEditorDirty] = useState(false)
  const [savedOk, setSavedOk] = useState(false)
  const [fileSaving, setFileSaving] = useState(false)
  const [fileDeleting, setFileDeleting] = useState(false)
  const uploadRef = useRef<HTMLInputElement>(null)
  const uploadDirRef = useRef<boolean>(false)
  const uploadAbort = useRef<AbortController | null>(null)
  const mounted = useRef(true)
  const [uploading, setUploading] = useState<{ done: number; total: number } | null>(null)
  // Al salir de la página se corta la subida
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; uploadAbort.current?.abort() } }, [])

  // ── Env editor state ──
  const [envContent, setEnvContent] = useState('')
  const [envLoading, setEnvLoading] = useState(false)
  const [savingEnv, setSavingEnv] = useState(false)
  const [pulling, setPulling] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [busyOp, setBusyOp] = useState<string | null>(null)

  const loadBot = useCallback(async () => {
    try {
      const data = await botsService.get(botId)
      setBot(data)
    } catch {
      navigate('/bots')
    } finally {
      setLoading(false)
    }
  }, [botId, navigate])

  useEffect(() => { loadBot() }, [loadBot])

  // Auto-scroll de la consola al final cuando llegan líneas nuevas
  useEffect(() => {
    if (consoleOutRef.current) {
      consoleOutRef.current.scrollTop = consoleOutRef.current.scrollHeight
    }
  }, [lines])

  // ── File manager ──
  const loadDir = useCallback(async (dir: string) => {
    setPath(dir)
    setSelectedFile(null)
    setFileContent('')
    setLoadingFiles(true)
    setFilesError('')
    try {
      const res = await botsService.listFiles(botId, dir)
      setFiles(res.entries)
    } catch (err) {
      setFilesError(getApiError(err, 'Error al listar archivos'))
    } finally {
      setLoadingFiles(false)
    }
  }, [botId])

  const loadEnv = useCallback(async () => {
    setEnvLoading(true)
    try {
      const content = await botsService.getEnvRaw(botId)
      setEnvContent(content)
    } catch {
      setEnvContent('')
    } finally {
      setEnvLoading(false)
    }
  }, [botId])

  useEffect(() => {
    if (activeTab === 'files') loadDir('')
    if (activeTab === 'config') loadEnv()
  }, [activeTab, loadDir, loadEnv])

  const openFile = async (filePath: string) => {
    setSelectedFile(filePath)
    setFileLoading(true)
    setFileError('')
    setIsBinary(false)
    setEditorDirty(false)
    setSavedOk(false)
    try {
      const res = await botsService.readFile(botId, filePath)
      if (!res.isText) { setIsBinary(true); setFileContent('') }
      else setFileContent(res.content)
    } catch (err) {
      setFileError(getApiError(err, 'Error al leer el archivo'))
    } finally {
      setFileLoading(false)
    }
  }

  const saveFile = async () => {
    if (!selectedFile) return
    setFileSaving(true)
    try {
      await botsService.writeFile(botId, selectedFile, fileContent)
      setEditorDirty(false)
      setSavedOk(true)
      setTimeout(() => setSavedOk(false), 2500)
    } catch (err) {
      toast.error(getApiError(err, 'Error al guardar'))
    } finally {
      setFileSaving(false)
    }
  }

  const deletePath = async (filePath: string) => {
    if (!confirm(`¿Eliminar "${filePath}"? Esta acción no se puede deshacer.`)) return
    setFileDeleting(true)
    try {
      await botsService.deletePath(botId, filePath)
      toast.success('Archivo eliminado')
      if (selectedFile === filePath) { setSelectedFile(null); setFileContent('') }
      loadDir(path)
    } catch (err) {
      toast.error(getApiError(err, 'Error al eliminar'))
    } finally {
      setFileDeleting(false)
    }
  }

  const triggerUpload = (asDir: boolean) => {
    uploadDirRef.current = asDir
    const input = uploadRef.current
    if (!input) return
    if (asDir) input.setAttribute('webkitdirectory', '')
    else input.removeAttribute('webkitdirectory')
    input.click()
  }

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const filesList = e.target.files
    if (!filesList || filesList.length === 0) return
    const input = e.target
    const targetDir = path
    const asDir = uploadDirRef.current
    let items = Array.from(filesList).map((f) => {
      const w = f as File & { webkitRelativePath?: string }
      return { f, rel: asDir && w.webkitRelativePath ? w.webkitRelativePath : f.name }
    })
    input.value = ''

    // Fuera lo que se regenera solo (node_modules, .venv, __pycache__…)
    const venvs = venvRoots(items.map((i) => i.rel))
    const before = items.length
    items = items.filter((i) => !isJunk(i.rel) && !venvs.some((v) => i.rel.startsWith(v)))
    const skipped = before - items.length

    // Carpeta subida en la raíz: se sube su contenido (si no, quedaría "MiBot/index.js" y el bot no arranca)
    const root = asDir && !targetDir ? commonRoot(items.map((i) => i.rel)) : null
    if (root) items = items.map((i) => ({ ...i, rel: i.rel.slice(root.length + 1) }))
    if (!items.length) { toast.info(skipped ? `No había nada que subir: ${skipped} archivos eran dependencias o caché` : 'No había archivos'); return }

    const ctrl = new AbortController()
    uploadAbort.current = ctrl
    const failed: string[] = []
    let done = 0
    let fatal: string | null = null
    setUploading({ done: 0, total: items.length })

    const queue = [...items]
    const worker = async () => {
      while (queue.length && !ctrl.signal.aborted) {
        const it = queue.shift()!
        const form = new FormData()
        form.append('path', targetDir ? `${targetDir}/${it.rel}` : it.rel)
        form.append('file', it.f)
        try {
          await api.post(botsService.uploadUrl(botId), form, { headers: { 'Content-Type': 'multipart/form-data' }, signal: ctrl.signal, timeout: 0 })
        } catch (err) {
          if (ctrl.signal.aborted) return
          const status = (err as { response?: { status?: number } }).response?.status
          const msg = getApiError(err)
          // El bot ya no existe o no tienes permiso: no tiene sentido seguir
          if (status === 404 || status === 401 || status === 403 || /no encontrado/i.test(msg)) { fatal = msg; ctrl.abort(); return }
          failed.push(`${it.rel}: ${msg}`)
        }
        done++
        setUploading({ done, total: items.length })
      }
    }
    await Promise.all(Array.from({ length: Math.min(4, items.length) }, worker))

    if (uploadAbort.current === ctrl) uploadAbort.current = null
    if (!mounted.current) return
    setUploading(null)
    const extra = [root && `contenido de «${root}»`, skipped && `${skipped} omitidos (dependencias/caché)`].filter(Boolean).join(' · ')
    if (fatal) toast.error(`Subida detenida: ${fatal}`)
    else if (ctrl.signal.aborted) toast.info(`Subida cancelada (${done} de ${items.length} subidos)`)
    else if (failed.length) toast.error(`${failed.length} de ${items.length} no se pudieron subir. Primero: ${failed[0]}`)
    else toast.success(`${items.length} archivo${items.length === 1 ? '' : 's'} subido${items.length === 1 ? '' : 's'}${extra ? ` (${extra})` : ''}`)
    if (!fatal) loadDir(path)
  }

  // ── Acciones ──
  const doAction = async (kind: 'start' | 'stop' | 'restart') => {
    setActionLoading(kind)
    try {
      if (kind === 'start') await botsService.start(botId)
      if (kind === 'stop') await botsService.stop(botId)
      if (kind === 'restart') await botsService.restart(botId)
      const map = { start: 'iniciado', stop: 'detenido', restart: 'reiniciado' } as const
      toast.success(`Bot ${map[kind]}`)
      loadBot()
    } catch (err) {
      toast.error(getApiError(err, `Error al ${kind}`))
    } finally {
      setActionLoading(null)
    }
  }

  const doPull = async () => {
    setPulling(true)
    try {
      await botsService.pull(botId)
      toast.success('git pull ejecutado')
      loadDir('')
    } catch (err) {
      toast.error(getApiError(err, 'Error en git pull'))
    } finally {
      setPulling(false)
    }
  }

  const doForcePull = async () => {
    if (!confirm('Esto SOBREESCRIBIRÁ tus cambios locales en el bot con la versión del repositorio. ¿Continuar?')) return
    setPulling(true)
    try {
      await botsService.forcePull(botId)
      toast.success('git pull forzado ejecutado')
      loadDir('')
    } catch (err) {
      toast.error(getApiError(err, 'Error en git pull forzado'))
    } finally {
      setPulling(false)
    }
  }

  // Pull + Reiniciar: trae cambios del repo y reinicia para aplicarlos
  const doPullRestart = async () => {
    if (bot?.source !== 'git') return
    setPulling(true)
    try {
      await botsService.pull(botId)
      toast.success('git pull OK, reiniciando...')
      await botsService.restart(botId)
      toast.success('Bot reiniciado con los cambios')
      loadBot()
    } catch (err) {
      toast.error(getApiError(err, 'Error en Pull + Reiniciar'))
    } finally {
      setPulling(false)
    }
  }

  // Limpiar consola de verdad (backend + frontend)
  const doClear = async () => {
    try {
      await botsService.clearConsole(botId)
    } catch {
      // la limpieza del backend puede fallar si está offline; limpiamos igualmente
    }
    clear()
  }

  // Operaciones de mantimiento/deploy (corren en el backend y loguean en consola)
  const runOp = async (op: 'install' | 'rebuild' | 'restartInstall' | 'redeploy', label: string) => {
    if (busyOp) return
    setBusyOp(op)
    try {
      if (op === 'install') await botsService.install(botId)
      if (op === 'rebuild') await botsService.rebuild(botId)
      if (op === 'restartInstall') await botsService.restartInstall(botId)
      if (op === 'redeploy') await botsService.redeploy(botId)
      toast.success(`${label}: ejecutándose (míralo en la Consola)`)
    } catch (err) {
      toast.error(getApiError(err, `Error en ${label}`))
    } finally {
      setBusyOp(null)
    }
  }

  const saveEnv = async () => {
    setSavingEnv(true)
    try {
      await botsService.updateEnv(botId, envContent)
      toast.success('Variables guardadas')
    } catch (err) {
      toast.error(getApiError(err, 'Error al guardar variables'))
    } finally {
      setSavingEnv(false)
    }
  }

  const doDelete = async () => {
    if (!confirm(`¿Eliminar el bot "${bot?.name}" y todos sus archivos?`)) return
    setDeleting(true)
    try {
      await botsService.delete(botId)
      toast.success('Bot eliminado')
      navigate('/bots')
    } catch (err) {
      toast.error(getApiError(err, 'Error al eliminar'))
      setDeleting(false)
    }
  }

  const breadcrumbs = path
    ? path.split('/').filter(Boolean).map((part, i, arr) => ({ label: part, p: arr.slice(0, i + 1).join('/') }))
    : []
  const goUp = () => {
    const parts = path.split('/').filter(Boolean)
    parts.pop()
    loadDir(parts.join('/'))
  }

  if (loading) {
    return (
      <DashboardLayout>
        <div className="dashboard-content">
          <div className="card skeleton" style={{ height: 200 }} />
        </div>
      </DashboardLayout>
    )
  }
  if (!bot) return null

  const currentStatus = (status || (bot.status as BotStatus) || 'offline') as BotStatus

  return (
    <DashboardLayout>
      <div className="dashboard-content">

        {/* Header */}
        <div className="page-header">
          <div>
            <button className="btn btn-ghost btn-sm" onClick={() => navigate('/bots')}>← Bots</button>
            <h1 className="page-title" style={{ marginTop: 8 }}>{bot.name}</h1>
            <p className="page-subtitle">
              {bot.source === 'git' ? `Repositorio Git · ${bot.repo ?? '—'}` : 'Archivos subidos'} · {bot.runCommand}
            </p>
          </div>
          <div className="bot-detail-actions">
            <span className={`badge ${currentStatus === 'online' ? 'badge-online' : currentStatus === 'crashed' ? 'badge-offline' : 'badge-info'}`}>
              <span className={`status-dot ${STATUS_CLASS[currentStatus]}`} style={{ width: 8, height: 8 }} />
              {STATUS_LABEL[currentStatus]}
            </span>
            {!can(bot.access, 'operate') ? null : currentStatus === 'online' || currentStatus === 'starting' ? (
              <button className="btn btn-ghost" disabled={actionLoading === 'stop'} onClick={() => doAction('stop')}>
                {actionLoading === 'stop' ? <span className="spinner" /> : 'Detener'}
              </button>
            ) : (
              <button className="btn btn-primary" disabled={actionLoading === 'start'} onClick={() => doAction('start')}>
                {actionLoading === 'start' ? <span className="spinner" /> : 'Iniciar'}
              </button>
            )}
                {can(bot.access, 'operate') && (
                <button className="btn btn-ghost" disabled={actionLoading === 'restart'} onClick={() => doAction('restart')}>
                  {actionLoading === 'restart' ? <span className="spinner" /> : 'Reiniciar'}
                </button>
                )}
                {bot.source === 'git' && can(bot.access, 'files') && (
                  <button className="btn btn-ghost" disabled={pulling || actionLoading === 'restart'} onClick={doPullRestart}>
                    {pulling ? <span className="spinner" /> : '↻ Pull + Reiniciar'}
                  </button>
                )}
          </div>
        </div>

        {/* Tabs */}
        <div className="bot-tabs">
          {TABS.filter(t => tabAllowed(t, bot)).map(t => (
            <button key={t}
              className={`bot-tab ${activeTab === t ? 'bot-tab--active' : ''}`}
              onClick={() => setActiveTab(t)}>
              {TAB_LABEL[t]}
            </button>
          ))}
        </div>

        {/* Consola */}
        {(activeTab === 'console' || !tabAllowed(activeTab, bot)) && (
          <div className="mc-console-wrapper">
            <div className="mc-console-panel">
              <div className="mc-console-header">
                <div className="mc-console-meta">
                  <span className={`status-dot ${STATUS_CLASS[currentStatus]}`} />
                  <span className="mc-console-status">{STATUS_LABEL[currentStatus]}</span>
                  <span className="mc-console-sep">·</span>
                  <span className={`mc-console-ws ${connected ? 'connected' : 'disconnected'}`}>
                    {connected ? 'WS conectado' : 'WS desconectado'}
                  </span>
                </div>
                <div className="mc-console-actions">
                  <LogDownloadButton prefix="bots" id={botId} className="btn btn-ghost btn-sm" />
                  {can(bot.access, 'operate') && <button className="btn btn-ghost btn-sm" onClick={doClear}>Limpiar</button>}
                </div>
              </div>

              <div className="mc-console-output" id="bot-console-output" ref={consoleOutRef}>
                {lines.length === 0 ? (
                  <div className="mc-console-empty">
                    {currentStatus === 'online' ? 'Esperando salida del bot...' : 'Inicia el bot para ver su consola'}
                  </div>
                ) : (
                  lines.map(line => (
                    <ConsoleLine key={line.id} id={line.id}>{line.text}</ConsoleLine>
                  ))
                )}
              </div>

              {can(bot.access, 'operate') && (
              <div className="mc-console-input-row">
                <span className="mc-console-prompt">{'>'}</span>
                <input
                  className="mc-console-input"
                  placeholder={currentStatus === 'online' ? 'Escribe un comando...' : 'Bot apagado'}
                  disabled={currentStatus !== 'online'}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && (e.target as HTMLInputElement).value.trim()) {
                      sendCommand((e.target as HTMLInputElement).value)
                      ;(e.target as HTMLInputElement).value = ''
                    }
                  }}
                />
              </div>
              )}
            </div>
          </div>
        )}

        {/* Archivos */}
        {activeTab === 'files' && tabAllowed('files', bot) && (
          <div className="mcd-tab-content">
            <div className="mcd-section">
              <div className="mcd-breadcrumb">
                <button className="mcd-breadcrumb-item" onClick={() => loadDir('')}>/</button>
                {breadcrumbs.map(c => (
                  <span key={c.p} className="mcd-breadcrumb-sep">
                    <span className="mcd-breadcrumb-slash">/</span>
                    <button className="mcd-breadcrumb-item" onClick={() => loadDir(c.p)}>{c.label}</button>
                  </span>
                ))}
              </div>

              <div className="mcd-files-toolbar">
                <button className="mc-btn mc-btn--ghost mc-btn--sm" onClick={goUp} disabled={!path || loadingFiles}>↑ Subir</button>
                <button className="mc-btn mc-btn--ghost mc-btn--sm" onClick={() => loadDir(path)} disabled={loadingFiles}>↺ Actualizar</button>
                <button className="mc-btn mc-btn--primary mc-btn--sm" onClick={() => triggerUpload(false)} disabled={!!uploading}>⬆ Subir archivo</button>
                <button className="mc-btn mc-btn--primary mc-btn--sm" onClick={() => triggerUpload(true)} disabled={!!uploading}
                  title="Sube el contenido de la carpeta. Se omiten node_modules, .venv y __pycache__ (se instalan solos)">📂 Subir carpeta</button>
                {uploading && (
                  <span className="bot-upload-progress" role="status">
                    <progress max={uploading.total} value={uploading.done} />
                    Subiendo {uploading.done}/{uploading.total}
                    <button className="mc-btn mc-btn--ghost mc-btn--sm" onClick={() => uploadAbort.current?.abort()}>Cancelar</button>
                  </span>
                )}
                <span className="mcd-files-count">{files.length} elementos</span>
                <input ref={uploadRef} type="file" hidden multiple onChange={handleUpload} />
              </div>

              {filesError && <div className="mcd-files-error">{filesError}</div>}

              <div className="mcd-files-layout">
                <div>
                  {loadingFiles ? (
                    <div className="mcd-files-list">
                      {[1, 2, 3, 4].map(i => (
                        <div key={i} className="mcd-file-row mcd-file-row--skeleton">
                          <div className="skeleton" style={{ width: 20, height: 20, borderRadius: 4, flexShrink: 0 }} />
                          <div className="skeleton" style={{ flex: 1, height: 14, borderRadius: 4 }} />
                          <div className="skeleton" style={{ width: 60, height: 14, borderRadius: 4 }} />
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="mcd-files-list">
                      {files.length === 0 && <div className="mcd-files-empty">Carpeta vacía</div>}
                      {files.map(f => {
                        const full = path ? `${path}/${f.name}` : f.name
                        const isSel = selectedFile === full
                        return (
                          <div key={full}
                            className={`mcd-file-row${f.isDir ? ' mcd-file-row--dir' : ''}${isSel ? ' mcd-file-row--active' : ''}`}>
                            <div className="mcd-file-main" onClick={() => f.isDir && loadDir(full)}>
                              <span className="mcd-file-icon">{f.isDir ? '📁' : '📄'}</span>
                              <span className="mcd-file-name">{f.name}</span>
                            </div>
                            <span className="mcd-file-meta">{f.size !== undefined ? formatBytes(f.size) : '—'}</span>
                            <span className="mcd-file-date">{formatDate(f.mtime)}</span>
                            <div className="mcd-file-actions">
                              {f.isDir ? (
                                <button className="mc-btn mc-btn--ghost mc-btn--sm" onClick={() => loadDir(full)}>Abrir</button>
                              ) : (
                                <button className={`mc-btn mc-btn--sm${isSel ? ' mc-btn--primary' : ' mc-btn--ghost'}`} onClick={() => openFile(full)}>Editar</button>
                              )}
                              <button className="mc-btn mc-btn--danger mc-btn--sm" onClick={() => deletePath(full)}>✕</button>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>

                <div className="mcd-editor-panel">
                  {!selectedFile && <><h3 className="mcd-editor-title">Editor de archivos</h3>
                    <p className="mcd-empty-text">Selecciona un archivo de texto de la lista para editarlo.</p></>}
                  {selectedFile && (
                    <>
                      <h3 className="mcd-editor-title">{selectedFile.split('/').pop()}</h3>
                      <p className="mcd-editor-subtitle">{selectedFile}</p>
                      {fileLoading && <div className="mcd-empty-text">Cargando...</div>}
                      {fileError && <div className="mcd-files-error" style={{ marginBottom: 12 }}>{fileError}</div>}
                      {!fileLoading && isBinary && <div className="mcd-empty-text">Archivo binario: no editable desde el panel.</div>}
                      {!fileLoading && !isBinary && (
                        <>
                          <textarea className="mcd-editor-textarea" value={fileContent}
                            spellCheck={false}
                            onKeyDown={e => {
                              if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); if (editorDirty && !fileSaving) void saveFile() }
                            }}
                            onChange={e => { setFileContent(e.target.value); setEditorDirty(true); setSavedOk(false) }} />
                          <div className="mcd-editor-actions">
                            <span className={`mcd-editor-status${savedOk ? ' mcd-editor-status--saved' : editorDirty ? ' mcd-editor-status--dirty' : ''}`}>
                              {savedOk ? '✓ Guardado' : editorDirty ? '● Cambios sin guardar' : 'Sin cambios'}
                            </span>
                            <div className="mcd-inline-actions">
                              <button className="mc-btn mc-btn--danger mc-btn--sm" onClick={() => deletePath(selectedFile)} disabled={fileDeleting || fileSaving}>Eliminar</button>
                              <button className="mc-btn mc-btn--primary mc-btn--sm" onClick={saveFile} disabled={fileSaving || fileDeleting}>Guardar</button>
                            </div>
                          </div>
                        </>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Configuración */}
        {activeTab === 'config' && tabAllowed('config', bot) && (
          <div className="bot-config">
            <div className="card bot-config-card">
              <h3 className="bot-form-title">Variables de entorno</h3>
              <p className="bot-config-hint">
                Edita el archivo <code>.env</code> de tu bot. Tu bot de Discord requiere
                <b> TOKEN</b> y <b>CLIENT_ID</b> obligatoriamente, en formato <code>CLAVE=valor</code> (una por línea).
                Se guardan en el servidor.
              </p>
              {envLoading ? (
                <div className="skeleton" style={{ height: 140, borderRadius: 8 }} />
              ) : (
                <EnvFileDrop onText={(text, file) => {
                  if (!parseDotEnv(text).length) { toast.error(`${file} no tiene variables (formato CLAVE=valor)`); return }
                  setEnvContent(text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n'))
                  toast.success(`Se cargó ${file}. Revísalo y pulsa Guardar variables`)
                }}>
                  <textarea
                    className="bot-env-textarea"
                    value={envContent}
                    spellCheck={false}
                    onChange={e => setEnvContent(e.target.value)}
                    placeholder={'TOKEN=MTQ4...tuken\nCLIENT_ID=1485346956850102392'}
                  />
                </EnvFileDrop>
              )}
              <div className="bot-form-actions">
                <button className="btn btn-primary" onClick={saveEnv} disabled={savingEnv}>
                  {savingEnv ? <span className="spinner" /> : 'Guardar variables'}
                </button>
              </div>
            </div>

            <div className="card bot-config-card">
              <h3 className="bot-form-title">Información</h3>
              <div className="bot-info-list">
                <div><span>Origen</span><b>{bot.source === 'git' ? 'Repositorio Git' : 'Archivos subidos'}</b></div>
                {bot.repo && <div><span>Repositorio</span><b>{bot.repo}</b></div>}
                {bot.branch && <div><span>Rama</span><b>{bot.branch}</b></div>}
                {bot.subdir && <div><span>Carpeta del bot</span><b>{bot.subdir}</b></div>}
                <div><span>Comando</span><b>{bot.runCommand}</b></div>
                <div><span>Autostart</span><b>{bot.autostart ? 'Sí' : 'No'}</b></div>
                {bot.pid != null && <div><span>PID</span><b>{bot.pid}</b></div>}
                {bot.startedAt && <div><span>En línea desde</span><b>{new Date(bot.startedAt).toLocaleString('es-CL')}</b></div>}
                <div><span>Creado</span><b>{new Date(bot.createdAt).toLocaleString('es-CL')}</b></div>
              </div>
              {bot.source === 'git' && can(bot.access, 'files') && (
                <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
                  <button className="btn btn-ghost" onClick={doPull} disabled={pulling}>
                    {pulling ? <span className="spinner" /> : '↻ git pull'}
                  </button>
                  <button className="btn btn-danger" onClick={doForcePull} disabled={pulling}>
                    {pulling ? <span className="spinner" /> : '⚠ git pull forzado'}
                  </button>
                </div>
              )}
              <p className="bot-config-hint" style={{ marginTop: 10 }}>
                Tras editar archivos o el <code>.env</code>, usa <b>Reiniciar</b> (o <b>Pull + Reiniciar</b>)
                para que los cambios se apliquen al bot.
              </p>
            </div>

            {can(bot.access, 'files') && (
            <div className="card bot-config-card">
              <h3 className="bot-form-title">Mantenimiento / Deploy</h3>
              <p className="bot-config-hint">
                Estas acciones corren en el servidor y se muestran en la <b>Consola</b> del bot.
                El bot se reinicia solo donde aplica.
              </p>
              <div className="bot-deploy-grid">
                <button className="btn btn-ghost" disabled={!!busyOp} onClick={() => runOp('install', 'Install dependencies')}>
                  {busyOp === 'install' ? <span className="spinner" /> : '📦 Install dependencies'}
                </button>
                <button className="btn btn-ghost" disabled={!!busyOp} onClick={() => runOp('rebuild', 'Rebuild')}>
                  {busyOp === 'rebuild' ? <span className="spinner" /> : '🔨 Rebuild'}
                </button>
                <button className="btn btn-ghost" disabled={!!busyOp} onClick={() => runOp('restartInstall', 'Restart and install')}>
                  {busyOp === 'restartInstall' ? <span className="spinner" /> : '♻️ Restart and install'}
                </button>
                {bot.source === 'git' && (
                  <button className="btn btn-primary" disabled={!!busyOp} onClick={() => runOp('redeploy', 'Redeploy')}>
                    {busyOp === 'redeploy' ? <span className="spinner" /> : '🚀 Redeploy'}
                  </button>
                )}
              </div>
            </div>

            )}

            {bot.source === 'git' && can(bot.access, 'files') && (
              <BotAutoDeploy botId={bot.id} access={bot.access} />
            )}

            {can(bot.access, 'owner') && (
            <div className="card bot-config-card bot-config-danger">
              <h3 className="bot-form-title">Zona de peligro</h3>
              <p className="bot-config-hint">Elimina el bot y todos sus archivos del servidor. Esta acción no se puede deshacer.</p>
              <button className="btn btn-danger" onClick={doDelete} disabled={deleting}>
                {deleting ? <span className="spinner" /> : 'Eliminar bot'}
              </button>
            </div>
            )}
          </div>
        )}

        {activeTab === 'logs' && <LogSearch prefix="bots" id={bot.id} />}

        {activeTab === 'discord' && tabAllowed('discord', bot) && <DiscordPanel botId={bot.id} />}

        {activeTab === 'runtime' && tabAllowed('runtime', bot) && <BotRuntimeTab bot={bot} onSaved={loadBot} />}

        {activeTab === 'backups' && tabAllowed('backups', bot) && (
          <BackupsTab game="bots" instanceId={bot.id} status={!bot.status || bot.status === 'crashed' ? 'offline' : bot.status} />
        )}

        {activeTab === 'schedules' && tabAllowed('schedules', bot) && (
          <SchedulesTab game="bots" instanceId={bot.id} />
        )}

      </div>
    </DashboardLayout>
  )
}
