// =========================================================
// EVENTOS PROGRAMADOS — "Todos los viernes a las 21:00, una
// hora de construcción libre". Plantillas listas o a mano.
// =========================================================

import { useCallback, useEffect, useState } from "react";
import { api, getApiError } from "../../services/api";
import { toast } from "../Toast";
import { buildCron, DAYS, describeCron, fmtDate, parseCron, type Freq } from "./cron";

interface GameEvent {
  id: number;
  name: string;
  description: string;
  icon: string;
  cron: string;
  duration_minutes: number;
  remind_minutes: number;
  start_commands: string[];
  end_commands: string[];
  start_server: boolean;
  stop_after: boolean;
  discord: boolean;
  enabled: boolean;
  active_until: string | null;
  last_run_at: string | null;
  last_status: "ok" | "error" | "skipped" | null;
  last_message: string | null;
  next_run: string | null;
}

interface Preset { id: string; icon: string; name: string; description: string; duration: number; start: string[]; end: string[] }

// Los gamerule se escriben con el nombre clásico: el panel los traduce a la versión del servidor
const PRESETS: Preset[] = [
  { id: "diamonds", icon: "💎", name: "Lluvia de diamantes", description: "¡Diamantes gratis para todos los conectados!", duration: 15, start: ["give @a diamond 3"], end: [] },
  { id: "night", icon: "🌙", name: "Noche de monstruos", description: "Noche eterna y dificultad difícil. ¡Sobrevive!", duration: 60, start: ["time set midnight", "gamerule doDaylightCycle false", "difficulty hard"], end: ["gamerule doDaylightCycle true", "time set day", "difficulty normal"] },
  { id: "build", icon: "🏗️", name: "Construcción libre", description: "Todos en creativo para construir juntos.", duration: 120, start: ["gamemode creative @a"], end: ["gamemode survival @a"] },
  { id: "keep", icon: "🛡️", name: "Hora sin pérdidas", description: "Si mueres no pierdes tus cosas.", duration: 60, start: ["gamerule keepInventory true"], end: ["gamerule keepInventory false"] },
  { id: "peace", icon: "🕊️", name: "Día de paz", description: "Sin monstruos: ideal para explorar.", duration: 120, start: ["difficulty peaceful"], end: ["difficulty normal"] },
  { id: "custom", icon: "🎉", name: "", description: "", duration: 60, start: [], end: [] },
];

