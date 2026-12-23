// =========================================================
// QUESI-CAT — La mascota del panel (barra lateral)
// · Lleva el accesorio de la sección abierta, o el que elegiste
// · Avisa con un globo cuando algo se cae (clic → te lleva)
// · Se alegra cuando todo vuelve a la normalidad o hay gente jugando
// · Duerme de madrugada y se viste para las fechas especiales
// · Clic cuando está tranquilo: le haces cariño
// =========================================================

import { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { useNavigate } from 'react-router-dom'
import CatArt, { type CatAccessory, type CatMood } from './cat/CatArt'
import { useQuesiCatStore, type QuesiCatAlert, type QuesiCatRouteMode } from '../stores/quesiCatStore'
import { useCatPrefs } from '../stores/catPrefsStore'
import { useMaintenanceStore } from '../stores/maintenanceStore'
import { getFleet, isOnline } from '../services/fleet'
import { dayPart, GREETING, PET_LINES, seasonOf, type Wear } from '../utils/catMood'
import { playCat } from '../utils/catSounds'

const ROUTE_CONF: Record<QuesiCatRouteMode, { accessory: CatAccessory; title: string; text: string }> = {
  neutral:   { accessory: 'none',    title: 'Todo en orden',     text: 'Vigilando el servidor' },
  minecraft: { accessory: 'pickaxe', title: 'Modo minero',       text: 'Cuidando tus mundos' },
  terraria:  { accessory: 'sword',   title: 'Listo para pelear', text: 'Atento a Terraria' },
  teamspeak: { accessory: 'headset', title: 'Escuchando',        text: 'Canales de voz al día' },
  bots:      { accessory: 'antenna', title: 'Señal de bots',     text: 'Reviso que sigan vivos' },
  web:       { accessory: 'none',    title: 'Revisando páginas', text: 'Sitios y certificados' },
  database:  { accessory: 'none',    title: 'Ordenando datos',   text: 'Bases y respaldos' },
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

/** Gente jugando ahora (se revisa cada minuto) */
function usePlayers(): { total: number; where: string[] } {
  const [st, setSt] = useState<{ total: number; where: string[] }>({ total: 0, where: [] })
  useEffect(() => {
    let alive = true
    const load = () => {
      if (document.hidden) return
      getFleet().then((list) => {
        if (!alive) return
        const busy = list.filter((s) => isOnline(s) && (s.players ?? 0) > 0)
        setSt({ total: busy.reduce((n, s) => n + (s.players ?? 0), 0), where: busy.map((s) => s.name) })
      }).catch(() => {})
    }
    load()
    const t = setInterval(load, 60_000)
    return () => { alive = false; clearInterval(t) }
  }, [])
  return st
}

export default function QuesiCat() {
  const navigate = useNavigate()
  const { routeMode, hasError, alerts, eyes } = useQuesiCatStore()
  const { prefs, flash, partyUntil, load, say } = useCatPrefs()
  const maintenance = useMaintenanceStore((s) => !!s.info?.on)
  const players = usePlayers()
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => { void load() }, [load])

  // Reloj: cada 30 s, y justo cuando termina una reacción o la fiesta
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [])
  const nextEnd = Math.max(flash?.until ?? 0, partyUntil)
  useEffect(() => {
    const wait = nextEnd - Date.now()
    if (wait <= 0) return
    const t = setTimeout(() => setNow(Date.now()), wait + 50)
    return () => clearTimeout(t)
  }, [nextEnd])

  // Reacciona cuando algo se cae o vuelve
  const alert = hasError && alerts.length > 0
  const prevAlert = useRef(alert)
  useEffect(() => {
    if (prevAlert.current === alert) return
    prevAlert.current = alert
    if (alert) { if (prefs.sounds) playCat('alert') }
    else {
      say('¡Todo volvió a la normalidad!', 'Ya no hay nada caído 😺', 6000)
      if (prefs.sounds) playCat('happy')
    }
  }, [alert, prefs.sounds, say])

  const date = new Date(now)
  const season = prefs.seasonal ? seasonOf(date) : null
  const part = dayPart(date)
  const party = partyUntil > now
  const flashOn = flash && flash.until > now ? flash : null
  const conf = ROUTE_CONF[routeMode] ?? ROUTE_CONF.neutral
  const neutral = routeMode === 'neutral'
  const first = alerts[0]

  // Ropa: la elegida, o la de la sección (+ la de temporada)
  const chosen = prefs.wear !== 'auto'
  const accessory: CatAccessory = chosen ? 'none' : conf.accessory
  let wear: Wear = chosen ? (prefs.wear as Wear) : 'none'
  if (wear === 'none' && season) wear = season.wear
  if (party) wear = 'party'

  // Qué dice y cómo se ve (de más a menos importante)
  let mood: CatMood = 'calm'
  let title = conf.title
  let text = neutral ? `${GREETING[part]} · vigilando` : conf.text
  if (alert) {
    mood = 'alert'
    title = alerts.length === 1 ? '¡Algo se cayó!' : `${alerts.length} problemas`
    text = `${KIND_LABEL[first.kind]} · ${first.name}${first.detail ? ` — ${first.detail}` : ''}`
  } else if (party) {
    mood = 'happy'; title = '¡Fiesta gatuna!'; text = 'Encontraste el secreto 🐾'
  } else if (flashOn) {
    mood = flashOn.mood; title = flashOn.title; text = flashOn.text
  } else if (maintenance) {
    mood = 'sleepy'; title = 'En mantenimiento'; text = 'Descanso mientras lo arreglas'
  } else if (players.total > 0) {
    mood = 'happy'
    title = players.total === 1 ? '1 persona jugando' : `${players.total} jugando`
    text = `En ${players.where.slice(0, 2).join(' y ')}${players.where.length > 2 ? ` y ${players.where.length - 2} más` : ''}`
  } else if (part === 'late' && neutral) {
    mood = 'sleepy'; title = 'Zzz…'; text = GREETING.late
  } else if (season && neutral) {
    title = season.title; text = season.text
  }

  const pet = () => {
    if (alert) { navigate(alertPath(first)); return }
    say(mood === 'sleepy' ? '¿Eh? ¡Estoy despierto!' : '¡Prrr!', PET_LINES[Math.floor(Math.random() * PET_LINES.length)], 3500)
    if (prefs.sounds) playCat('meow')
  }

  const key = `${mood}-${title}-${text}`
  return (
    <div role="status" aria-live="polite" aria-atomic="true">
      <button type="button" className={`qcat ${alert ? 'qcat--alert' : ''} ${party ? 'qcat--party' : ''}`} onClick={pet}
        aria-label={alert ? `${title}: ${text}. Ir al problema` : `${title}: ${text}. Hacerle cariño al gato`}
        data-tour="cat">
        <span className="qcat-art">
          <CatArt size={56} mood={alert ? 'alert' : mood} accessory={alert ? 'none' : accessory}
            eyesClosed={eyes === 'closed'} wear={alert ? 'none' : wear} party={party} />
          <AnimatePresence>
            {alert && (
              <motion.span className="qcat-bang" aria-hidden="true"
                initial={{ scale: 0, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0, opacity: 0 }}
                transition={{ type: 'spring', stiffness: 500, damping: 22 }}>!</motion.span>
            )}
          </AnimatePresence>
        </span>
        <AnimatePresence mode="wait" initial={false}>
          <motion.span key={key} className="qcat-bubble"
            initial={{ opacity: 0, x: -4 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 4 }}
            transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}>
            <span className="qcat-title">{title}</span>
            <span className="qcat-text" title={text}>{text}</span>
          </motion.span>
        </AnimatePresence>
      </button>
    </div>
  )
}
