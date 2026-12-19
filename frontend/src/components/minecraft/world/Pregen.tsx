// =========================================================
// Pre-generar el mundo (Chunky): se genera el terreno de una
// vez para que después no haya lag al explorar.
// =========================================================

import { useCallback, useEffect, useState } from "react";
import { api, getApiError } from "../../../services/api";
import { toast } from "../../Toast";
import { can, type Access } from "../../../utils/access";
import type { PregenInfo } from "./data";

type Dim = "overworld" | "nether" | "end";
const DIMS: { id: Dim; label: string; emoji: string }[] = [
  { id: "overworld", label: "Mundo normal", emoji: "🌳" },
  { id: "nether", label: "Nether", emoji: "🔥" },
  { id: "end", label: "End", emoji: "🌌" },
];
const RADII = [500, 1000, 2000, 3000, 5000];
const STATE_LABEL = { running: "Generando", paused: "En pausa", finished: "Terminado", stopped: "Cancelado" } as const;

function estimate(shape: "square" | "circle", radius: number) {
  const side = Math.ceil((radius * 2) / 16);
  const chunks = Math.round(shape === "circle" ? (Math.PI * side * side) / 4 : side * side);
  // ~ 10 KB por chunk en disco y ~ 40 chunks por segundo en un equipo normal
  return { chunks, mb: Math.round((chunks * 10) / 1024), minutes: Math.max(1, Math.round(chunks / 40 / 60)) };
}

