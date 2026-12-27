// =========================================================
// PESTAÑA ADMINISTRAR — Cambiar versión, clonar, servidores
// temporales y temporadas (guardar el mundo y empezar otro).
// =========================================================

import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, getApiError } from "../../../services/api";
import { toast } from "../../Toast";
import { can, isAdmin, type Access } from "../../../utils/access";
import { SOFTWARE_LABEL } from "../detail/types";
import { timeLeft } from "./time";
import EventModeCard from "./EventModeCard";
import FoliaCard from "./FoliaCard";

interface Props {
  instance: {
    id: number; name: string; software: string; version: string; edition: string; status: string;
    launch_type?: string | null; expires_at?: string | null; access?: Access; backup_before_changes?: boolean;
  };
  reload: () => void;
}

interface Season { id: string; name: string; archivedAt: string; seed: string | null; version: string | null; sizeMb: number }
interface Check { ok: boolean; downgrade: boolean; warnings: string[]; error?: string }

const FAMILY: Record<string, string[]> = {
  paper: ["paper", "purpur", "folia", "spigot"], purpur: ["purpur", "paper", "folia", "spigot"], folia: ["folia", "paper", "purpur"], spigot: ["spigot", "paper", "purpur"],
  fabric: ["fabric", "neoforge", "forge"], forge: ["forge", "neoforge", "fabric"], neoforge: ["neoforge", "forge", "fabric"],
  vanilla: ["vanilla", "paper", "purpur", "fabric", "neoforge", "forge"],
  velocity: ["velocity"],
};
const HOURS = [{ h: 2, label: "2 h" }, { h: 6, label: "6 h" }, { h: 24, label: "1 día" }, { h: 72, label: "3 días" }, { h: 168, label: "1 semana" }];

