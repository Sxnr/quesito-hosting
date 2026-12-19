// =========================================================
// PESTAÑA RED — servidores detrás del proxy Velocity.
// Agregar/quitar, nombre dentro del proxy (/server <nombre>)
// y el orden (el primero es donde entran los jugadores).
// =========================================================

import { useCallback, useEffect, useState } from "react";
import { Link as RLink } from "react-router-dom";
import { api, getApiError } from "../../../services/api";
import { toast } from "../../Toast";
import { isAdmin } from "../../../utils/access";
import { SOFTWARE_LABEL } from "../detail/types";

interface Link { backend_id: number; server_key: string; name: string; software: string; version: string; status: string; port: number; issues: string[] }
interface Candidate { id: number; name: string; software: string; version: string; problem: string | null; network: string | null; running: boolean }
interface ProxyInfo { role: "proxy"; port: number; links: Link[]; candidates: Candidate[] }

const STATUS: Record<string, { label: string; cls: string }> = {
  online: { label: "En línea", cls: "px-dot--on" },
  starting: { label: "Encendiendo", cls: "px-dot--wait" },
  stopping: { label: "Apagando", cls: "px-dot--wait" },
  offline: { label: "Apagado", cls: "" },
};

export default function ProxyTab({ instanceId, proxyOnline }: { instanceId: number; proxyOnline: boolean }) {
  const base = `/api/minecraft/${instanceId}/proxy`;
  const admin = isAdmin();
  const [info, setInfo] = useState<ProxyInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [pick, setPick] = useState<number | "">("");
  const [editing, setEditing] = useState<{ id: number; key: string } | null>(null);

  const load = useCallback(() => {
    api.get(base).then((r) => setInfo(r.data)).catch((err) => toast.error(getApiError(err, "No se pudo cargar la red")));
  }, [base]);
  useEffect(load, [load]);

  const run = async (fn: () => Promise<{ data: { message?: string; reloaded?: boolean } }>) => {
    setBusy(true);
    try {
      const r = await fn();
      toast.success(r.data.message ?? "Listo");
      load();
    } catch (err) {
      toast.error(getApiError(err));
    } finally {
      setBusy(false);
    }
  };

  if (!info) return <div className="mcd-tab-content"><p className="mcd-empty-text">Cargando…</p></div>;

  const move = (i: number, d: -1 | 1) => {
    const ids = info.links.map((l) => l.backend_id);
    const j = i + d;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    void run(() => api.put(`${base}/order`, { ids }));
  };

  const usable = info.candidates.filter((c) => !c.problem && !c.network);
  const chosen = info.candidates.find((c) => c.id === pick);

  return (
    <div className="mcd-tab-content px">
      <section className="mg-card">
        <h3>🔀 Cómo funciona</h3>
        <p>
          Tus amigos se conectan <b>solo al proxy</b> (puerto <b>{info.port}</b>, o el dominio que le pongas en la pestaña Dominio) y entran al
          primer servidor de la lista. Para cambiar de servidor escriben <code>/server nombre</code>.
          Los servidores conectados quedan cerrados hacia afuera: solo se puede entrar pasando por aquí.
        </p>
        {!proxyOnline && info.links.length > 0 && <p className="mg-warn">El proxy está apagado: enciéndelo junto con sus servidores.</p>}
      </section>

      <section className="mg-card">
        <h3>Servidores de la red</h3>
        {info.links.length === 0 && <p>Todavía no hay servidores. Agrega al menos uno (por ejemplo un lobby).</p>}
        <ol className="px-list">
          {info.links.map((l, i) => (
            <li key={l.backend_id}>
              <span className="px-pos">{i === 0 ? "Entrada" : i + 1}</span>
              <div className="px-info">
                <b>
                  <RLink to={`/minecraft/${l.backend_id}`}>{l.name}</RLink>
                  <span className={`px-dot ${STATUS[l.status]?.cls ?? ""}`} title={STATUS[l.status]?.label ?? l.status} />
                </b>
                {editing?.id === l.backend_id ? (
                  <form className="mg-row" onSubmit={(e) => { e.preventDefault(); void run(() => api.put(`${base}/servers/${l.backend_id}`, { key: editing.key })).then(() => setEditing(null)); }}>
                    <input className="input" autoFocus value={editing.key} maxLength={32} onChange={(e) => setEditing({ ...editing, key: e.target.value.toLowerCase() })} />
                    <button className="btn btn-primary btn-sm" disabled={busy}>Guardar</button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(null)}>Cancelar</button>
                  </form>
                ) : (
                  <small>
                    <code>/server {l.server_key}</code> · {SOFTWARE_LABEL[l.software] ?? l.software} {l.version} · puerto interno {l.port}
                  </small>
                )}
                {l.issues.map((m) => <small key={m} className="mg-bad">⚠️ {m}</small>)}
              </div>
              {admin && (
                <div className="px-actions">
                  <button className="mc-btn mc-btn--ghost mc-btn--sm" disabled={busy || i === 0} onClick={() => move(i, -1)} aria-label="Subir">↑</button>
                  <button className="mc-btn mc-btn--ghost mc-btn--sm" disabled={busy || i === info.links.length - 1} onClick={() => move(i, 1)} aria-label="Bajar">↓</button>
                  <button className="mc-btn mc-btn--ghost mc-btn--sm" disabled={busy} onClick={() => setEditing({ id: l.backend_id, key: l.server_key })}>Renombrar</button>
                  <button className="mc-btn mc-btn--danger mc-btn--sm" disabled={busy}
                    onClick={() => window.confirm(`¿Sacar "${l.name}" de la red? Vuelve a ser un servidor normal (hay que apagarlo antes).`) && run(() => api.delete(`${base}/servers/${l.backend_id}`))}>
                    Quitar
                  </button>
                </div>
              )}
            </li>
          ))}
        </ol>
      </section>

      {admin && (
        <section className="mg-card">
          <h3>Agregar un servidor</h3>
          <p>Solo Paper o Purpur 1.19+. Tiene que estar <b>apagado</b>: el panel le activa el reenvío seguro de Velocity y lo deja escuchando solo dentro de esta máquina.</p>
          <div className="mg-row">
            <label className="mg-field mg-field--grow">Servidor
              <select className="input" value={pick} onChange={(e) => setPick(e.target.value ? Number(e.target.value) : "")}>
                <option value="">Elige…</option>
                {usable.map((c) => <option key={c.id} value={c.id}>{c.name} — {SOFTWARE_LABEL[c.software] ?? c.software} {c.version}{c.running ? " (encendido)" : ""}</option>)}
              </select>
            </label>
            <button className="btn btn-primary btn-sm" disabled={busy || !chosen || chosen.running}
              onClick={() => chosen && run(() => api.post(`${base}/servers`, { backendId: chosen.id })).then(() => setPick(""))}>
              Conectar
            </button>
          </div>
          {chosen?.running && <p className="mg-warn">Apaga "{chosen.name}" primero.</p>}
          {info.candidates.some((c) => c.problem || c.network) && (
            <details className="px-no">
              <summary>Servidores que no se pueden agregar</summary>
              <ul>
                {info.candidates.filter((c) => c.problem || c.network).map((c) => (
                  <li key={c.id}><b>{c.name}</b>: {c.network ? `ya está en la red "${c.network}"` : c.problem}</li>
                ))}
              </ul>
            </details>
          )}
        </section>
      )}
    </div>
  );
}