export default function Pregen({ base, info: initial, online, running, access, reload }: {
  base: string; info: PregenInfo; online: boolean; running: boolean; access?: Access; reload: () => Promise<void>;
}) {
  const canManage = can(access, "manage");
  const canFiles = can(access, "files");
  const [info, setInfo] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [form, setForm] = useState({ dimension: "overworld" as Dim, shape: "square" as "square" | "circle", radius: 1000, center: "spawn" as "spawn" | "coords", x: "0", z: "0" });

  useEffect(() => setInfo(initial), [initial]);

  const poll = useCallback(async () => {
    try { setInfo((await api.get<PregenInfo>(`${base}/pregen`)).data); } catch { /* sigue con lo último */ }
  }, [base]);

  const active = info.tasks.some((t) => t.state === "running");
  useEffect(() => {
    if (!active || !online) return;
    const t = setInterval(poll, 5000);
    return () => clearInterval(t);
  }, [active, online, poll]);

  const run = async (key: string, fn: () => Promise<{ data: { message?: string } }>) => {
    setBusy(key);
    try { const r = await fn(); toast.success(r.data.message ?? "Listo"); await poll(); await reload(); }
    catch (e) {
      const reason = (e as { response?: { data?: { reason?: string } } }).response?.data?.reason;
      if (reason === "confirm" && window.confirm("Ya había un pre-generado empezado en ese mundo. ¿Empezar de nuevo desde cero?")) {
        await run("confirm", () => api.post(`${base}/pregen/control`, { action: "confirm" }));
        return;
      }
      if (reason === "disk" && window.confirm("Chunky avisa que podría faltar espacio en disco. ¿Seguir igual?")) {
        await run("confirm", () => api.post(`${base}/pregen/control`, { action: "confirm" }));
        return;
      }
      toast.error(getApiError(e));
    }
    finally { setBusy(null); }
  };

  if (!info.supported) {
    return <p className="pl-hint">🧱 El pre-generado necesita Paper, Purpur, Spigot, Fabric, Forge o NeoForge (usa el plugin/mod Chunky).</p>;
  }

  const est = estimate(form.shape, form.radius);

  return (
    <>
      <p className="pl-hint">
        🧱 <b>¿Para qué sirve?</b> Cuando alguien explora un lugar nuevo, el servidor tiene que crear ese terreno en el momento y eso da lag.
        Pre-generar crea el mundo de una vez (mejor cuando no hay nadie jugando). Combínalo con el <b>borde del mundo</b> del mismo tamaño.
      </p>

      {!info.installed ? (
        <section className="pl-sec">
          <h3 className="pl-sec-title">Instalar Chunky</h3>
          <p className="pl-note">Se instala gratis desde Modrinth. Después hay que reiniciar el servidor una vez.</p>
          <div className="wd-actions">
            <button className="btn btn-primary btn-sm" disabled={!canFiles || !!busy} onClick={() => run("install", () => api.post(`${base}/pregen/install`))}>
              {busy === "install" ? "Instalando…" : "Instalar Chunky"}
            </button>
          </div>
          {!canFiles && <p className="pl-note">Necesitas permiso de archivos para instalarlo.</p>}
        </section>
      ) : (
        <>
          {info.tasks.length > 0 && (
            <section className="pl-sec">
              <h3 className="pl-sec-title">Progreso</h3>
              {info.tasks.map((t) => (
                <div key={t.world} className="wd-task">
                  <div className="wd-task-top">
                    <b>{t.world}</b>
                    <span className={`pl-badge ${t.state === "running" ? "pl-badge--on" : t.state === "finished" ? "pl-badge--wl" : ""}`}>{STATE_LABEL[t.state]}</span>
                    <span className="pl-muted">{t.processed.toLocaleString("es")} chunks{t.rate ? ` · ${t.rate} por segundo` : ""}{t.eta && t.state === "running" ? ` · faltan ${t.eta}` : ""}</span>
                  </div>
                  <div className="wd-bar" role="progressbar" aria-valuenow={Math.round(t.percent)} aria-valuemin={0} aria-valuemax={100}>
                    <span style={{ width: `${Math.min(100, t.percent)}%` }} />
                  </div>
                  <div className="wd-task-pct">{t.percent.toFixed(1)}%</div>
                </div>
              ))}
              {canManage && online && (
                <div className="wd-actions">
                  {active && <button className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => run("pause", () => api.post(`${base}/pregen/control`, { action: "pause" }))}>⏸ Pausar</button>}
                  {info.tasks.some((t) => t.state === "paused") && <button className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => run("continue", () => api.post(`${base}/pregen/control`, { action: "continue" }))}>▶ Seguir</button>}
                  {info.tasks.some((t) => t.state === "running" || t.state === "paused") && (
                    <button className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => window.confirm("¿Cancelar el pre-generado? Lo ya generado se queda.") && run("cancel", () => api.post(`${base}/pregen/control`, { action: "cancel" }))}>✕ Cancelar</button>
                  )}
                </div>
              )}
            </section>
          )}

          <section className="pl-sec">
            <h3 className="pl-sec-title">Nuevo pre-generado</h3>
            {!online && <p className="pl-note">💤 {running ? "Espera a que el servidor termine de encender." : "Enciende el servidor para pre-generar."}</p>}
            <div className="wd-presets">
              {DIMS.map((d) => (
                <button key={d.id} className={`wd-preset ${form.dimension === d.id ? "wd-preset--on" : ""}`} onClick={() => setForm({ ...form, dimension: d.id })}>
                  <span aria-hidden>{d.emoji}</span>{d.label}
                </button>
              ))}
            </div>
            <div className="wd-presets">
              <button className={`wd-preset wd-preset--sm ${form.shape === "square" ? "wd-preset--on" : ""}`} onClick={() => setForm({ ...form, shape: "square" })}>⬛ Cuadrado</button>
              <button className={`wd-preset wd-preset--sm ${form.shape === "circle" ? "wd-preset--on" : ""}`} onClick={() => setForm({ ...form, shape: "circle" })}>⚫ Círculo</button>
            </div>
            <label className="wd-range">
              <span>Radio: <b>{form.radius.toLocaleString("es")}</b> bloques desde el centro</span>
              <input type="range" min={100} max={10000} step={100} value={form.radius} onChange={(e) => setForm({ ...form, radius: Number(e.target.value) })} />
            </label>
            <div className="wd-presets">
              {RADII.map((r) => (
                <button key={r} className={`wd-preset wd-preset--sm ${form.radius === r ? "wd-preset--on" : ""}`} onClick={() => setForm({ ...form, radius: r })}>{r.toLocaleString("es")}</button>
              ))}
            </div>
            <div className="wd-presets">
              <button className={`wd-preset wd-preset--sm ${form.center === "spawn" ? "wd-preset--on" : ""}`} onClick={() => setForm({ ...form, center: "spawn" })}>📍 Centro en la aparición</button>
              <button className={`wd-preset wd-preset--sm ${form.center === "coords" ? "wd-preset--on" : ""}`} onClick={() => setForm({ ...form, center: "coords" })}>🎯 Otras coordenadas</button>
            </div>
            {form.center === "coords" && (
              <div className="wd-form">
                <label>X<input className="input" type="number" value={form.x} onChange={(e) => setForm({ ...form, x: e.target.value })} /></label>
                <label>Z<input className="input" type="number" value={form.z} onChange={(e) => setForm({ ...form, z: e.target.value })} /></label>
              </div>
            )}
            <p className="pl-note">
              Aprox. <b>{est.chunks.toLocaleString("es")}</b> chunks · <b>~{est.mb.toLocaleString("es")} MB</b> de disco · unos <b>{est.minutes} min</b> (depende del equipo).
              {form.radius >= 5000 && " Es grande: mejor déjalo de noche."}
            </p>
            <div className="wd-actions">
              <button className="btn btn-primary btn-sm" disabled={!canManage || !online || !!busy || active}
                onClick={() => run("start", () => api.post(`${base}/pregen`, {
                  dimension: form.dimension, shape: form.shape, radius: form.radius,
                  center: form.center === "spawn" ? "spawn" : { x: Number(form.x || 0), z: Number(form.z || 0) },
                }))}>
                {busy === "start" ? "Empezando…" : "Empezar a pre-generar"}
              </button>
              {active && <span className="pl-muted">Ya hay uno en marcha.</span>}
            </div>
          </section>
        </>
      )}
    </>
  );
}
