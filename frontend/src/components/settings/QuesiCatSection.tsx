// Ajustes del Quesi-Cat: qué lleva puesto, sonidos, ropa de temporada y tour
import { useEffect } from 'react'
import CatArt from '../cat/CatArt'
import { useCatPrefs, type CatPrefs } from '../../stores/catPrefsStore'
import { seasonOf, WEAR_LABEL, WEARABLE, type Wear } from '../../utils/catMood'
import { playCat } from '../../utils/catSounds'

export default function QuesiCatSection() {
  const { prefs, load, save, openTour } = useCatPrefs()
  useEffect(() => { void load() }, [load])
  const season = seasonOf(new Date())

  const pick = (wear: CatPrefs['wear']) => { void save({ wear }); if (prefs.sounds) playCat('meow') }
  const opts: (Wear | 'auto')[] = ['auto', 'none', ...WEARABLE]

  return (
    <div className="settings-card card" id="quesicat">
      <div className="settings-card-header">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 20V9l3-5 3 4h4l3-4 3 5v11z" /><path d="M9 13h.01M15 13h.01M10.5 16.5 12 17.5l1.5-1" />
        </svg>
        <span>Quesi-Cat</span>
      </div>
      <p className="audit-help">Elige qué lleva puesto el gato de la barra lateral. Solo lo ves tú.</p>
      <div className="qc-grid" role="group" aria-label="Accesorio">
        {opts.map((w) => (
          <button key={w} type="button" className="qc-opt" aria-pressed={prefs.wear === w} onClick={() => pick(w)}>
            {w === 'auto'
              ? <span className="qc-opt-auto" aria-hidden="true">⛏️</span>
              : <CatArt size={64} wear={w} />}
            <span>{w === 'auto' ? 'Según la sección' : WEAR_LABEL[w]}</span>
          </button>
        ))}
      </div>
      <div className="qc-toggles">
        <label className="qc-toggle">
          <input type="checkbox" checked={prefs.seasonal} onChange={(e) => void save({ seasonal: e.target.checked })} />
          <span>Ropa de temporada
            <small>{season ? `Hoy: ${season.title.replace(/[¡!]/g, '')} (${WEAR_LABEL[season.wear].toLowerCase()})` : 'Gorro en Navidad, sombrero en Halloween y más'}. Solo cuando no eliges algo arriba.</small>
          </span>
        </label>
        <label className="qc-toggle">
          <input type="checkbox" checked={prefs.sounds} onChange={(e) => { void save({ sounds: e.target.checked }); if (e.target.checked) playCat('meow') }} />
          <span>Sonidos
            <small>Maúlla cuando le haces cariño y suena una alerta cuando algo se cae.</small>
          </span>
        </label>
      </div>
      <div className="qc-actions">
        <button className="btn btn-ghost btn-sm" onClick={() => openTour(true)}>Ver el tour de bienvenida</button>
        {prefs.sounds && <button className="btn btn-ghost btn-sm" onClick={() => playCat('alert')}>Probar alerta</button>}
      </div>
    </div>
  )
}
