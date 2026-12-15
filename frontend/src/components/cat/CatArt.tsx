// =========================================================
// Dibujo de Quesi-Cat (SVG). Solo el arte: quien lo usa
// decide el ánimo y el accesorio. Respira y parpadea solo
// (salvo con "movimiento reducido").
// =========================================================

import { motion, useReducedMotion } from 'framer-motion'

export type CatAccessory = 'none' | 'pickaxe' | 'sword' | 'headset' | 'antenna' | 'glasses'
export type CatMood = 'calm' | 'happy' | 'alert' | 'sleepy'

const EASE = [0.37, 0, 0.63, 1] as const

export default function CatArt({
  size = 64,
  mood = 'calm',
  accessory = 'none',
  eyesClosed = false,
  look = { x: 0, y: 0 },
}: {
  size?: number
  mood?: CatMood
  accessory?: CatAccessory
  eyesClosed?: boolean
  /** Hacia dónde mira (−1…1) */
  look?: { x: number; y: number }
}) {
  const reduce = useReducedMotion()
  const alert = mood === 'alert'
  const lx = Math.max(-1, Math.min(1, look.x)) * 1.6
  const ly = Math.max(-1, Math.min(1, look.y)) * 1.2

  return (
    <svg width={size} height={size} viewBox="0 0 80 80" fill="none" aria-hidden="true" className={`cat-art cat-art--${mood}`}>
      {/* Respira: el cuerpo sube y baja muy poco */}
      <motion.g
        style={{ transformOrigin: '40px 72px' }}
        animate={reduce ? undefined : alert ? { x: [0, -1.5, 1.5, -1, 1, 0] } : { scaleY: [1, 1.025, 1] }}
        transition={alert
          ? { duration: 0.45, repeat: Infinity, repeatDelay: 2.6 }
          : { duration: 3.4, repeat: Infinity, ease: EASE }}
      >
        {/* Cola */}
        <motion.path
          d="M62 64c8-2 12-9 9-16"
          stroke="var(--cat-body)" strokeWidth="5" strokeLinecap="round"
          style={{ transformOrigin: '62px 64px' }}
          animate={reduce || alert ? undefined : { rotate: [0, 8, 0, -4, 0] }}
          transition={{ duration: 4.2, repeat: Infinity, ease: EASE }}
        />

        {/* Orejas (en alerta se van hacia atrás) */}
        <g style={{ transformOrigin: '24px 26px', transform: alert ? 'rotate(-18deg)' : undefined, transition: 'transform .25s cubic-bezier(.23,1,.32,1)' }}>
          <path d="M17 33 15.5 13.5c-.2-2.3 2.3-3.7 4.1-2.3L34 22" fill="var(--cat-body)" />
          <path d="M20.5 27.5 20 17l8.5 6.5" fill="var(--cat-ear)" />
        </g>
        <g style={{ transformOrigin: '56px 26px', transform: alert ? 'rotate(18deg)' : undefined, transition: 'transform .25s cubic-bezier(.23,1,.32,1)' }}>
          <path d="M63 33 64.5 13.5c.2-2.3-2.3-3.7-4.1-2.3L46 22" fill="var(--cat-body)" />
          <path d="M59.5 27.5 60 17l-8.5 6.5" fill="var(--cat-ear)" />
        </g>

        {/* Cabeza */}
        <path d="M12 46c0-15.5 12.3-26 28-26s28 10.5 28 26c0 13.3-12.5 22-28 22S12 59.3 12 46z" fill="var(--cat-body)" />
        {/* Mancha de queso en la frente */}
        <path d="M33 23.5h14l-7 9.5z" fill="var(--cat-patch)" />
        <circle cx="38" cy="26" r="1.3" fill="var(--cat-body)" />
        <circle cx="42.5" cy="27.2" r="0.9" fill="var(--cat-body)" />
        {/* Hocico */}
        <ellipse cx="40" cy="54" rx="10" ry="7" fill="var(--cat-muzzle)" />

        {/* Ojos */}
        <motion.g
          style={{ transformOrigin: '40px 44px' }}
          animate={reduce || eyesClosed || alert ? undefined : { scaleY: [1, 1, 0.1, 1] }}
          transition={{ duration: 4.6, times: [0, 0.94, 0.97, 1], repeat: Infinity }}
        >
          {eyesClosed || mood === 'sleepy' ? (
            <g stroke="var(--cat-ink)" strokeWidth="2.4" strokeLinecap="round">
              <path d="M26 44q4 3 8 0" /><path d="M46 44q4 3 8 0" />
            </g>
          ) : alert ? (
            <g>
              <circle cx="30" cy="43" r="5.2" fill="#fff" />
              <circle cx="50" cy="43" r="5.2" fill="#fff" />
              <circle cx="30" cy="43" r="2.6" fill="var(--cat-ink)" />
              <circle cx="50" cy="43" r="2.6" fill="var(--cat-ink)" />
            </g>
          ) : (
            <g transform={`translate(${lx} ${ly})`}>
              <ellipse cx="30" cy="43" rx="3" ry={mood === 'happy' ? 2.4 : 3.6} fill="var(--cat-ink)" />
              <ellipse cx="50" cy="43" rx="3" ry={mood === 'happy' ? 2.4 : 3.6} fill="var(--cat-ink)" />
              <circle cx="31.1" cy="41.6" r="1.1" fill="#fff" />
              <circle cx="51.1" cy="41.6" r="1.1" fill="#fff" />
            </g>
          )}
        </motion.g>

        {/* Mejillas */}
        <ellipse cx="22.5" cy="51" rx="3.6" ry="2.2" fill="var(--cat-blush)" />
        <ellipse cx="57.5" cy="51" rx="3.6" ry="2.2" fill="var(--cat-blush)" />

        {/* Nariz y boca */}
        <path d="M37.6 50.2h4.8c.6 0 .9.7.5 1.1l-2.4 2.2a.7.7 0 0 1-1 0l-2.4-2.2c-.4-.4-.1-1.1.5-1.1z" fill="var(--cat-nose)" />
        {alert ? (
          <ellipse cx="40" cy="58.2" rx="2.2" ry="2.6" fill="var(--cat-ink)" />
        ) : (
          <path d="M40 53.8v1.6m0 0q-2.6 2.6-5 .4m5-.4q2.6 2.6 5 .4" stroke="var(--cat-ink)" strokeWidth="1.6" strokeLinecap="round" />
        )}

        {/* Bigotes */}
        <g stroke="var(--cat-whisker)" strokeWidth="1.3" strokeLinecap="round">
          <path d="M27 53 15 51.5M27 56 16 57.5M53 53l12-1.5M53 56l11 1.5" />
        </g>

        <Accessory kind={accessory} />
      </motion.g>
    </svg>
  )
}

