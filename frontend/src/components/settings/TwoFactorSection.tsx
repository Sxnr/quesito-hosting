// =========================================================
// VERIFICACIÓN EN DOS PASOS (2FA) — Código TOTP de una app
// (Google Authenticator, Aegis, 2FAS, 1Password…)
// =========================================================

import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { api, getApiError } from '../../services/api'
import { toast } from '../Toast'

interface Status { enabled: boolean; recoveryLeft: number }
interface Setup { secret: string; uri: string; qr: string }

export default function TwoFactorSection() {
  const [status, setStatus] = useState<Status | null>(null)
  const [step, setStep] = useState<'idle' | 'password' | 'scan' | 'codes' | 'disable'>('idle')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [setup, setSetup] = useState<Setup | null>(null)
  const [codes, setCodes] = useState<string[]>([])
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const r = await api.get<Status>('/api/settings/2fa')
      setStatus(r.data)
    } catch (err) {
      toast.error(getApiError(err, 'No se pudo leer el estado del 2FA'))
    }
  }, [])
  useEffect(() => { void load() }, [load])

  const reset = () => { setStep('idle'); setPassword(''); setCode(''); setSetup(null) }

  const run = async (fn: () => Promise<void>, fallback: string) => {
    setBusy(true)
    try { await fn() } catch (err) { toast.error(getApiError(err, fallback)) } finally { setBusy(false) }
  }

  const startSetup = (e: FormEvent) => {
    e.preventDefault()
    void run(async () => {
      const r = await api.post<Setup>('/api/settings/2fa/setup', { password })
      setSetup(r.data); setPassword(''); setStep('scan')
    }, 'No se pudo preparar el 2FA')
  }

  const confirmEnable = (e: FormEvent) => {
    e.preventDefault()
    void run(async () => {
      const r = await api.post<{ recoveryCodes: string[] }>('/api/settings/2fa/enable', { code: code.trim() })
      setCodes(r.data.recoveryCodes); setCode(''); setSetup(null); setStep('codes')
      toast.success('Verificación en dos pasos activada')
      void load()
    }, 'Código incorrecto')
  }

  const disable = (e: FormEvent) => {
    e.preventDefault()
    void run(async () => {
      await api.post('/api/settings/2fa/disable', { password })
      toast.success('Verificación en dos pasos desactivada')
      reset(); void load()
    }, 'No se pudo desactivar')
  }

  const copyCodes = async () => {
    try {
      await navigator.clipboard.writeText(codes.join('\n'))
      toast.success('Códigos copiados')
    } catch { toast.error('No se pudo copiar; anótalos a mano') }
  }

  return (
    <div className="settings-card card">
      <div className="settings-card-header">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <rect x="6" y="2" width="12" height="20" rx="2" /><path d="M10 18h4" /><path d="M9.5 9.5l2 2 3.5-3.5" />
        </svg>
        <span>Verificación en dos pasos</span>
        {status && (
          <span className={`badge ${status.enabled ? 'badge-online' : 'badge-warning'}`} style={{ marginLeft: 'auto' }}>
            {status.enabled ? 'activa' : 'apagada'}
          </span>
        )}
      </div>

      {step === 'idle' && status && (
        <>
          <p className="tfa-text">
            {status.enabled
              ? <>Al entrar se te pide un código de tu app de autenticación además de la contraseña. Te quedan <strong>{status.recoveryLeft}</strong> códigos de recuperación.</>
              : <>Protege tu cuenta: aunque alguien sepa tu contraseña, no podrá entrar sin el código de 6 dígitos de tu celular. Sirve cualquier app TOTP (Google Authenticator, Aegis, 2FAS, 1Password…).</>}
          </p>
          {status.enabled && status.recoveryLeft <= 2 && (
            <p className="tfa-warn">Te quedan pocos códigos de recuperación. Desactiva y vuelve a activar el 2FA para generar nuevos.</p>
          )}
          <div className="tfa-actions">
            {status.enabled
              ? <button className="btn btn-ghost" onClick={() => setStep('disable')}>Desactivar</button>
              : <button className="btn btn-primary" onClick={() => setStep('password')}>Activar</button>}
          </div>
        </>
      )}

      {(step === 'password' || step === 'disable') && (
        <form className="settings-form" onSubmit={step === 'password' ? startSetup : disable}>
          <div className="form-group">
            <label htmlFor="tfa-pass" className="form-label">Confirma tu contraseña</label>
            <input id="tfa-pass" type="password" className="input" value={password}
              onChange={e => setPassword(e.target.value)} autoComplete="current-password" autoFocus required />
          </div>
          <div className="tfa-actions">
            <button type="button" className="btn btn-ghost" onClick={reset}>Cancelar</button>
            <button type="submit" className={`btn ${step === 'disable' ? 'btn-danger' : 'btn-primary'}`} disabled={busy}>
              {busy ? <span className="spinner" /> : step === 'disable' ? 'Desactivar 2FA' : 'Continuar'}
            </button>
          </div>
        </form>
      )}

      {step === 'scan' && setup && (
        <form className="settings-form" onSubmit={confirmEnable}>
          <div className="tfa-scan">
            <img className="tfa-qr" src={setup.qr} alt="Código QR para la app de autenticación" width={180} height={180} />
            <div>
              <p className="tfa-text"><strong>1.</strong> Escanea el código con tu app de autenticación.</p>
              <p className="tfa-text">¿No puedes escanear? Escribe esta clave a mano:</p>
              <code className="tfa-secret">{setup.secret.match(/.{1,4}/g)?.join(' ')}</code>
              <p className="tfa-text"><strong>2.</strong> Escribe el código de 6 dígitos que te muestra la app.</p>
            </div>
          </div>
          <div className="form-group">
            <label htmlFor="tfa-code" className="form-label">Código</label>
            <input id="tfa-code" className="input tfa-code" inputMode="numeric" autoComplete="one-time-code"
              placeholder="123456" maxLength={6} value={code}
              onChange={e => setCode(e.target.value.replace(/\D/g, ''))} autoFocus required />
          </div>
          <div className="tfa-actions">
            <button type="button" className="btn btn-ghost" onClick={reset}>Cancelar</button>
            <button type="submit" className="btn btn-primary" disabled={busy || code.length !== 6}>
              {busy ? <span className="spinner" /> : 'Activar'}
            </button>
          </div>
        </form>
      )}

      {step === 'codes' && (
        <div className="settings-form">
          <p className="tfa-warn">
            Guarda estos códigos de recuperación en un lugar seguro. Cada uno sirve <strong>una sola vez</strong> para entrar si pierdes el celular. No se vuelven a mostrar.
          </p>
          <ul className="tfa-codes">{codes.map(c => <li key={c}>{c}</li>)}</ul>
          <div className="tfa-actions">
            <button className="btn btn-ghost" onClick={copyCodes}>Copiar</button>
            <button className="btn btn-primary" onClick={() => { setCodes([]); reset() }}>Ya los guardé</button>
          </div>
        </div>
      )}
    </div>
  )
}
