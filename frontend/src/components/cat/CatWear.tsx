// Accesorios del Quesi-Cat: se dibujan encima del gato (misma escala 256×256)
import type { Wear } from '../../utils/catMood'

const S = { stroke: '#2a1d12', strokeWidth: 3, strokeLinejoin: 'round' as const }

function Shape({ wear }: { wear: Wear }) {
  switch (wear) {
    case 'tophat':
      return (
        <g transform="rotate(-8 145 40)">
          <rect x="121" y="2" width="48" height="38" rx="3" fill="#2b2b33" {...S} />
          <rect x="121" y="28" width="48" height="8" fill="#f3a531" />
          <ellipse cx="145" cy="41" rx="38" ry="7" fill="#2b2b33" {...S} />
        </g>
      )
    case 'crown':
      return (
        <g>
          <path d="M116 42 L116 16 L131 28 L145 6 L159 28 L174 16 L174 42 Z" fill="#f7c948" {...S} />
          <circle cx="145" cy="33" r="5" fill="#e0456b" {...S} strokeWidth={2} />
          <circle cx="127" cy="36" r="3.5" fill="#3fa7e0" {...S} strokeWidth={2} />
          <circle cx="163" cy="36" r="3.5" fill="#3fa7e0" {...S} strokeWidth={2} />
        </g>
      )
    case 'party':
      return (
        <g transform="rotate(10 145 40)">
          <path d="M122 42 L146 -6 L170 42 Z" fill="#7c5cff" {...S} />
          <path d="M131 24 L161 24 M126 34 L166 34 M137 12 L155 12" stroke="#ffd447" strokeWidth={5} />
          <circle cx="146" cy="-8" r="7" fill="#ff5fa2" {...S} strokeWidth={2} />
        </g>
      )
    case 'santa':
      return (
        <g>
          <path d="M116 40 C120 10 160 -2 190 10 C204 16 210 28 206 40 L196 30 C186 22 176 22 174 40 Z" fill="#d7263d" {...S} />
          <rect x="110" y="32" width="72" height="14" rx="7" fill="#fff" {...S} />
          <circle cx="207" cy="42" r="9" fill="#fff" {...S} />
        </g>
      )
    case 'witch':
      return (
        <g>
          <path d="M122 40 L140 0 C146 -10 160 -12 168 -6 C158 -4 152 4 152 14 L170 40 Z" fill="#3b2a5c" {...S} />
          <rect x="124" y="30" width="44" height="7" fill="#8bd46a" />
          <ellipse cx="146" cy="41" rx="50" ry="8" fill="#3b2a5c" {...S} />
        </g>
      )
    case 'bow':
      return (
        <g transform="rotate(-15 184 38)">
          <path d="M184 38 L164 26 L164 50 Z" fill="#ff6fa8" {...S} />
          <path d="M184 38 L204 26 L204 50 Z" fill="#ff6fa8" {...S} />
          <circle cx="184" cy="38" r="6" fill="#ff9cc4" {...S} />
        </g>
      )
    case 'glasses':
      return (
        <g fill="rgba(170,210,255,.18)" {...S} strokeWidth={4}>
          <circle cx="121" cy="83" r="17" />
          <circle cx="170" cy="83" r="17" />
          <path d="M138 81 Q145.5 75 153 81" fill="none" />
          <path d="M104 80 L92 74 M187 80 L199 74" fill="none" />
        </g>
      )
    case 'scarf':
      return (
        <g>
          <path d="M100 118 C120 136 170 136 192 118 L194 134 C170 152 122 152 98 134 Z" fill="#d7263d" {...S} />
          <path d="M164 140 L160 186 L182 184 L180 136 Z" fill="#d7263d" {...S} />
          <path d="M118 132 L118 146 M140 136 L140 150 M162 162 L180 162 M161 174 L181 174" stroke="#fff" strokeWidth={4} />
        </g>
      )
    case 'flower':
      return (
        <g transform="translate(108 38)">
          {[0, 72, 144, 216, 288].map((a) => (
            <ellipse key={a} cx="0" cy="-9" rx="6" ry="9" fill="#ffffff" {...S} strokeWidth={2} transform={`rotate(${a})`} />
          ))}
          <circle r="5" fill="#ffc43d" {...S} strokeWidth={2} />
        </g>
      )
    case 'heart':
      return (
        <path d="M206 58 C192 46 188 34 196 28 C202 24 206 28 206 32 C206 28 210 24 216 28 C224 34 220 46 206 58 Z"
          fill="#ff4f7b" {...S} strokeWidth={2.5} className="cat-wear-float" />
      )
    default:
      return null
  }
}

export default function CatWear({ wear }: { wear: Wear }) {
  if (wear === 'none') return null
  return (
    <svg className="cat-wear" viewBox="0 0 256 256" aria-hidden="true">
      <Shape wear={wear} />
    </svg>
  )
}