function Accessory({ kind }: { kind: CatAccessory }) {
  switch (kind) {
    case 'pickaxe':
      // Pico apoyado al lado
      return (
        <g transform="translate(58 50) rotate(-20)">
          <rect x="-1.4" y="-2" width="2.8" height="22" rx="1.2" fill="#8a5a2b" />
          <path d="M-11 -1c6-6 16-6 22 0l-2 2c-5-4-13-4-18 0z" fill="#9fb2c4" stroke="#5f7386" strokeWidth=".8" />
        </g>
      )
    case 'sword':
      return (
        <g transform="translate(61 48) rotate(30)">
          <path d="M-1.6 -18h3.2l.8 16h-4.8z" fill="#cfe7ea" stroke="#6aa9ae" strokeWidth=".8" />
          <rect x="-5.5" y="-2.5" width="11" height="2.6" rx="1.2" fill="#3fb8a4" />
          <rect x="-1.2" y="0" width="2.4" height="7" rx="1" fill="#6b4a2b" />
        </g>
      )
    case 'headset':
      return (
        <g>
          <path d="M14 42c0-15 11.6-24 26-24s26 9 26 24" stroke="#2c3550" strokeWidth="3.4" strokeLinecap="round" />
          <rect x="8" y="38" width="8" height="13" rx="3.5" fill="#5b8cff" />
          <rect x="64" y="38" width="8" height="13" rx="3.5" fill="#5b8cff" />
          <path d="M12 51q0 8 10 9" stroke="#2c3550" strokeWidth="1.8" strokeLinecap="round" />
          <circle cx="23" cy="60" r="2" fill="#2c3550" />
        </g>
      )
    case 'antenna':
      return (
        <g>
          <path d="M40 22V10" stroke="#6b5fa8" strokeWidth="2" strokeLinecap="round" />
          <circle cx="40" cy="8.5" r="3.4" fill="#a28bfa" />
          <circle cx="41" cy="7.5" r="1" fill="#fff" opacity=".8" />
        </g>
      )
    case 'glasses':
      return (
        <g stroke="var(--cat-ink)" strokeWidth="1.8">
          <circle cx="30" cy="43" r="6.4" fill="rgba(255,255,255,.12)" />
          <circle cx="50" cy="43" r="6.4" fill="rgba(255,255,255,.12)" />
          <path d="M36.4 43h7.2" />
        </g>
      )
    default:
      return null
  }
}
