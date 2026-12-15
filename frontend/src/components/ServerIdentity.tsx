// =========================================================
// Encabezado común de las tarjetas de servidor:
// ícono de la sección (en su color) con el estado encima,
// nombre y una línea de detalle.
// =========================================================

import { IconBot, IconDatabase, IconGlobe, IconMinecraft, IconTeamSpeak, IconTerraria, type GameKind } from './icons'

const GAME_ICON = { minecraft: IconMinecraft, terraria: IconTerraria, teamspeak: IconTeamSpeak, bots: IconBot, database: IconDatabase, web: IconGlobe }

export type ServerState = 'online' | 'offline' | 'starting' | 'stopping' | 'crashed' | 'installing' | string

const STATE_LABEL: Record<string, string> = {
  online: 'En línea',
  offline: 'Apagado',
  starting: 'Encendiendo',
  stopping: 'Apagando',
  crashed: 'Caído',
  installing: 'Instalando',
}

function stateLabel(state: ServerState): string {
  return STATE_LABEL[state] ?? state
}

export default function ServerIdentity({ game, state, name, meta }: {
  game: GameKind
  state: ServerState
  name: string
  meta?: React.ReactNode
}) {
  const Icon = GAME_ICON[game]
  return (
    <div className="srv-id">
      <span className={`srv-icon srv-icon--${game}`}>
        <Icon size={18} />
        <span className={`srv-state srv-state--${state}`} role="img" aria-label={stateLabel(state)} />
      </span>
      <div className="srv-id-text">
        <div className="srv-name" title={name}>{name}</div>
        {meta && <div className="srv-meta">{meta}</div>}
      </div>
    </div>
  )
}

/** Pastilla de estado (texto + punto) */
export function StatePill({ state }: { state: ServerState }) {
  return (
    <span className={`srv-pill srv-pill--${state}`}>
      <span className="srv-pill-dot" />
      {stateLabel(state)}
    </span>
  )
}
