// =========================================================
// CONSOLE LINE — Línea de consola (WebSocket)
// Cada línea nueva entra con un fade corto y sube 3 px.
// Es una animación CSS (sin medir posiciones), así que no
// se pone lenta con cientos de líneas. Con "movimiento
// reducido" la línea aparece quieta.
// =========================================================

import type { ReactNode } from 'react'

interface ConsoleLineProps {
  id: number | string
  children: ReactNode
  className?: string
}

export default function ConsoleLine({ children, className = '' }: ConsoleLineProps) {
  return <div className={`console-line ${className}`.trim()}>{children}</div>
}
