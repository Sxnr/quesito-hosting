// Tour de bienvenida: Quesi-Cat muestra las partes del panel.
// Sale solo la primera vez; se puede repetir desde Ajustes.
import { useCallback, useEffect, useLayoutEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import CatArt from './CatArt'
import { useCatPrefs } from '../../stores/catPrefsStore'
import { playCat } from '../../utils/catSounds'

interface Step { target?: string; title: string; text: React.ReactNode }

const STEPS: Step[] = [
  { title: '¡Hola! Soy Quesi-Cat', text: 'Cuido los servidores de esta casa. Te muestro el panel en un minuto (puedes saltarlo cuando quieras).' },
  { target: '.sidebar-nav', title: 'Las secciones', text: 'Aquí están los juegos, los bots y todo lo demás. Solo ves lo que te compartieron.' },
  { target: '.sidebar-search, .mobile-search-btn', title: 'Buscar y hacer', text: <>Con <kbd className="tour-kbd">Ctrl</kbd> + <kbd className="tour-kbd">K</kbd> encuentras cualquier servidor o acción sin hacer clic. Con <kbd className="tour-kbd">?</kbd> ves todos los atajos.</> },
  { target: '.bell-btn', title: 'La campanita', text: 'Te aviso aquí si algo se cae, si entraron a tu cuenta desde otro lugar o si instalaron el mod que pediste.' },
  { target: '[data-tour="cat"]', title: 'Yo', text: 'Si algo se cae me erizo: hazme clic y te llevo al problema. Si todo está bien, hazme cariño. Puedes vestirme en Ajustes.' },
  { target: '.sidebar-item[aria-label="Comunidad"]', title: 'Comunidad', text: 'Chatea con los demás (escribe @nombre para avisarle a alguien) y pide mods para los servidores.' },
  { target: '.sidebar-user-actions', title: 'Ajustes y tema', text: 'Cambia tu contraseña, mira dónde está abierta tu cuenta y elige modo claro u oscuro. ¡Eso es todo, a jugar!' },
]

/** Primer elemento visible que coincide */
function find(sel?: string): DOMRect | null {
  if (!sel) return null
  for (const el of Array.from(document.querySelectorAll(sel))) {
    const r = el.getBoundingClientRect()
    if (r.width > 0 && r.height > 0 && r.right > 0 && r.left < window.innerWidth && r.bottom > 0 && r.top < window.innerHeight) return r
  }
  return null
}

export default function WelcomeTour() {
  const { tourOpen, openTour, prefs, loaded, save } = useCatPrefs()
  const [i, setI] = useState(0)
  const [rect, setRect] = useState<DOMRect | null>(null)
  const step = STEPS[i]

  // Primera vez: se abre solo
  useEffect(() => {
    if (!loaded || prefs.tourDone) return
    const t = setTimeout(() => openTour(true), 900)
    return () => clearTimeout(t)
  }, [loaded, prefs.tourDone, openTour])

  const measure = useCallback(() => setRect(find(step?.target)), [step])
  useLayoutEffect(() => {
    if (!tourOpen) return
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [tourOpen, measure])

  const close = useCallback(() => {
    openTour(false); setI(0)
    if (!prefs.tourDone) void save({ tourDone: true })
  }, [openTour, prefs.tourDone, save])

  const next = useCallback(() => {
    if (prefs.sounds) playCat('tour')
    if (i >= STEPS.length - 1) close(); else setI(i + 1)
  }, [i, close, prefs.sounds])

  useEffect(() => {
    if (!tourOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
      else if (e.key === 'ArrowRight' || e.key === 'Enter') { e.preventDefault(); next() }
      else if (e.key === 'ArrowLeft') setI((n) => Math.max(0, n - 1))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [tourOpen, close, next])

  if (!tourOpen || !step) return null

  // Tarjeta al lado del elemento (o al centro)
  const W = Math.min(340, window.innerWidth - 24)
  let pos: React.CSSProperties = { left: (window.innerWidth - W) / 2, top: Math.max(12, window.innerHeight / 2 - 120) }
  if (rect) {
    const right = rect.right + 16
    if (right + W < window.innerWidth) pos = { left: right, top: Math.min(Math.max(12, rect.top), window.innerHeight - 240) }
    else pos = { left: Math.max(12, Math.min(rect.left, window.innerWidth - W - 12)), top: rect.bottom + 14 < window.innerHeight - 220 ? rect.bottom + 14 : Math.max(12, rect.top - 230) }
  }
  const pad = 6

  return createPortal(
    <div className="tour-backdrop" role="dialog" aria-modal="true" aria-labelledby="tour-title">
      <div className="tour-hole" style={rect
        ? { left: rect.left - pad, top: rect.top - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 }
        : { left: '50%', top: '50%', width: 0, height: 0 }} />
      <div className="tour-card" style={pos}>
        <div className="tour-head">
          <CatArt size={52} mood={i === 0 || i === STEPS.length - 1 ? 'happy' : 'calm'} />
          <h3 id="tour-title">{step.title}</h3>
        </div>
        <p>{step.text}</p>
        <div className="tour-foot">
          <span className="tour-dots" aria-label={`Paso ${i + 1} de ${STEPS.length}`}>
            {STEPS.map((_, n) => <i key={n} className={n === i ? 'on' : ''} />)}
          </span>
          {i < STEPS.length - 1 && <button className="btn btn-ghost btn-sm" onClick={close}>Saltar</button>}
          {i > 0 && <button className="btn btn-ghost btn-sm" onClick={() => setI(i - 1)}>Atrás</button>}
          <button className="btn btn-primary btn-sm" onClick={next} autoFocus>{i === STEPS.length - 1 ? '¡Listo!' : 'Siguiente'}</button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