export default function ManageTab({ instance, reload }: Props) {
  const navigate = useNavigate();
  const admin = isAdmin();
  // Duración y versión: también el dueño del servidor (clonar crea uno nuevo: solo admin)
  const owner = can(instance.access, "owner");
  const canManage = can(instance.access, "manage");
  const running = instance.status !== "offline";
  const base = `/api/minecraft/${instance.id}`;
  const [busy, setBusy] = useState<string | null>(null);

  // ── Versión ──
  const [target, setTarget] = useState({ software: instance.software, version: "" });
  const [versions, setVersions] = useState<string[]>([]);
  const [check, setCheck] = useState<Check | null>(null);
  // Por defecto, lo que diga Estabilidad → Backup antes de cambios
  const [backup, setBackup] = useState(!!instance.backup_before_changes);
  const tsw = target.software;
  useEffect(() => {
    let alive = true;
    api.get<{ versions: string[] }>("/api/minecraft/software/versions", { params: { software: tsw } })
      .then((r) => alive && setVersions((r.data.versions ?? []).filter((v) => /^\d+\.\d+(\.\d+)?$/.test(v))))
      .catch(() => alive && setVersions([]));
    return () => { alive = false; };
  }, [tsw]);
  const tv = target.version;
  useEffect(() => {
    if (!tv) { setCheck(null); return; }
    let alive = true;
    api.get<Check>(`${base}/version/check`, { params: { software: tsw, version: tv } })
      .then((r) => alive && setCheck(r.data)).catch(() => alive && setCheck(null));
    return () => { alive = false; };
  }, [base, tsw, tv]);

  // ── Clonar ──
  const [clone, setClone] = useState({ name: `${instance.name} (copia)`, withWorld: true, temporary: false, hours: 24 });

  // ── Temporadas ──
  const [seasons, setSeasons] = useState<Season[]>([]);
  const [season, setSeason] = useState({ name: "", seed: "" });
  const loadSeasons = useCallback(() => {
    api.get<{ seasons: Season[] }>(`${base}/seasons`).then((r) => setSeasons(r.data.seasons)).catch(() => setSeasons([]));
  }, [base]);
  useEffect(() => { loadSeasons(); }, [loadSeasons]);

  const run = async (key: string, fn: () => Promise<{ data: { message?: string; warnings?: string[] } }>, after?: () => void) => {
    setBusy(key);
    try {
      const r = await fn();
      toast.success(r.data.message ?? "Listo");
      for (const w of r.data.warnings ?? []) toast.warning(w);
      after?.();
      reload();
      loadSeasons();
    } catch (e) { toast.error(getApiError(e)); }
    finally { setBusy(null); }
  };

  const left = timeLeft(instance.expires_at);
  const imported = !!instance.launch_type;
  const fam = FAMILY[instance.software] ?? [instance.software];

  return (
    <div className="mg">
      {instance.edition === "java" && instance.software !== "velocity" && (
        <EventModeCard instanceId={instance.id} canManage={canManage} admin={admin} />
      )}
      {["paper", "purpur", "folia"].includes(instance.software) && <FoliaCard instanceId={instance.id} />}

      {/* ── Temporal ── */}
      {(left || owner) && (
        <section className={`mg-card ${left ? "mg-card--temp" : ""}`}>
          <h3>⏳ Duración</h3>
          {left ? (
            <p>Este servidor es <b>temporal</b>: se borra solo en <b>{left}</b> (con todo su contenido). Avisa en el chat 5 minutos antes.</p>
          ) : (
            <p>Es <b>permanente</b>. Si lo conviertes en temporal, se borrará solo cuando termine el tiempo.</p>
          )}
          {owner && (
            <div className="mg-row">
              <span className="pl-muted">{left ? "Cambiar a:" : "Volver temporal por:"}</span>
              {HOURS.map((h) => (
                <button key={h.h} className="btn btn-ghost btn-sm" disabled={!!busy}
                  onClick={() => (left || window.confirm(`¿Seguro? "${instance.name}" se borrará solo en ${h.label}.`)) && run(`exp-${h.h}`, () => api.put(`${base}/expiry`, { hours: h.h }))}>
                  {h.label}
                </button>
              ))}
              {left && <button className="btn btn-primary btn-sm" disabled={!!busy} onClick={() => run("exp-off", () => api.put(`${base}/expiry`, { hours: null }))}>Hacer permanente</button>}
            </div>
          )}
        </section>
      )}

      {/* ── Versión ── */}
      {owner && instance.edition === "java" && (
        <section className="mg-card">
          <h3>🔄 Cambiar versión</h3>
          {imported ? (
            <p className="pl-note">Este servidor viene de un modpack: para cambiar de versión instala la versión nueva del pack.</p>
          ) : (
            <>
              <p>Ahora: <b>{SOFTWARE_LABEL[instance.software] ?? instance.software} {instance.version}</b>. El mundo se conserva; el servidor nuevo se descarga solo.</p>
              <div className="mg-row">
                <label className="mg-field">Software
                  <select className="input" value={target.software} onChange={(e) => setTarget({ software: e.target.value, version: "" })}>
                    {fam.map((s) => <option key={s} value={s}>{SOFTWARE_LABEL[s] ?? s}</option>)}
                  </select>
                </label>
                <label className="mg-field">Versión
                  <select className="input" value={target.version} onChange={(e) => setTarget({ ...target, version: e.target.value })}>
                    <option value="">Elige…</option>
                    {versions.map((v) => <option key={v} value={v}>{v}{v === instance.version && target.software === instance.software ? " (actual)" : ""}</option>)}
                  </select>
                </label>
              </div>
              {check && !check.ok && check.error && <p className="mg-bad">{check.error}</p>}
              {check?.ok && check.warnings.map((w) => <p key={w} className={check.downgrade ? "mg-bad" : "mg-warn"}>⚠️ {w}</p>)}
              <label className="cw-toggle">
                <span className="pl-switch">
                  <input type="checkbox" checked={backup} onChange={(e) => setBackup(e.target.checked)} />
                  <span className="pl-switch-track" aria-hidden><span /></span>
                </span>
                <span><b>Hacer un backup antes</b><small>Si algo sale mal, se restaura desde la pestaña Backups. Viene marcado si activaste “Backup antes de cambios” en Estabilidad.</small></span>
              </label>
              {running && <p className="mg-warn">Apaga el servidor para cambiar la versión.</p>}
              <div className="mg-row">
                <button className="btn btn-primary btn-sm" disabled={!check?.ok || running || !!busy}
                  onClick={() => {
                    if (check?.downgrade && !window.confirm("Bajar de versión puede ROMPER el mundo. ¿Seguro que quieres seguir?")) return;
                    run("version", () => api.put(`${base}/version`, { ...target, backup, force: !!check?.downgrade }), () => setTarget({ software: target.software, version: "" }));
                  }}>
                  {busy === "version" ? (backup ? "Haciendo backup…" : "Cambiando…") : "Cambiar versión"}
                </button>
              </div>
            </>
          )}
        </section>
      )}

      {/* ── Clonar ── */}
      {admin && (
        <section className="mg-card">
          <h3>📄 Clonar servidor</h3>
          <p>Hace una copia con sus plugins/mods y configuración, en otro puerto. Sirve para probar cambios sin arriesgar el original. Se puede copiar encendido.</p>
          <div className="mg-row">
            <label className="mg-field mg-field--grow">Nombre de la copia
              <input className="input" maxLength={60} value={clone.name} onChange={(e) => setClone({ ...clone, name: e.target.value })} />
            </label>
          </div>
          <div className="mg-row">
            {instance.software !== "velocity" && <label className="cw-toggle">
              <span className="pl-switch">
                <input type="checkbox" checked={clone.withWorld} onChange={(e) => setClone({ ...clone, withWorld: e.target.checked })} />
                <span className="pl-switch-track" aria-hidden><span /></span>
              </span>
              <span><b>Copiar también el mundo</b><small>Si lo apagas, la copia empieza con un mundo nuevo.</small></span>
            </label>}
            <label className="cw-toggle">
              <span className="pl-switch">
                <input type="checkbox" checked={clone.temporary} onChange={(e) => setClone({ ...clone, temporary: e.target.checked })} />
                <span className="pl-switch-track" aria-hidden><span /></span>
              </span>
              <span><b>Copia temporal</b><small>Se borra sola al terminar el tiempo.</small></span>
            </label>
          </div>
          {clone.temporary && (
            <div className="mg-row">
              {HOURS.map((h) => <button key={h.h} className={`pl-chip ${clone.hours === h.h ? "pl-chip--on" : ""}`} onClick={() => setClone({ ...clone, hours: h.h })}>{h.label}</button>)}
            </div>
          )}
          <div className="mg-row">
            <button className="btn btn-primary btn-sm" disabled={!clone.name.trim() || !!busy}
              onClick={async () => {
                setBusy("clone");
                try {
                  const r = await api.post<{ message: string; instance: { id: number } }>(`${base}/clone`, { name: clone.name, withWorld: clone.withWorld, hours: clone.temporary ? clone.hours : null });
                  toast.success(r.data.message);
                  navigate(`/minecraft/${r.data.instance.id}`);
                } catch (e) { toast.error(getApiError(e)); }
                finally { setBusy(null); }
              }}>
              {busy === "clone" ? "Copiando…" : "Crear copia"}
            </button>
          </div>
        </section>
      )}

      {/* ── Temporadas (un proxy no tiene mundo) ── */}
      {instance.software !== "velocity" && <section className="mg-card">
        <h3>🗓️ Temporadas</h3>
        <p>¿Quieren empezar de cero sin perder lo construido? Guarda el mundo actual como temporada y al encender se crea uno nuevo. Puedes volver a cualquier temporada cuando quieras.</p>
        {seasons.length > 0 && (
          <ul className="mg-seasons">
            {seasons.map((s) => (
              <li key={s.id}>
                <div>
                  <b>{s.name}</b>
                  <small>{new Date(s.archivedAt).toLocaleDateString("es-CL", { dateStyle: "medium" })} · {s.sizeMb.toLocaleString("es")} MB{s.version ? ` · ${s.version}` : ""}{s.seed ? ` · semilla ${s.seed}` : ""}</small>
                </div>
                {canManage && (
                  <span className="mg-row">
                    <button className="btn btn-ghost btn-sm" disabled={running || !!busy}
                      onClick={() => window.confirm(`¿Volver a "${s.name}"? El mundo actual se guarda como otra temporada.`) && run(`r-${s.id}`, () => api.post(`${base}/seasons/${s.id}/restore`))}>
                      Volver a esta
                    </button>
                    <button className="btn btn-ghost btn-sm" disabled={!!busy}
                      onClick={() => window.confirm(`¿Borrar "${s.name}" para siempre? No se puede deshacer.`) && run(`d-${s.id}`, () => api.delete(`${base}/seasons/${s.id}`))}>
                      Borrar
                    </button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
        {canManage && (
          <>
            <div className="mg-row">
              <label className="mg-field mg-field--grow">Nombre de la temporada que termina
                <input className="input" maxLength={60} placeholder={`Temporada ${seasons.length + 1}`} value={season.name} onChange={(e) => setSeason({ ...season, name: e.target.value })} />
              </label>
              <label className="mg-field">Semilla del mundo nuevo
                <input className="input" maxLength={64} placeholder="al azar" value={season.seed} onChange={(e) => setSeason({ ...season, seed: e.target.value })} />
              </label>
            </div>
            {running && <p className="mg-warn">Apaga el servidor para cambiar de temporada.</p>}
            <div className="mg-row">
              <button className="btn btn-primary btn-sm" disabled={running || !!busy}
                onClick={() => window.confirm("Se guardará el mundo actual y al encender se creará uno nuevo. ¿Seguir?") &&
                  run("season", () => api.post(`${base}/seasons`, { name: season.name || `Temporada ${seasons.length + 1}`, seed: season.seed }), () => setSeason({ name: "", seed: "" }))}>
                Empezar temporada nueva
              </button>
            </div>
            <p className="pl-note">Las temporadas quedan en la carpeta <code>quesito-temporadas</code> (pestaña Archivos), por si quieres descargarlas.</p>
          </>
        )}
      </section>}
    </div>
  );
}
