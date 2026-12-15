// =========================================================
// QUESI-CAT — La mascota del panel (barra lateral)
// Lleva el accesorio de la sección abierta y avisa con un
// globo cuando algo se cae (bots, servidores, CPU/RAM/disco).
// Si hay un problema, al hacer clic te lleva a él.
// =========================================================

import { AnimatePresence, motion } from 'framer-motion'
import { useNavigate } from 'react-router-dom'
import CatArt, { type CatAccessory } from './cat/CatArt'
import { useQuesiCatStore, type QuesiCatAlert, type QuesiCatRouteMode } from '../stores/quesiCatStore'

const ROUTE_CONF: Record<QuesiCatRouteMode, { accessory: CatAccessory; title: string; text: string }> = {
  neutral:   { accessory: 'none',    title: 'Todo en orden',     text: 'Vigilando el servidor' },
  minecraft: { accessory: 'pickaxe', title: 'Modo minero',       text: 'Cuidando tus mundos' },
  terraria:  { accessory: 'sword',   title: 'Listo para pelear', text: 'Atento a Terraria' },
  teamspeak: { accessory: 'headset', title: 'Escuchando',        text: 'Canales de voz al día' },
  bots:      { accessory: 'antenna', title: 'Señal de bots',     text: 'Reviso que sigan vivos' },
  web:       { accessory: 'glasses', title: 'Revisando páginas', text: 'Sitios y certificados' },
  database:  { accessory: 'glasses', title: 'Ordenando datos',   text: 'Bases y respaldos' },
}

const KIND_LABEL: Record<QuesiCatAlert['kind'], string> = {
  bot: 'Bot', minecraft: 'Minecraft', terraria: 'Terraria', teamspeak: 'TeamSpeak', system: 'Servidor',
}

/** Ruta donde se ve el problema */
function alertPath(a: QuesiCatAlert): string {
  switch (a.kind) {
    case 'bot':       return a.id ? `/bots/${a.id}` : '/bots'
    case 'minecraft': return a.id ? `/minecraft/${a.id}` : '/minecraft'
    case 'terraria':  return '/terraria'
    case 'teamspeak': return '/teamspeak'
    default:          return '/monitoring'
  }
}

export default function QuesiCat() {
  const navigate = useNavigate()
  const { routeMode, hasError, alerts, eyes } = useQuesiCatStore()
  const conf = ROUTE_CONF[routeMode] ?? ROUTE_CONF.neutral
  const alert = hasError && alerts.length > 0
  const first = alerts[0]

  const title = alert ? (alerts.length === 1 ? '¡Algo se cayó!' : `${alerts.length} problemas`) : conf.title
  const text = alert
    ? `${KIND_LABEL[first.kind]} · ${first.name}${first.detail ? ` — ${first.detail}` : ''}`
    : conf.text

  const body = (
    <>
      <span className="qcat-art">
        <CatArt size={52} mood={alert ? 'alert' : 'calm'} accessory={alert ? 'none' : conf.accessory}
          eyesClosed={eyes === 'closed'} />
        <AnimatePresence>
          {alert && (
            <motion.span className="qcat-bang" aria-hidden="true"
              initial={{ scale: 0, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 500, damping: 22 }}>!</motion.span>
          )}
        </AnimatePresence>
      </span>
      <AnimatePresence mode="wait" initial={false}>
        <motion.span key={`${alert}-${routeMode}-${alerts.length}`} className="qcat-bubble"
          initial={{ opacity: 0, x: -4 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 4 }}
          transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}>
          <span className="qcat-title">{title}</span>
          <span className="qcat-text" title={text}>{text}</span>
        </motion.span>
      </AnimatePresence>
    </>
  )

  return (
    <div role="status" aria-live="polite" aria-atomic="true">
      {alert ? (
        <button type="button" className="qcat qcat--alert" onClick={() => navigate(alertPath(first))}
          aria-label={`${title}: ${text}. Ir al problema`}>
          {body}
        </button>
      ) : (
        <div className="qcat">{body}</div>
      )}
    </div>
  )
}
