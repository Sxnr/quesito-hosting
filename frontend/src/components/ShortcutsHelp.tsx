// Ventana con la lista de atajos de teclado (se abre con "?")
import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { GO_KEYS } from '../utils/shortcuts'


export default function ShortcutsHelp({ onClose, isAdmin }: { onClose: () => void; isAdmin: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return createPortal(
    <div className="cmdk-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="keys-help" role="dialog" aria-modal="true" aria-label="Atajos de teclado">
        <div className="keys-head">
          <h3>Atajos de teclado</h3>
          <button className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Cerrar">✕</button>
        </div>
        <div className="keys-cols">
          <section>
            <h4>General</h4>
            <dl>
              <div><dt><kbd>Ctrl</kbd> <kbd>K</kbd></dt><dd>Buscar y hacer cualquier cosa</dd></div>
              <div><dt><kbd>/</kbd></dt><dd>Lo mismo, más rápido</dd></div>
              <div><dt><kbd>?</kbd></dt><dd>Esta ayuda</dd></div>
              <div><dt><kbd>Esc</kbd></dt><dd>Cerrar ventanas</dd></div>
            </dl>
          </section>
          <section>
            <h4>Ir a… <small>(<kbd>G</kbd> y luego la letra)</small></h4>
            <dl>
              {GO_KEYS.filter((g) => !g.adminOnly || isAdmin).map((g) => (
                <div key={g.key}><dt><kbd>G</kbd> <kbd>{g.key.toUpperCase()}</kbd></dt><dd>{g.label}</dd></div>
              ))}
            </dl>
          </section>
        </div>
        <p className="keys-note">Los atajos no se activan mientras escribes en un campo de texto.</p>
      </div>
    </div>,
    document.body,
  )
}