const DURATIONS = [15, 30, 60, 90, 120, 180, 240];
const REMINDS = [0, 5, 10, 15, 30, 60];
const ICONS = ["🎉", "💎", "🌙", "🏗️", "🛡️", "🕊️", "⚔️", "🏆", "🎃", "🎄", "🐱", "🔥"];
const dur = (m: number) => (m < 60 ? `${m} min` : m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`);

function emptyForm(ev?: GameEvent) {
  const c = parseCron(ev?.cron ?? "0 21 * * 5");
  return {
    preset: ev ? "custom" : "",
    icon: ev?.icon ?? "🎉",
    name: ev?.name ?? "",
    description: ev?.description ?? "",
    freq: (c.freq === "daily" || c.freq === "weekly" ? c.freq : "custom") as Freq,
    time: c.time,
    day: c.day,
    custom: c.custom,
    duration: ev?.duration_minutes ?? 60,
    remind: ev?.remind_minutes ?? 10,
    start: (ev?.start_commands ?? []).join("\n"),
    end: (ev?.end_commands ?? []).join("\n"),
    start_server: ev?.start_server ?? false,
    stop_after: ev?.stop_after ?? false,
    discord: ev?.discord ?? true,
  };
}

function EventForm({ instanceId, editing, onDone }: { instanceId: number; editing: GameEvent | null; onDone: (saved: boolean) => void }) {
  const [f, setF] = useState(() => emptyForm(editing ?? undefined));
  const [saving, setSaving] = useState(false);
  const set = <K extends keyof ReturnType<typeof emptyForm>>(k: K, v: ReturnType<typeof emptyForm>[K]) => setF((p) => ({ ...p, [k]: v }));
  const cron = buildCron(f.freq, f.time, f.day, 6, f.custom);

  const pick = (p: Preset) =>
    setF((x) => ({ ...x, preset: p.id, icon: p.icon, name: p.name, description: p.description, duration: p.duration, start: p.start.join("\n"), end: p.end.join("\n") }));

  const save = async () => {
    setSaving(true);
    const body = {
      name: f.name, icon: f.icon, description: f.description, cron,
      duration_minutes: f.duration, remind_minutes: f.remind,
      start_commands: f.start.split("\n"), end_commands: f.end.split("\n"),
      start_server: f.start_server, stop_after: f.stop_after, discord: f.discord,
    };
    try {
      if (editing) await api.put(`/api/minecraft/${instanceId}/events/${editing.id}`, body);
      else await api.post(`/api/minecraft/${instanceId}/events`, body);
      toast.success(editing ? "Evento guardado" : "Evento creado");
      onDone(true);
    } catch (err) {
      toast.error(getApiError(err, "No se pudo guardar el evento"));
    } finally {
      setSaving(false);
    }
  };

  const toggle = (k: "start_server" | "stop_after" | "discord", title: string, help: string, disabled = false) => (
    <label className="cw-toggle" style={disabled ? { opacity: 0.5 } : undefined}>
      <span className="pl-switch">
        <input type="checkbox" checked={f[k]} disabled={disabled} onChange={(e) => set(k, e.target.checked)} />
        <span className="pl-switch-track" aria-hidden><span /></span>
      </span>
      <span><b>{title}</b><small>{help}</small></span>
    </label>
  );

  return (
    <section className="mg-card ev-form">
      <h3>{editing ? `Editar "${editing.name}"` : "Nuevo evento"}</h3>
      {!editing && (
        <div className="cw-cards cw-cards--sm">
          {PRESETS.map((p) => (
            <button key={p.id} type="button" className={`cw-card ${f.preset === p.id ? "cw-card--on" : ""}`} onClick={() => pick(p)}>
              <span className="cw-card-emoji">{p.icon}</span>
              <b>{p.name || "Personalizado"}</b>
              <small>{p.description || "Tú eliges los comandos."}</small>
            </button>
          ))}
        </div>
      )}

      {(f.preset || editing) && (
        <>
          <div className="mg-row">
            <label className="mg-field mg-field--grow">Nombre
              <input className="input" value={f.name} maxLength={100} onChange={(e) => set("name", e.target.value)} placeholder="Ej.: Torneo de los viernes" />
            </label>
            <label className="mg-field" style={{ minWidth: 0 }}>Ícono (Discord y panel)
              <select className="input" value={f.icon} onChange={(e) => set("icon", e.target.value)}>
                {ICONS.map((i) => <option key={i} value={i}>{i}</option>)}
              </select>
            </label>
          </div>
          <label className="mg-field mg-field--grow">Descripción (sale en el chat)
            <input className="input" value={f.description} maxLength={500} onChange={(e) => set("description", e.target.value)} />
          </label>

          <div className="mg-row">
            <label className="mg-field">Cuándo
              <select className="input" value={f.freq} onChange={(e) => set("freq", e.target.value as Freq)}>
                <option value="weekly">Una vez por semana</option>
                <option value="daily">Todos los días</option>
                <option value="custom">Personalizado (cron)</option>
              </select>
            </label>
            {f.freq === "weekly" && (
              <label className="mg-field">Día
                <select className="input" value={f.day} onChange={(e) => set("day", Number(e.target.value))}>
                  {DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
                </select>
              </label>
            )}
            {f.freq !== "custom" ? (
              <label className="mg-field">Hora
                <input className="input" type="time" value={f.time} onChange={(e) => set("time", e.target.value)} />
              </label>
            ) : (
              <label className="mg-field">Cron (min hora díaMes mes díaSemana)
                <input className="input mcd-mono-input" value={f.custom} spellCheck={false} onChange={(e) => set("custom", e.target.value)} />
              </label>
            )}
            <label className="mg-field">Dura
              <select className="input" value={f.duration} onChange={(e) => set("duration", Number(e.target.value))}>
                {[...new Set([...DURATIONS, f.duration])].sort((a, b) => a - b).map((m) => <option key={m} value={m}>{dur(m)}</option>)}
              </select>
            </label>
            <label className="mg-field">Avisar antes
              <select className="input" value={f.remind} onChange={(e) => set("remind", Number(e.target.value))}>
                {[...new Set([...REMINDS, f.remind])].sort((a, b) => a - b).map((m) => <option key={m} value={m}>{m ? `${m} min antes` : "Sin aviso"}</option>)}
              </select>
            </label>
          </div>

          <div className="ev-cmds">
            <label className="mg-field mg-field--grow">Comandos al empezar (uno por línea)
              <textarea className="input mcd-mono-input" rows={4} spellCheck={false} value={f.start} onChange={(e) => set("start", e.target.value)} placeholder="give @a diamond 3" />
            </label>
            <label className="mg-field mg-field--grow">Comandos al terminar (para dejar todo como estaba)
              <textarea className="input mcd-mono-input" rows={4} spellCheck={false} value={f.end} onChange={(e) => set("end", e.target.value)} placeholder="gamemode survival @a" />
            </label>
          </div>
          <p className="cw-help">Los <code>gamerule</code> se adaptan solos a la versión del servidor. No se permiten <code>stop</code>, <code>op</code> ni <code>deop</code>: para encender o apagar usa las opciones de abajo.</p>

          <div className="cw-toggles">
            {toggle("start_server", "Encender el servidor si está apagado", "Se enciende al momento del aviso (o al empezar) para que todos puedan entrar.")}
            {toggle("stop_after", "Apagarlo al terminar", "Solo si fue el evento quien lo encendió. Avisa 1 minuto antes.", !f.start_server)}
            {toggle("discord", "Anunciar en Discord", "Usa el webhook de Discord configurado en Ajustes (aviso, inicio y fin).")}
          </div>

          <div className="mg-row">
            <button className="btn btn-primary btn-sm" disabled={saving || !f.name.trim() || !cron} onClick={save}>
              {saving ? "Guardando…" : editing ? "Guardar cambios" : "Crear evento"}
            </button>
            <button className="btn btn-ghost btn-sm" onClick={() => onDone(false)}>Cancelar</button>
            <span className="cw-help">{describeCron(cron)} · dura {dur(f.duration)}</span>
          </div>
        </>
      )}
      {!f.preset && !editing && (
        <div className="mg-row"><button className="btn btn-ghost btn-sm" onClick={() => onDone(false)}>Cancelar</button></div>
      )}
    </section>
  );
}

export default function EventsPanel({ instanceId }: { instanceId: number }) {
  const [list, setList] = useState<GameEvent[] | null>(null);
  const [form, setForm] = useState<"new" | GameEvent | null>(null);

  const load = useCallback(() => {
    api.get(`/api/minecraft/${instanceId}/events`)
      .then((r) => setList(r.data.events))
      .catch((err) => { setList([]); toast.error(getApiError(err, "No se pudieron cargar los eventos")); });
  }, [instanceId]);
  useEffect(load, [load]);

  // Mientras haya uno en curso, refrescar para ver cuándo termina
  useEffect(() => {
    if (!list?.some((e) => e.active_until)) return;
    const t = setInterval(load, 20_000);
    return () => clearInterval(t);
  }, [list, load]);

  const act = async (ev: GameEvent, what: "start" | "end" | "toggle" | "delete") => {
    try {
      if (what === "delete") {
        if (!window.confirm(`¿Borrar el evento "${ev.name}"?${ev.active_until ? " Está en curso: se ejecutarán los comandos de cierre." : ""}`)) return;
        await api.delete(`/api/minecraft/${instanceId}/events/${ev.id}`);
      } else if (what === "toggle") {
        await api.put(`/api/minecraft/${instanceId}/events/${ev.id}`, { enabled: !ev.enabled });
      } else {
        const r = await api.post(`/api/minecraft/${instanceId}/events/${ev.id}/${what}`);
        toast.info(r.data.message);
      }
      setTimeout(load, what === "start" ? 2500 : 300);
    } catch (err) {
      toast.error(getApiError(err));
    }
  };

  return (
    <div className="mcd-section ev">
      <div className="mcd-section-header">
        <h2 className="mcd-section-title">🎉 Eventos</h2>
        {!form && <button className="mc-btn mc-btn--primary" onClick={() => setForm("new")}>+ Nuevo evento</button>}
      </div>
      <p className="mcd-empty-text" style={{ marginTop: 0 }}>
        Momentos especiales que se repiten solos: avisan en el chat (y en Discord), cambian el juego mientras duran y al terminar lo dejan como estaba.
      </p>

      {form && (
        <EventForm key={form === "new" ? "new" : form.id} instanceId={instanceId} editing={form === "new" ? null : form}
          onDone={(saved) => { setForm(null); if (saved) load(); }} />
      )}

      {list === null && <p className="mcd-empty-text">Cargando…</p>}
      {list?.length === 0 && !form && <p className="mcd-empty-text">Todavía no hay eventos.</p>}
      {list && list.length > 0 && (
        <ul className="ev-list">
          {list.map((ev) => (
            <li key={ev.id} className={`ev-item ${ev.active_until ? "ev-item--live" : ""}`} style={{ opacity: ev.enabled || ev.active_until ? 1 : 0.55 }}>
              <span className="ev-icon" aria-hidden>{ev.icon}</span>
              <div className="ev-info">
                <b>{ev.name} {ev.active_until && <span className="ev-live">EN CURSO · hasta {new Date(ev.active_until).toLocaleTimeString("es-CL", { hour: "2-digit", minute: "2-digit" })}</span>}</b>
                <small>
                  {describeCron(ev.cron)} · dura {dur(ev.duration_minutes)}
                  {ev.remind_minutes > 0 && ` · aviso ${ev.remind_minutes} min antes`}
                  {ev.discord && " · Discord"}
                  {ev.start_server && " · lo enciende"}
                </small>
                {ev.enabled && ev.next_run && !ev.active_until && <small>Próximo: {fmtDate(ev.next_run)}</small>}
                {ev.last_run_at && (
                  <small className={ev.last_status === "error" ? "mg-bad" : ev.last_status === "skipped" ? "mg-warn" : ""}>
                    Última vez: {fmtDate(ev.last_run_at)} — {ev.last_message}
                  </small>
                )}
              </div>
              <div className="ev-actions">
                {ev.active_until
                  ? <button className="mc-btn mc-btn--ghost mc-btn--sm" onClick={() => act(ev, "end")}>Terminar ya</button>
                  : <button className="mc-btn mc-btn--ghost mc-btn--sm" onClick={() => act(ev, "start")}>Empezar ya</button>}
                <button className="mc-btn mc-btn--ghost mc-btn--sm" onClick={() => setForm(ev)}>Editar</button>
                <button className="mc-btn mc-btn--ghost mc-btn--sm" onClick={() => act(ev, "toggle")}>{ev.enabled ? "Pausar" : "Activar"}</button>
                <button className="mc-btn mc-btn--danger mc-btn--sm" onClick={() => act(ev, "delete")}>Borrar</button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
