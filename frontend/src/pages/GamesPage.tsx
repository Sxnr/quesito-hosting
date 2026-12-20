// =========================================================
// MÁS JUEGOS — Sección "Próximamente"
// Muestra los juegos que vienen y deja marcar "Me interesa"
// para decidir cuál agregar primero. Arriba, los que ya están.
// =========================================================

import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import DashboardLayout from '../layouts/DashboardLayout'
import PageHelp from '../components/PageHelp'
import { api, getApiError } from '../services/api'
import { toast } from '../components/Toast'
import { IconMinecraft, IconTerraria, IconTeamSpeak, IconUsers, IconMemory } from '../components/icons'

interface UpcomingGame {
  id: string
  name: string
  genre: string
  about: string
  features: string[]
  players: string
  ramGb: number
  ports: string
  stage: 'planned' | 'idea'
  color: string
  votes: number
  mine: boolean
  voters?: string[]
}

const READY = [
  { id: 'minecraft', name: 'Minecraft', path: '/minecraft', hue: 'var(--hue-minecraft)', icon: <IconMinecraft size={18} /> },
  { id: 'terraria', name: 'Terraria', path: '/terraria', hue: 'var(--hue-terraria)', icon: <IconTerraria size={18} /> },
  { id: 'teamspeak', name: 'TeamSpeak', path: '/teamspeak', hue: 'var(--hue-teamspeak)', icon: <IconTeamSpeak size={18} /> },
]

const STAGE_LABEL = { planned: 'En la lista', idea: 'Idea' } as const

function initials(name: string) {
  const words = name.replace(/[^\p{L}\p{N} ]/gu, '').split(/\s+/).filter(Boolean)
  return (words.length > 1 ? words[0][0] + words[1][0] : name.slice(0, 2)).toUpperCase()
}

export default function GamesPage() {
  const navigate = useNavigate()
  const [games, setGames] = useState<UpcomingGame[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    api.get('/api/games/upcoming')
      .then((r) => setGames(r.data.games))
      .catch((e) => setError(getApiError(e)))
  }, [])

  // Más votados primero; a igualdad, los que ya están en la lista
  const sorted = useMemo(() => [...(games ?? [])].sort((a, b) =>
    b.votes - a.votes || (a.stage === b.stage ? 0 : a.stage === 'planned' ? -1 : 1)), [games])

  const vote = async (g: UpcomingGame) => {
    setBusy(g.id)
    try {
      const { data } = await api.post(`/api/games/upcoming/${g.id}/vote`)
      const r = await api.get('/api/games/upcoming')
      setGames(r.data.games)
      if (data.mine) toast.success(`Anotado: te interesa ${g.name}`)
    } catch (e) {
      toast.error(getApiError(e))
    } finally {
      setBusy(null)
    }
  }

  return (
    <DashboardLayout>
      <div className="dashboard-content">
        <div className="page-header">
          <div>
            <h1 className="page-title">Más juegos</h1>
            <p className="page-subtitle">Los juegos que ya puedes hospedar y los que vienen</p>
          </div>
        </div>

        <PageHelp id="games">
          Estos juegos todavía no se pueden crear desde el panel. Marca <b>Me interesa</b> en los que quieras
          jugar: los más pedidos se agregan primero. Cada tarjeta dice cuánta RAM necesita y cuántos puertos
          habría que abrir en el router.
        </PageHelp>

        <section className="gm-ready" aria-label="Ya disponibles">
          <span className="gm-ready-label">Ya disponibles</span>
          {READY.map((r) => (
            <button key={r.id} className="gm-ready-item" style={{ '--gm-hue': r.hue } as React.CSSProperties}
              onClick={() => navigate(r.path)}>
              <span className="gm-ready-icon">{r.icon}</span>{r.name}
            </button>
          ))}
        </section>

        <h2 className="gm-title">Próximamente</h2>
        {error && <div className="login-error">{error}</div>}
        {!games && !error && <div className="gm-grid">{[0, 1, 2].map((i) => <div key={i} className="card gm-card gm-card--ghost" />)}</div>}

        {games && (
          <div className="gm-grid">
            {sorted.map((g) => (
              <article key={g.id} className="card gm-card" style={{ '--gm-hue': g.color } as React.CSSProperties}>
                <header className="gm-head">
                  <span className="gm-tile" aria-hidden="true">{initials(g.name)}</span>
                  <div className="gm-head-text">
                    <h3>{g.name}</h3>
                    <span>{g.genre}</span>
                  </div>
                  <span className={`gm-stage gm-stage--${g.stage}`}>{STAGE_LABEL[g.stage]}</span>
                </header>

                <p className="gm-about">{g.about}</p>

                <ul className="gm-features">
                  {g.features.map((f) => <li key={f}>{f}</li>)}
                </ul>

                <div className="gm-specs">
                  <span title="Jugadores"><IconUsers size={13} /> {g.players}</span>
                  <span title="RAM recomendada"><IconMemory size={13} /> {g.ramGb} GB de RAM</span>
                  <span className="gm-ports" title="Puertos a abrir en el router">{g.ports}</span>
                </div>

                <footer className="gm-foot">
                  <button className={`btn btn-sm ${g.mine ? 'btn-primary' : 'btn-ghost'}`}
                    aria-pressed={g.mine} disabled={busy === g.id} onClick={() => vote(g)}>
                    {g.mine ? '✓ Me interesa' : 'Me interesa'}
                  </button>
                  <span className="gm-votes" title={g.voters?.length ? g.voters.join(', ') : undefined}>
                    {g.votes === 0 ? 'Nadie todavía' : g.votes === 1 ? '1 interesado' : `${g.votes} interesados`}
                  </span>
                </footer>
              </article>
            ))}
          </div>
        )}
      </div>
    </DashboardLayout>
  )
}
