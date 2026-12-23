// =========================================================
// MODOS Y HORARIOS — Mantenimiento, ahorro nocturno,
// apagado/encendido por horario y temperatura de noche.
// =========================================================

import { useEffect, useState } from 'react'
import DashboardLayout from '../layouts/DashboardLayout'
import PageHelp from '../components/PageHelp'
import { api, getApiError } from '../services/api'
import { toast } from '../components/Toast'
import { useMaintenanceStore } from '../stores/maintenanceStore'

interface NightSaver { enabled: boolean; from: string; to: string; emptyMin: number; games: string[]; restartMorning: boolean; powersave: boolean }
interface PowerSchedule { enabled: boolean; offAt: string; onAt: string; days: number[]; onlyIfEmpty: boolean }
interface TempNight { enabled: boolean; from: string; to: string; nightC: number }
interface Settings { nightSaver: NightSaver; power: PowerSchedule; temp: TempNight }
interface Status {
  maintenance: { on: boolean; until: number | null; message: string; since: number | null }
  settings: Settings
  night: { active: boolean; stopped: { kind: string; id: number; name: string }[] }
  power: { nextOff: string | null; nextOn: string | null }
  tempLimit: number | null
}

const DAYS = ['Do', 'Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sá']
const GAMES: [string, string][] = [['minecraft', 'Minecraft'], ['terraria', 'Terraria'], ['teamspeak', 'TeamSpeak']]
const DURATIONS: [number | null, string][] = [[30, '30 minutos'], [60, '1 hora'], [120, '2 horas'], [240, '4 horas'], [720, '12 horas'], [null, 'Hasta que lo apague']]
const fmt = (iso: string) => new Date(iso).toLocaleString('es', { weekday: 'long', hour: '2-digit', minute: '2-digit' })

function MaintenanceCard({ st, onChange }: { st: Status; onChange: (s: Status) => void }) {
  const [minutes, setMinutes] = useState<number | null>(60)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const setBanner = useMaintenanceStore((s) => s.set)
  const m = st.maintenance
  const toggle = async (on: boolean) => {
    setBusy(true)
    try {
      const { data } = await api.post<Status>('/api/modes/maintenance', { on, minutes, message })
      onChange(data)
      setBanner({ on: data.maintenance.on, until: data.maintenance.until, message: data.maintenance.message })
      toast.success(on ? 'Modo mantenimiento activado' : 'Modo mantenimiento apagado')
    } catch (e) { toast.error(getApiError(e, 'No se pudo cambiar')) } finally { setBusy(false) }
  }
  return (
    <section className={`card st-card ${m.on ? 'md-on' : ''}`}>
      <div className="st-head">
        <div>
          <h3>🛠️ Modo mantenimiento</h3>
          <p>Para cuando vas a mover cosas: no llegan avisos, las tareas programadas y los reinicios automáticos se pausan, y todos ven un cartel.</p>
        </div>
      </div>
      {m.on ? (
        <div className="md-live">
          <b>Activo{m.until ? ` hasta las ${new Date(m.until).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })}` : ' hasta que lo apagues'}.</b>
          {m.message && <span>«{m.message}»</span>}
          <button className="btn btn-primary btn-sm" onClick={() => toggle(false)} disabled={busy}>Terminar mantenimiento</button>
        </div>
      ) : (
        <div className="hp-row">
          <label className="form-group"><span className="form-label">Durante</span>
            <select className="input" value={minutes ?? ''} onChange={(e) => setMinutes(e.target.value ? Number(e.target.value) : null)}>
              {DURATIONS.map(([v, l]) => <option key={l} value={v ?? ''}>{l}</option>)}
            </select>
          </label>
          <label className="form-group md-grow"><span className="form-label">Mensaje para los demás (opcional)</span>
            <input className="input" maxLength={200} value={message} placeholder="Ej: Cambiando el disco, vuelvo en un rato" onChange={(e) => setMessage(e.target.value)} />
          </label>
          <button className="btn btn-primary btn-sm md-btn" onClick={() => toggle(true)} disabled={busy}>Activar</button>
        </div>
      )}
    </section>
  )
}

