// =========================================================
// Modo evento: ajustes para muchos jugadores en un clic, con
// "Volver a como estaba". Se aplica al reiniciar el servidor.
// =========================================================

import { useCallback, useEffect, useState } from "react";
import { api, getApiError } from "../../../services/api";
import { toast } from "../../Toast";

interface Change { label: string; current: string | null; event: string; file: string }
interface Status {
  active: boolean; appliedAt: string | null; pending: string[]; changes: Change[];
  software: string; governor: string | null;
}

const fmt = (v: string | null) => (v === null ? "—" : v === "true" ? "sí" : v === "false" ? "no" : v);

export default function EventModeCard({ instanceId, canManage, admin, onRestart }: {
  instanceId: number; canManage: boolean; admin: boolean; onRestart?: () => void;
}) {
  const base = `/api/minecraft/${instanceId}/event-mode`;
  const [st, setSt] = useState<Status | null>(null);
  const [max, setMax] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  const load = useCallback(() => {
    api.get<Status>(base).then((r) => setSt(r.data)).catch(() => {});
  }, [base]);
  useEffect(() => { load(); }, [load]);

  const done = (r: { restart?: boolean; cpu?: boolean }, msg: string) => {
    toast.success(r.restart ? `${msg} Reinicia el servidor para que se aplique.` : msg);
    if (r.restart) onRestart?.();
    load();
  };

  const activate = async () => {
    setBusy(true);
    try {
      const n = max.trim() ? Number(max) : null;
      const { data } = await api.post<{ restart: boolean; cpu: boolean }>(base, { maxPlayers: n });
      done(data, data.cpu ? "Modo evento activado y CPU en máximo rendimiento." : "Modo evento activado.");
    } catch (e) { toast.error(getApiError(e)); }
    finally { setBusy(false); }
  };

  const restore = async () => {
    if (!window.confirm("¿Volver a los ajustes de antes del modo evento?")) return;
    setBusy(true);
    try { const { data } = await api.delete<{ restart: boolean }>(base); done(data, "Ajustes restaurados."); }
    catch (e) { toast.error(getApiError(e)); }
    finally { setBusy(false); }
  };

  if (!st) return null;
  const differ = st.changes.filter((c) => c.current !== c.event).length;

  return (
    <section className={`mg-card ${st.active ? "mg-card--event" : ""}`}>
      <h3>🎪 Modo evento {st.active && <span className="ev-badge">activo</span>}</h3>
      <p>
        Deja el servidor listo para <b>muchos jugadores</b>: los mobs lejanos «duermen», hay menos mobs por jugador,
        menos choques entre entidades y explosiones más livianas. Casi no se nota al jugar y aguanta bastante más gente.
        Se guarda una copia de tus ajustes para volver atrás con un clic.
      </p>
      {st.active && st.appliedAt && (
        <p>Activado el <b>{new Date(st.appliedAt).toLocaleString()}</b>{differ ? <> · <span className="mg-warn">{differ} ajuste(s) todavía no aplicados: dale «Aplicar de nuevo»</span></> : null}.</p>
      )}
      {st.pending.length > 0 && (
        <p className="mg-warn">Algunos archivos ({st.pending.join(", ")}) se crean la primera vez que el servidor enciende. Enciéndelo una vez y vuelve a aplicar para que el modo evento quede completo.</p>
      )}
      {admin && st.governor && st.governor !== "performance" && !st.active && (
        <p>La CPU está en modo <b>{st.governor}</b>: al activar se pone en <b>máximo rendimiento</b> (y vuelve al desactivar). El ahorro nocturno no la baja mientras haya un evento.</p>
      )}

      {canManage && (
        <div className="mg-row">
          <label className="mg-field">Jugadores máximos (opcional)
            <input className="input" type="number" min={1} max={1000} placeholder="sin cambiar" value={max} onChange={(e) => setMax(e.target.value)} />
          </label>
          <button className="btn btn-primary btn-sm" disabled={busy} onClick={activate}>
            {busy ? <span className="spinner" /> : st.active ? "Aplicar de nuevo" : "Activar modo evento"}
          </button>
          {st.active && <button className="btn btn-ghost btn-sm" disabled={busy} onClick={restore}>Volver a como estaba</button>}
        </div>
      )}

      <button className="btn btn-ghost btn-sm ev-toggle" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        {open ? "Ocultar qué cambia" : `Ver qué cambia (${st.changes.length})`}
      </button>
      {open && (
        <ul className="ev-list">
          {st.changes.map((c) => (
            <li key={`${c.file}:${c.label}`} className={c.current === c.event ? "ev-ok" : ""}>
              <span>{c.label}</span>
              <small>{c.file}: {fmt(c.current)} → <b>{fmt(c.event)}</b></small>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
