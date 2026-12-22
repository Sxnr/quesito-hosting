// =========================================================
// BOTS PAGE — Lista de bots y creación
// =========================================================

import PageHelp from '../components/PageHelp'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import DashboardLayout from '../layouts/DashboardLayout'
import { botsService, type Bot, type BotSource, type BotTemplate } from '../services/bots'
import { toast } from '../components/Toast'
import { getApiError } from '../services/api'
import Skeleton from '../components/Skeleton'
import EmptyState from '../components/EmptyState'
import ServerIdentity, { StatePill } from '../components/ServerIdentity'
import { IconArrowRight, IconPlay, IconRestart, IconStop } from '../components/icons'
import { can, isAdmin } from '../utils/access'
import EnvFileDrop from '../components/bots/EnvFileDrop'
import { mergeEnvRows, parseDotEnv } from '../utils/dotenv'
import { parseRepoUrl } from '../utils/repoUrl'
import SharedSecretsModal from '../components/bots/SharedSecretsModal'

type StatusKey = 'offline' | 'starting' | 'online' | 'stopping' | 'crashed' | 'installing'

const SOURCE_LABEL = (bot: Bot) =>
  bot.source === 'git' ? (bot.repo ?? 'git').replace(/^https?:\/\/(www\.)?github\.com\//, '').replace(/\.git$/, '')
  : bot.source === 'template' ? `Plantilla ${bot.template ?? ''}`.trim()
  : 'Archivos subidos'

const RUNTIME_NAME: Record<string, string> = {
  node: 'Node.js', bun: 'Bun', deno: 'Deno', python: 'Python', java: 'Java', go: 'Go', rust: 'Rust', custom: 'Comando propio',
}

function BotCard({ bot, onOpen, onAction }: {
  bot: Bot
  onOpen: () => void
  onAction: (action: 'start' | 'stop' | 'restart') => void
}) {
  const status = (bot.status as StatusKey) || 'offline'
  const running = status === 'online' || status === 'starting'
  return (
    <div className="mc-instance-card bot-card" role="button" tabIndex={0} onClick={onOpen}
      onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onOpen() } }}>
      <div className="mc-instance-card-header">
        <ServerIdentity game="bots" state={status} name={bot.name} meta={SOURCE_LABEL(bot)} />
        <StatePill state={status} />
      </div>

      <div className="bot-card-cmd">
        <span className="bot-card-cmd-label">$</span>
        <code className="bot-card-cmd-value">{bot.runCommand}</code>
      </div>
      {(bot.runtimeKind || bot.memoryMb != null) && (
        <div className="bot-card-tags">
          {bot.runtimeKind && <span>{RUNTIME_NAME[bot.runtimeKind] ?? bot.runtimeKind}</span>}
          {bot.memoryMb != null && <span>{bot.memoryMb} MB de RAM</span>}
        </div>
      )}

      <div className="mc-instance-actions" onClick={(e) => e.stopPropagation()}>
        {can(bot.access, 'operate') && (running ? (
          <button className="mc-btn mc-btn--danger mc-btn--sm" onClick={() => onAction('stop')}><IconStop size={11} />Detener</button>
        ) : (
          <button className="mc-btn mc-btn--success mc-btn--sm" onClick={() => onAction('start')}><IconPlay size={12} />Iniciar</button>
        ))}
        {can(bot.access, 'operate') && (
          <button className="mc-btn mc-btn--ghost mc-btn--sm" onClick={() => onAction('restart')}><IconRestart size={13} />Reiniciar</button>
        )}
        <button className="mc-btn mc-btn--ghost mc-btn--sm bot-card-open" onClick={onOpen}>Abrir<IconArrowRight size={13} /></button>
      </div>
    </div>
  )
}