function Time({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="form-group"><span className="form-label">{label}</span>
      <input className="input" type="time" value={value} onChange={(e) => e.target.value && onChange(e.target.value)} />
    </label>
  )
}

export default function ModesPage() {
  const [st, setSt] = useState<Status | null>(null)
  const [draft, setDraft] = useState<Settings | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    api.get<Status>('/api/modes').then((r) => { setSt(r.data); setDraft(r.data.settings) })
      .catch((e) => toast.error(getApiError(e, 'No se pudo cargar')))
  }, [])

  const dirty = !!st && !!draft && JSON.stringify(st.settings) !== JSON.stringify(draft)
  const save = async () => {
    if (!draft) return
    if (draft.power.enabled && !st?.settings.power.enabled &&
      !window.confirm(`El equipo se va a apagar solo a las ${draft.power.offAt} y encender a las ${draft.power.onAt}. Antes de confiar en esto, prueba que tu placa enciende sola (mira la ayuda abajo). ¿Guardar?`)) return
    setSaving(true)
    try { const { data } = await api.put<Status>('/api/modes', draft); setSt(data); setDraft(data.settings); toast.success('Guardado') }
    catch (e) { toast.error(getApiError(e, 'No se pudo guardar')) } finally { setSaving(false) }
  }
  const ns = draft?.nightSaver; const pw = draft?.power; const tp = draft?.temp
  const setNs = (p: Partial<NightSaver>) => draft && setDraft({ ...draft, nightSaver: { ...draft.nightSaver, ...p } })
  const setPw = (p: Partial<PowerSchedule>) => draft && setDraft({ ...draft, power: { ...draft.power, ...p } })
  const setTp = (p: Partial<TempNight>) => draft && setDraft({ ...draft, temp: { ...draft.temp, ...p } })

  return (
    <DashboardLayout>
      <div className="dashboard-content">
        <div className="page-header">
          <div>
            <h1 className="page-title">Modos y horarios</h1>
            <p className="page-subtitle">Que el servidor se cuide solo de noche y te deje trabajar tranquilo</p>
          </div>
        </div>
        <PageHelp id="modos">
          El modo mantenimiento es para cuando vas a hacer cambios. El ahorro nocturno y el horario de encendido
          bajan el consumo de luz cuando nadie está jugando.
        </PageHelp>
        {!st || !draft || !ns || !pw || !tp ? <p className="st-muted">Cargando…</p> : (
          <div className="st-grid">
            <MaintenanceCard st={st} onChange={(s) => { setSt(s); if (!dirty) setDraft(s.settings) }} />

            <section className="card st-card">
              <div className="st-head">
                <div><h3>🌙 Ahorro nocturno</h3><p>En este horario, los servidores de juegos que estén vacíos se apagan solos.</p></div>
                <label className="md-switch"><input type="checkbox" checked={ns.enabled} onChange={(e) => setNs({ enabled: e.target.checked })} /> Activado</label>
              </div>
              {st.night.active && <p className="st-note">Ahora mismo está en horario de ahorro.{st.night.stopped.length ? ` Apagó: ${st.night.stopped.map((s) => s.name).join(', ')}.` : ''}</p>}
              <div className="hp-row">
                <Time label="Desde" value={ns.from} onChange={(v) => setNs({ from: v })} />
                <Time label="Hasta" value={ns.to} onChange={(v) => setNs({ to: v })} />
                <label className="form-group"><span className="form-label">Vacío durante</span>
                  <select className="input" value={ns.emptyMin} onChange={(e) => setNs({ emptyMin: Number(e.target.value) })}>
                    {[10, 20, 30, 60, 120].map((m) => <option key={m} value={m}>{m} min</option>)}
                  </select>
                </label>
              </div>
              <div className="md-chips">
                {GAMES.map(([k, l]) => (
                  <label key={k} className="mon-check"><input type="checkbox" checked={ns.games.includes(k)}
                    onChange={(e) => setNs({ games: e.target.checked ? [...ns.games, k] : ns.games.filter((g) => g !== k) })} /> {l}</label>
                ))}
              </div>
              <label className="mon-check"><input type="checkbox" checked={ns.restartMorning} onChange={(e) => setNs({ restartMorning: e.target.checked })} /> Volver a prenderlos al terminar el horario</label>
              <label className="mon-check"><input type="checkbox" checked={ns.powersave} onChange={(e) => setNs({ powersave: e.target.checked })} /> Poner la CPU en modo ahorro durante la noche</label>
            </section>

            <section className="card st-card">
              <div className="st-head">
                <div><h3>⏻ Apagar y encender por horario</h3><p>El equipo se apaga a una hora y se enciende solo a otra, con el reloj de la placa madre.</p></div>
                <label className="md-switch"><input type="checkbox" checked={pw.enabled} onChange={(e) => setPw({ enabled: e.target.checked })} /> Activado</label>
              </div>
              <div className="hp-row">
                <Time label="Apagar a las" value={pw.offAt} onChange={(v) => setPw({ offAt: v })} />
                <Time label="Encender a las" value={pw.onAt} onChange={(v) => setPw({ onAt: v })} />
              </div>
              <div className="md-days" role="group" aria-label="Días en que se apaga">
                {DAYS.map((d, i) => (
                  <button key={d} type="button" className={`md-day ${pw.days.includes(i) ? 'md-day--on' : ''}`} aria-pressed={pw.days.includes(i)}
                    onClick={() => setPw({ days: pw.days.includes(i) ? pw.days.filter((x) => x !== i) : [...pw.days, i].sort() })}>{d}</button>
                ))}
              </div>
              <label className="mon-check"><input type="checkbox" checked={pw.onlyIfEmpty} onChange={(e) => setPw({ onlyIfEmpty: e.target.checked })} /> No apagar si hay alguien jugando</label>
              {st.settings.power.enabled && st.power.nextOff && st.power.nextOn && (
                <p className="st-note">Próximo apagado: <b>{fmt(st.power.nextOff)}</b> · se enciende <b>{fmt(st.power.nextOn)}</b>. Avisa 10 minutos antes.</p>
              )}
              <details className="md-help">
                <summary>¿Cómo sé si mi equipo puede encenderse solo?</summary>
                <p>Casi todas las placas lo permiten. Para probar, en el servidor corre esto: se apaga y debería encenderse solo en 3 minutos.</p>
                <pre className="hp-cmd">sudo rtcwake -m off -s 180</pre>
                <p>Si no enciende, entra a la BIOS y activa «RTC Alarm», «Resume by Alarm» o «Power On by RTC».</p>
              </details>
            </section>

            <section className="card st-card">
              <div className="st-head">
                <div><h3>🌡️ Temperatura de noche</h3><p>De noche la pieza está más fresca: si el equipo se calienta igual, algo pasa. Avisa con un límite más bajo.</p></div>
                <label className="md-switch"><input type="checkbox" checked={tp.enabled} onChange={(e) => setTp({ enabled: e.target.checked })} /> Activado</label>
              </div>
              <div className="hp-row">
                <Time label="Noche desde" value={tp.from} onChange={(v) => setTp({ from: v })} />
                <Time label="Hasta" value={tp.to} onChange={(v) => setTp({ to: v })} />
                <label className="form-group"><span className="form-label">Avisar sobre</span>
                  <select className="input" value={tp.nightC} onChange={(e) => setTp({ nightC: Number(e.target.value) })}>
                    {[55, 60, 65, 70, 75, 80, 85].map((c) => <option key={c} value={c}>{c} °C</option>)}
                  </select>
                </label>
              </div>
              <p className="st-note">{st.tempLimit != null ? `Ahora rige el límite de noche: ${st.tempLimit} °C.` : 'De día se usa el límite de Monitoreo.'}</p>
            </section>
          </div>
        )}
        {dirty && (
          <div className="md-savebar">
            <span>Tienes cambios sin guardar</span>
            <button className="btn btn-ghost btn-sm" onClick={() => st && setDraft(st.settings)}>Descartar</button>
            <button className="btn btn-primary btn-sm" onClick={save} disabled={saving}>{saving ? 'Guardando…' : 'Guardar'}</button>
          </div>
        )}
      </div>
    </DashboardLayout>
  )
}
