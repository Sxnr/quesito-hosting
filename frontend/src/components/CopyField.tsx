// =========================================================
// Dato copiable (host, puerto, usuario, contraseña…)
// Si es secreto se muestra oculto hasta que se pida verlo.
// =========================================================

import { useState } from 'react'
import { IconCheck, IconCopy, IconEye, IconEyeOff } from './icons'
import { toast } from './Toast'

export default function CopyField({ label, value, secret = false, mono = true }: {
  label: string
  value: string
  secret?: boolean
  mono?: boolean
}) {
  const [shown, setShown] = useState(!secret)
  const [copied, setCopied] = useState(false)

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      setTimeout(() => setCopied(false), 1400)
    } catch {
      toast.error('No se pudo copiar (el navegador lo bloqueó)')
    }
  }

  return (
    <div className="copy-field">
      <span className="copy-field-label">{label}</span>
      <span className={`copy-field-value${mono ? ' is-mono' : ''}`} title={shown ? value : undefined}>
        {shown ? value : '•'.repeat(Math.min(14, value.length || 8))}
      </span>
      {secret && (
        <button type="button" className="copy-field-btn" onClick={() => setShown(s => !s)}
          aria-label={shown ? `Ocultar ${label}` : `Mostrar ${label}`}>
          {shown ? <IconEyeOff size={14} /> : <IconEye size={14} />}
        </button>
      )}
      <button type="button" className={`copy-field-btn${copied ? ' is-done' : ''}`} onClick={copy}
        aria-label={`Copiar ${label}`}>
        {copied ? <IconCheck size={14} /> : <IconCopy size={14} />}
      </button>
    </div>
  )
}
