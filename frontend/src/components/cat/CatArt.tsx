// =========================================================
// Quesi-Cat — el gato del panel, dibujado a partir de Quesito.
// Cuadros en src/assets/quesicat (256×256, fondo transparente).
//
//  · respira (el cuerpo sube y baja muy poco)
//  · parpadea a ratos, a veces dos veces seguidas
//  · al pasar el mouse se pone contento
//  · en alerta se eriza y tiembla de vez en cuando
//  · con "movimiento reducido" queda quieto
// =========================================================

import { useEffect, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import idle1 from '../../assets/quesicat/idle-1.webp'
import blink from '../../assets/quesicat/blink.webp'
import happy from '../../assets/quesicat/happy.webp'
import alertImg from '../../assets/quesicat/alert.webp'
import sleep from '../../assets/quesicat/sleep.webp'
import pickaxe from '../../assets/quesicat/minecraft.webp'
import sword from '../../assets/quesicat/terraria.webp'
import headset from '../../assets/quesicat/headset.webp'
import antenna from '../../assets/quesicat/bot.webp'
import CatWear from './CatWear'
import type { Wear } from '../../utils/catMood'

export type CatAccessory = 'none' | 'pickaxe' | 'sword' | 'headset' | 'antenna'
export type CatMood = 'calm' | 'happy' | 'alert' | 'sleepy'

const ACCESSORY: Record<Exclude<CatAccessory, 'none'>, string> = { pickaxe, sword, headset, antenna }

/** Parpadeo cada 2,8–6 s; uno de cada cuatro es doble */
function useBlink(enabled: boolean): boolean {
  const [closed, setClosed] = useState(false)
  useEffect(() => {
    if (!enabled) return
    let t: ReturnType<typeof setTimeout>
    const close = (then: () => void) => {
      setClosed(true)
      t = setTimeout(() => { setClosed(false); then() }, 130)
    }
    const schedule = () => {
      t = setTimeout(() => {
        close(() => {
          if (Math.random() < 0.25) t = setTimeout(() => close(schedule), 160)
          else schedule()
        })
      }, 2800 + Math.random() * 3200)
    }
    schedule()
    return () => { clearTimeout(t); setClosed(false) }
  }, [enabled])
  return closed
}

export default function CatArt({
  size = 64,
  mood = 'calm',
  accessory = 'none',
  eyesClosed = false,
  look = { x: 0, y: 0 },
  wear = 'none',
  party = false,
}: {
  size?: number
  mood?: CatMood
  accessory?: CatAccessory
  eyesClosed?: boolean
  /** Hacia dónde se inclina (−1…1) */
  look?: { x: number; y: number }
  /** Ropa encima (solo en la pose sentada) */
  wear?: Wear
  /** Fiesta (código Konami) */
  party?: boolean
}) {
  const reduce = !!useReducedMotion()
  const [hover, setHover] = useState(false)

  // Cuadro base según el ánimo y el accesorio
  const base =
    mood === 'alert'  ? alertImg :
    mood === 'sleepy' ? sleep :
    accessory !== 'none' ? ACCESSORY[accessory] :
    mood === 'happy' ? happy : idle1
  const canBlink = base === idle1 && !reduce && !eyesClosed && !hover
  const blinking = useBlink(canBlink)

  // Cuadro que se ve ahora
  const frame =
    eyesClosed && (base === idle1 || base === happy) ? blink :
    hover && base === idle1 ? happy :
    blinking ? blink : base

  const lx = Math.max(-1, Math.min(1, look.x))
  const ly = Math.max(-1, Math.min(1, look.y))

  return (
    <span
      className={`cat-art cat-art--${mood}${reduce ? ' is-still' : ''}${party && !reduce ? ' is-party' : ''}`}
      style={{ width: size, height: size }}
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
      aria-hidden="true"
    >
      <span className="cat-art-body"
        style={{ transform: `translate(${lx * size * 0.04}px, ${ly * size * 0.02}px) rotate(${lx * 3}deg)` }}>
        <AnimatePresence initial={false} mode="popLayout">
          <motion.img
            key={base}
            src={frame}
            alt=""
            draggable={false}
            width={size}
            height={size}
            initial={reduce ? false : { opacity: 0, scale: 0.9, y: 4 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reduce ? undefined : { opacity: 0, scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 420, damping: 26, opacity: { duration: 0.15 } }}
          />
        </AnimatePresence>
        {(base === idle1 || base === happy) && <CatWear wear={wear} />}
      </span>
      {/* Precarga los cuadros que se cambian al vuelo */}
      <span className="cat-art-preload">
        <img src={blink} alt="" /><img src={happy} alt="" />
      </span>
    </span>
  )
}
