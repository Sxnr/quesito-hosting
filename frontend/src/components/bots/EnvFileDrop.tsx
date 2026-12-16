// =========================================================
// Botón "Subir .env" + zona para soltar el archivo encima
// =========================================================

import { useRef, useState, type ReactNode } from 'react'
import { readEnvFile } from '../../utils/dotenv'
import { toast } from '../Toast'
import { IconUpload } from '../icons'

interface Props {
  onText: (text: string, fileName: string) => void
  children: ReactNode
  className?: string
}

export default function EnvFileDrop({ onText, children, className = '' }: Props) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)

  const load = async (file: File | undefined) => {
    if (!file) return
    try {
      onText(await readEnvFile(file), file.name)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo leer el archivo')
    }
  }

  return (
    <div
      className={`env-drop ${over ? 'env-drop--over' : ''} ${className}`}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true) } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false) }}
      onDrop={(e) => { e.preventDefault(); setOver(false); load(e.dataTransfer.files[0]) }}
    >
      {children}
      <div className="env-drop-bar">
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => inputRef.current?.click()}>
          <IconUpload size={14} /> Subir .env
        </button>
        <span className="env-drop-hint">o suelta el archivo aquí</span>
      </div>
      <input
        ref={inputRef}
        type="file"
        hidden
        onChange={(e) => { load(e.target.files?.[0]); e.target.value = '' }}
      />
    </div>
  )
}
