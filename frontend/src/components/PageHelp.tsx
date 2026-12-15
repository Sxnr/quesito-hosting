// =========================================================
// Ayuda de cada página: se ve completa hasta que la cierras
// ("Entendido"); después queda como un enlace chico
// "¿Cómo funciona?" para volver a abrirla. Se recuerda por
// página en este navegador.
// =========================================================

import { useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { IconClose, IconInfo } from './icons'

const KEY = 'qh-help-closed'

function readClosed(): string[] {
  try { return JSON.parse(localStorage.getItem(KEY) || '[]') } catch { return [] }
}
function writeClosed(list: string[]) {
  try { localStorage.setItem(KEY, JSON.stringify(list)) } catch { /* sin almacenamiento */ }
}

export default function PageHelp({ id, children }: { id: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(() => !readClosed().includes(id))

  const close = () => {
    setOpen(false)
    writeClosed([...new Set([...readClosed(), id])])
  }
  const reopen = () => {
    setOpen(true)
    writeClosed(readClosed().filter((x) => x !== id))
  }

  return (
    <AnimatePresence initial={false} mode="wait">
      {open ? (
        <motion.div
          key="open"
          className="page-help"
          role="note"
          initial={{ opacity: 0, y: -4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
        >
          <IconInfo size={16} />
          <span className="page-help-text">{children}</span>
          <button type="button" className="page-help-close" onClick={close} aria-label="Ocultar ayuda" title="Entendido">
            <IconClose size={14} />
          </button>
        </motion.div>
      ) : (
        <motion.button
          key="closed"
          type="button"
          className="page-help-toggle"
          onClick={reopen}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.12 }}
        >
          <IconInfo size={13} /> ¿Cómo funciona?
        </motion.button>
      )}
    </AnimatePresence>
  )
}
