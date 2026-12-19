// =========================================================
// TCPSHIELD — Proxy anti-DDoS gratuito (opcional, solo Java).
// El dominio pasa a ser un CNAME a TCPShield, que reenvía a los
// jugadores al origen IP:puerto. Aquí se ven los pasos, el origen
// para copiar, el destino del CNAME y el plugin de IP real.
// =========================================================

import { useCallback, useEffect, useState } from 'react'
import { api, getApiError } from '../../services/api'
import { toast } from '../Toast'

interface PluginStatus { kind: 'plugin' | 'mod'; installed: boolean; file: string | null; version: string | null }
interface Status { target: string | null; origin: string | null; fqdn: string | null; plugin: PluginStatus | null }

const copy = async (text: string) => {
  try {
    await navigator.clipboard.writeText(text)
    toast.success('Copiado al portapapeles')
  } catch {
    toast.error('No se pudo copiar')
  }
}

export default function TcpShieldCard({ instanceId, domainVersion }: { instanceId: number; domainVersion: string }) {
  const [st, setSt] = useState<Status | null>(null)
  const [target, setTarget] = useState('')
  const [saving, setSaving] = useState(false)
  const [installing, setInstalling] = useState(false)

  const load = useCallback(() => {
    api.get<Status>(`/api/minecraft/${instanceId}/tcpshield`)
      .then((r) => { setSt(r.data); setTarget(r.data.target ?? '') })
      .catch(() => setSt(null))
  }, [instanceId])

  // domainVersion cambia cuando se publica otro dominio arriba
  useEffect(() => { load() }, [load, domainVersion])

  const save = async (value: string | null) => {
    if (value === null && !window.confirm('¿Quitar TCPShield? El dominio volverá a apuntar directo a tu IP.')) return
    setSaving(true)
    try {
      await api.put(`/api/minecraft/${instanceId}/tcpshield`, { target: value })
      toast.success(value ? 'Dominio apuntado a TCPShield' : 'TCPShield quitado: el dominio apunta directo a tu IP')
      load()
    } catch (err) {
      toast.error(getApiError(err, 'No se pudo cambiar TCPShield'))
    } finally {
      setSaving(false)
    }
  }

  const installPlugin = async () => {
    setInstalling(true)
    try {
      const r = await api.post<{ installed: string[]; notes: string[] }>(`/api/minecraft/${instanceId}/tcpshield/plugin`)
      toast.success(`Instalado: ${r.data.installed.join(', ')}. Reinicia el servidor para activarlo.`)
      for (const n of r.data.notes) toast.info(n)
      load()
    } catch (err) {
      toast.error(getApiError(err, 'No se pudo instalar el plugin de TCPShield'))
    } finally {
      setInstalling(false)
    }
  }

  if (!st) return null
  const active = !!st.target

  return (
    <div className="mcn-card tcps">
      <div className="mcn-section-title">
        <span className={`mcn-badge ${active ? 'mcn-badge--ok' : ''}`}>{active ? 'Activo' : 'Opcional'}</span>
        <span>TCPShield — protección contra ataques (DDoS)</span>
      </div>
      <p className="tcps-text">
        Los jugadores entran por TCPShield y tu IP de casa no queda a la vista. Es gratis y solo sirve para
        Minecraft Java. Ojo: el tráfico pasa por los servidores de TCPShield, así que el ping puede subir un poco.
      </p>

      {!st.fqdn ? (
        <p className="tcps-text tcps-warn">Primero publica un dominio arriba: TCPShield protege ese dominio.</p>
      ) : (
        <ol className="tcps-steps">
          <li>
            Crea una cuenta en <strong>tcpshield.com</strong> → <em>Networks</em> → agrega el dominio{' '}
            <code>{st.fqdn}</code>. Si te pide verificarlo con un registro TXT, agrégalo en Cloudflare.
          </li>
          <li>
            En <em>Backend Sets</em> agrega este origen:{' '}
            {st.origin ? (
              <>
                <code>{st.origin}</code>{' '}
                <button type="button" className="mcn-copy" onClick={() => copy(st.origin!)}>Copiar</button>
              </>
            ) : (
              <span className="tcps-warn">no se conoce tu IP pública todavía (revisa el DDNS)</span>
            )}
          </li>
          <li>
            Copia el destino del CNAME que te muestra TCPShield y pégalo aquí:
            <form
              className="tcps-form"
              onSubmit={(e) => { e.preventDefault(); void save(target.trim()) }}
            >
              <input
                className="mcn-input tcps-input"
                placeholder="abc123.tcpshield.com"
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                disabled={saving}
                autoComplete="off"
                spellCheck={false}
              />
              <button type="submit" className="btn btn-primary" disabled={saving || !target.trim() || target.trim() === st.target}>
                {saving ? 'Guardando…' : active ? 'Cambiar' : 'Activar'}
              </button>
              {active && (
                <button type="button" className="btn btn-ghost" disabled={saving} onClick={() => save(null)}>
                  Quitar
                </button>
              )}
            </form>
            <span className="tcps-hint">El panel cambia el DNS solo: <code>{st.fqdn}</code> pasa a ser un CNAME a TCPShield.</span>
          </li>
          <li>
            {st.plugin === null ? (
              <>Vanilla no acepta plugins: los jugadores se verán con la IP de TCPShield. Usa Paper o Fabric para ver su IP real.</>
            ) : st.plugin.installed ? (
              <>
                {st.plugin.kind === 'plugin' ? 'Plugin' : 'Mod'} de IP real instalado
                {st.plugin.version ? ` (${st.plugin.version})` : ''} ✅{' '}
                <button type="button" className="mcn-copy" onClick={installPlugin} disabled={installing}>
                  {installing ? 'Actualizando…' : 'Actualizar'}
                </button>
              </>
            ) : (
              <>
                Instala el {st.plugin.kind === 'plugin' ? 'plugin' : 'mod'} de TCPShield para ver la IP real de cada
                jugador (y bloquear a quien entre saltándose TCPShield):{' '}
                <button type="button" className="btn btn-primary tcps-inline-btn" onClick={installPlugin} disabled={installing}>
                  {installing ? 'Instalando…' : `Instalar ${st.plugin.kind}`}
                </button>
              </>
            )}
          </li>
        </ol>
      )}
      {active && (
        <p className="tcps-hint">
          Con el plugin puesto, entrar directo con la IP y el puerto queda bloqueado: todos entran por <code>{st.fqdn}</code>.
        </p>
      )}
    </div>
  )
}
