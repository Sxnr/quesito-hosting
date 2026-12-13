// =========================================================
// Botón "Descargar" — descarga la consola guardada en disco
// (el backend la guarda por servidor/bot, con rotación)
// =========================================================

import { useState } from 'react'
import axios from 'axios'
import { api } from '../services/api'
import { toast } from './Toast'

type Prefix = 'minecraft' | 'terraria' | 'teamspeak' | 'bots'

export default function LogDownloadButton({ prefix, id, className = 'mc-btn mc-btn--ghost mc-btn--sm' }: {
  prefix: Prefix
  id: number
  className?: string
}) {
  const [busy, setBusy] = useState(false)

  const download = async () => {
    setBusy(true)
    try {
      const res = await api.get<Blob>(`/api/${prefix}/${id}/logs/download`, { responseType: 'blob' })
      const url = URL.createObjectURL(res.data)
      const a = document.createElement('a')
      a.href = url
      a.download = `${prefix}-${id}-${new Date().toISOString().slice(0, 10)}.log`
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
    } catch (err) {
      const status = axios.isAxiosError(err) ? err.response?.status : 0
      toast.error(status === 404 ? 'Todavía no hay registros guardados' : 'No se pudo descargar el registro')
    } finally {
      setBusy(false)
    }
  }

  return (
    <button className={className} onClick={download} disabled={busy}
      title="Descarga todo lo que salió en la consola (se guarda en el disco del servidor)">
      {busy ? 'Bajando…' : 'Descargar'}
    </button>
  )
}
