// Easter egg: el código Konami (↑↑↓↓←→←→BA) arma una fiesta gatuna
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useCatPrefs } from '../../stores/catPrefsStore'
import { konamiStep, KONAMI } from '../../utils/catMood'
import { playCat } from '../../utils/catSounds'
import { toast } from '../Toast'

interface Paw { id: number; left: number; delay: number; dur: number; rot: number; char: string }
const CHARS = ['🐾', '🐾', '🐾', '😺', '🐟', '🧶']

export default function CatEasterEgg() {
  const party = useCatPrefs((s) => s.party)
  const sounds = useCatPrefs((s) => s.prefs.sounds)
  const [paws, setPaws] = useState<Paw[]>([])
  const progress = useRef(0)

  useEffect(() => {
    let clear: ReturnType<typeof setTimeout> | undefined
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
      progress.current = konamiStep(progress.current, e.key)
      if (progress.current < KONAMI.length) return
      progress.current = 0
      party()
      if (sounds) playCat('party')
      toast.success('¡Fiesta gatuna! 🐾 Encontraste el secreto')
      setPaws(Array.from({ length: 36 }, (_, n) => ({
        id: Date.now() + n, left: Math.random() * 100, delay: Math.random() * 2.5, dur: 3 + Math.random() * 3,
        rot: (Math.random() - 0.5) * 720, char: CHARS[n % CHARS.length],
      })))
      clearTimeout(clear)
      clear = setTimeout(() => setPaws([]), 9000)
    }
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('keydown', onKey); clearTimeout(clear) }
  }, [party, sounds])

  if (!paws.length) return null
  return createPortal(
    <div className="qcat-paws" aria-hidden="true">
      {paws.map((p) => (
        <span key={p.id} className="qcat-paw"
          style={{ left: `${p.left}%`, animationDelay: `${p.delay}s`, animationDuration: `${p.dur}s`, ['--rot' as string]: `${p.rot}deg` }}>
          {p.char}
        </span>
      ))}
    </div>,
    document.body,
  )
}