export default function BotsPage() {
  const navigate = useNavigate()
  const [bots, setBots] = useState<Bot[]>([])
  const [loading, setLoading] = useState(true)
  const [showForm, setShowForm] = useState(false)
  const [showSecrets, setShowSecrets] = useState(false)
  const [saving, setSaving] = useState(false)

  const [name, setName] = useState('')
  const [source, setSource] = useState<BotSource>('upload')
  const [templates, setTemplates] = useState<BotTemplate[]>([])
  const [templateId, setTemplateId] = useState('')
  const [repo, setRepo] = useState('')
  const [subdir, setSubdir] = useState('')
  const [runCommand, setRunCommand] = useState('npm start')
  const [autostart, setAutostart] = useState(true)
  const [envRows, setEnvRows] = useState<Array<{ key: string; value: string }>>([{ key: '', value: '' }])

  const load = async () => {
    try {
      const data = await botsService.list()
      setBots(Array.isArray(data) ? data : [])
    } catch (err) {
      toast.error(getApiError(err, 'Error al cargar los bots'))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [])

  // Las plantillas se piden al abrir el formulario por primera vez
  useEffect(() => {
    if (!showForm || templates.length > 0) return
    botsService.templates().then(setTemplates).catch(() => {})
  }, [showForm, templates.length])

  const pickSource = (next: BotSource) => {
    setSource(next)
    if (next !== 'template') { setTemplateId(''); return }
    const first = templates[0]
    if (first) pickTemplate(first.id)
  }

  const pickTemplate = (id: string) => {
    setTemplateId(id)
    const tpl = templates.find(t => t.id === id)
    if (!tpl) return
    setRunCommand(tpl.runCommand)
    // Deja listas las variables que pide la plantilla (DISCORD_TOKEN…)
    setEnvRows(tpl.env.length ? tpl.env.map(key => ({ key, value: '' })) : [{ key: '', value: '' }])
  }

  const currentTemplate = templates.find(t => t.id === templateId)

  const action = async (id: number, kind: 'start' | 'stop' | 'restart') => {
    try {
      if (kind === 'start') await botsService.start(id)
      if (kind === 'stop') await botsService.stop(id)
      if (kind === 'restart') await botsService.restart(id)
      const map = { start: 'iniciado', stop: 'detenido', restart: 'reiniciado' } as const
      toast.success(`Bot ${map[kind]}`)
      load()
    } catch (err) {
      toast.error(getApiError(err, `Error al ${kind}`))
    }
  }

  const create = async () => {
    if (!name.trim()) { toast.error('Ingresa un nombre para el bot'); return }
    if (source === 'git' && !repo.trim()) { toast.error('Ingresa la URL del repositorio'); return }
    if (source === 'template' && !templateId) { toast.error('Elige una plantilla'); return }
    setSaving(true)
    const env: Record<string, string> = {}
    envRows.filter(r => r.key.trim()).forEach(r => { env[r.key.trim()] = r.value })
    try {
      await botsService.create({ name: name.trim(), source, repo: source === 'git' ? repo.trim() : undefined, subdir: source === 'git' && subdir.trim() ? subdir.trim() : undefined, template: source === 'template' ? templateId : undefined, runCommand: runCommand.trim() || 'npm start', autostart, env })
      toast.success('Bot creado correctamente')
      setShowForm(false)
      setName(''); setRepo(''); setSubdir(''); setEnvRows([{ key: '', value: '' }]); setAutostart(true)
      load()
    } catch (err) {
      toast.error(getApiError(err, 'Error al crear el bot'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <DashboardLayout>
      <div className="dashboard-content game-bots">

        <div className="page-header">
          <div>
            <h1 className="page-title">Bots</h1>
            <p className="page-subtitle">Hosting de bots 24/7 (Discord, automatizaciones y más)</p>
          </div>
          {isAdmin() && (
            <div className="bot-header-actions">
              <button className="btn btn-ghost" onClick={() => setShowSecrets(true)}>🔑 Secretos compartidos</button>
              <button className="btn btn-primary" onClick={() => setShowForm(v => !v)}>
                {showForm ? 'Cancelar' : '+ Nuevo Bot'}
              </button>
            </div>
          )}
        </div>

        {showSecrets && <SharedSecretsModal onClose={() => setShowSecrets(false)} />}

        <PageHelp id="bots">
            Cada bot corre como un proceso independiente en el servidor y se mantiene <strong>encendido 24/7</strong> (se reinicia solo si falla).
            Sube los archivos del bot o clona un repositorio Git, configura las variables (como el <code>DISCORD_TOKEN</code>) y presiona Iniciar.
          </PageHelp>

        {showForm && (
          <div className="card bot-form">
            <h3 className="bot-form-title">Nuevo Bot</h3>

            <div className="form-group">
              <label className="form-label">Nombre</label>
              <input className="input" value={name} onChange={e => setName(e.target.value)} placeholder="ej: BotDeDiscord" />
            </div>

            <div className="form-group">
              <label className="form-label">Origen de los archivos</label>
              <select className="input" value={source} onChange={e => pickSource(e.target.value as BotSource)}>
                <option value="upload">Subir archivos manualmente</option>
                <option value="git">Clonar repositorio Git</option>
                <option value="template" disabled={templates.length === 0}>Empezar con una plantilla</option>
              </select>
            </div>

            {source === 'template' && (
              <div className="form-group">
                <label className="form-label">Plantilla</label>
                <div className="bot-templates">
                  {templates.map(t => (
                    <button key={t.id} type="button"
                      className={`bot-template ${t.id === templateId ? 'is-active' : ''}`}
                      aria-pressed={t.id === templateId}
                      onClick={() => pickTemplate(t.id)}>
                      <span className="bot-template-head">
                        <strong>{t.name}</strong>
                        <span className={`bot-template-rt rt-${t.runtime}`}>{t.runtime === 'node' ? 'Node.js' : 'Python'}</span>
                      </span>
                      <span className="bot-template-desc">{t.description}</span>
                    </button>
                  ))}
                </div>
                {currentTemplate && currentTemplate.env.length > 0 && (
                  <p className="bot-template-hint">Completa abajo: {currentTemplate.env.map(k => <code key={k}>{k}</code>)}</p>
                )}
              </div>
            )}

            {source === 'git' && (<>
              <div className="form-group">
                <label className="form-label">URL del repositorio</label>
                <input className="input" value={repo} onChange={e => setRepo(e.target.value)} placeholder="https://github.com/usuario/bot.git" />
                {(() => {
                  const ref = parseRepoUrl(repo)
                  if (!ref.branch) return null
                  return (
                    <p className="bot-repo-hint">
                      Se clona <b>{ref.repo.replace(/^https:\/\//, '')}</b> (rama <b>{ref.branch}</b>)
                      {(subdir.trim() || ref.subdir) ? <> y el bot arranca desde la carpeta <b>{subdir.trim() || ref.subdir}</b></> : null}.
                    </p>
                  )
                })()}
              </div>
              <div className="form-group">
                <label className="form-label">Carpeta del bot dentro del repo <span className="bot-optional">(opcional)</span></label>
                <input className="input" value={subdir} onChange={e => setSubdir(e.target.value)}
                  placeholder={parseRepoUrl(repo).subdir ?? 'vacío = la raíz del repositorio'} />
              </div>
            </>)}

            <div className="form-group">
              <label className="form-label">Comando de inicio</label>
              <input className="input" value={runCommand} onChange={e => setRunCommand(e.target.value)} placeholder="npm start" />
            </div>

            <div className="form-group bot-form-env">
              <label className="form-label">Variables de entorno</label>
              <EnvFileDrop onText={(text, file) => {
                const pairs = parseDotEnv(text)
                if (!pairs.length) { toast.error(`${file} no tiene variables (formato CLAVE=valor)`); return }
                setEnvRows(rows => mergeEnvRows(rows, pairs))
                toast.success(`${pairs.length} variable${pairs.length === 1 ? '' : 's'} cargada${pairs.length === 1 ? '' : 's'} de ${file}`)
              }}>
              {envRows.map((row, i) => (
                <div key={i} className="bot-env-row">
                  <input className="input" placeholder="CLAVE" value={row.key}
                    onChange={e => { const c = [...envRows]; c[i] = { ...c[i], key: e.target.value }; setEnvRows(c) }} />
                  <input className="input" placeholder="valor" value={row.value}
                    onChange={e => { const c = [...envRows]; c[i] = { ...c[i], value: e.target.value }; setEnvRows(c) }} />
                  <button className="btn btn-ghost btn-icon" onClick={() => setEnvRows(envRows.filter((_, j) => j !== i))}>✕</button>
                </div>
              ))}
              <button className="btn btn-ghost btn-sm" onClick={() => setEnvRows([...envRows, { key: '', value: '' }])}>
                + Añadir variable
              </button>
              </EnvFileDrop>
            </div>

            <label className="bot-toggle">
              <input type="checkbox" checked={autostart} onChange={e => setAutostart(e.target.checked)} />
              <span>Iniciar automáticamente al arrancar el servidor</span>
            </label>

            <div className="bot-form-actions">
              <button className="btn btn-primary" onClick={create} disabled={saving}>
                {saving ? <span className="spinner" /> : 'Crear bot'}
              </button>
            </div>
          </div>
        )}

        {loading ? (
          <Skeleton count={3} height={150} className="bots-grid" />
        ) : bots.length === 0 && !showForm ? (
          <EmptyState
            title="Aún no tienes bots"
            description="Crea uno para hostear tu bot 24/7 (Discord u otros) desde archivos o un repositorio Git."
            actionLabel="+ Nuevo Bot"
            onAction={() => setShowForm(true)}
            icon={
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                <rect x="3" y="11" width="18" height="10" rx="2"/>
                <circle cx="12" cy="5" r="2"/>
                <path d="M12 7v4"/>
                <line x1="8" y1="16" x2="8" y2="16"/>
                <line x1="16" y1="16" x2="16" y2="16"/>
              </svg>
            }
          />
        ) : (
          <div className="bots-grid">
            {bots.map(bot => (
              <BotCard
                key={bot.id}
                bot={bot}
                onOpen={() => navigate(`/bots/${bot.id}`)}
                onAction={kind => action(bot.id, kind)}
              />
            ))}
          </div>
        )}

      </div>
    </DashboardLayout>
  )
}
