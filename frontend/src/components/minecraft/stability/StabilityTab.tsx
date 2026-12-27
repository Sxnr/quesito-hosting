// =========================================================
// PESTAÑA ESTABILIDAD — crasheos explicados, arranque seguro,
// apagado por inactividad / encender al entrar, backup antes de
// cambios (opcional) y buscador de lag.
// =========================================================

import { useCallback, useEffect, useState } from "react";
import { api, getApiError } from "../../../services/api";
import { toast } from "../../Toast";
import { can, type Access } from "../../../utils/access";
import LagFinder from "./LagFinder";
import TpsLive from "./TpsLive";
import EntityMap from "./EntityMap";
import LoadTest from "./LoadTest";

interface Settings { idle_shutdown_minutes: number; wake_on_join: boolean; safe_start: boolean; backup_before_changes: boolean }
interface Crash {
  id: number; created_at: string; exit_code: string | null; during_start: boolean; kind: string; title: string;
  explanation: string; advice: string[]; culprit: string | null; culprit_file: string | null; excerpt: string[];
  crash_report: string | null; seen: boolean;
}
interface SafeMode { at: string; reason: string; worked?: boolean; disabled: Array<{ folder: string; file: string }> }
interface PreChange { id: number; size_bytes: string; scope: string; note: string | null; created_at: string }
interface Live {
  status: string; players: number; emptySince: string | null; emptyMinutes: number | null; sleeping: boolean; wakePort: number | null;
  wakeError: string | null; idleStopped: boolean; failedStarts: number;
}
interface Data {
  settings: Settings; live: Live; crashes: Crash[]; safeMode: SafeMode | null; safeStartAfter: number;
  newSinceGood: Array<{ folder: string; file: string; name: string }> | null; preChange: PreChange[];
  idleChoices: number[]; java: boolean; proxy: boolean; backupsBusy: boolean;
  spark: { supported: boolean; builtIn: boolean; installed: boolean };
}

const KIND_ICON: Record<string, string> = {
  memory: "🧠", "memory-host": "🧠", java: "☕", port: "🔌", "mod-deps": "🧩", "mod-incompatible": "🧩", "client-mod": "🖥️",
  mixin: "🧩", duplicate: "📑", ticking: "🐛", freeze: "🧊", world: "🌍", jar: "📦", config: "📝", unknown: "❓",
};

const when = (iso: string) => new Date(iso).toLocaleString("es-CL", { dateStyle: "short", timeStyle: "short" });
const plainFile = (f: string) => f.replace(/(\.\d+)?\.disabled$/, "");

function Switch({ checked, disabled, onChange, title, children }: {
  checked: boolean; disabled?: boolean; onChange: (v: boolean) => void; title: string; children?: React.ReactNode;
}) {
  return (
    <label className="cw-toggle">
      <span className="pl-switch">
        <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
        <span className="pl-switch-track" aria-hidden><span /></span>
      </span>
      <span><b>{title}</b>{children && <small>{children}</small>}</span>
    </label>
  );
}

export default function StabilityTab({ instanceId, access, status, onChanged }: {
  instanceId: number; access?: Access; status: string; onChanged?: () => void;
}) {
  const base = `/api/minecraft/${instanceId}`;
  const canManage = can(access, "manage");
  const [data, setData] = useState<Data | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [openCrash, setOpenCrash] = useState<number | null>(null);

  const load = useCallback(() => {
    api.get<Data>(`${base}/stability`).then((r) => setData(r.data)).catch((e) => toast.error(getApiError(e)));
  }, [base]);
  useEffect(() => { load(); }, [load, status]);
  useEffect(() => {
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, [load]);
  // Al abrir la pestaña, los crasheos quedan vistos (el aviso de arriba se va)
  const unseen = data?.crashes.some((c) => !c.seen);
  useEffect(() => {
    if (unseen) api.post(`${base}/stability/seen`).then(() => onChanged?.()).catch(() => {});
  }, [unseen, base, onChanged]);

  const run = async (key: string, fn: () => Promise<{ data: { message?: string } }>) => {
    setBusy(key);
    try {
      const r = await fn();
      if (r.data.message) toast.success(r.data.message);
      load();
    } catch (e) { toast.error(getApiError(e)); }
    finally { setBusy(null); }
  };

  const save = (patch: Partial<Settings>) => run("settings", () => api.put(`${base}/stability`, patch));

  if (!data) {
    return <div className="mcd-section"><div className="skeleton skeleton-text" /><div className="skeleton skeleton-text" style={{ width: "60%" }} /></div>;
  }
  const { settings: st, live } = data;
  const latest = data.crashes[0];
  const older = data.crashes.slice(1);
  const offline = status === "offline";
  const idleLeft = live.emptyMinutes !== null && st.idle_shutdown_minutes ? st.idle_shutdown_minutes - live.emptyMinutes : null;

  return (
    <div className="st-tab">
      {/* ── Último problema ── */}
      <section className="mg-card">
        <div className="st-head">
          <h3>🩺 Detector de crasheos</h3>
          {canManage && data.crashes.length > 0 && (
            <button className="btn btn-ghost btn-sm" disabled={!!busy}
              onClick={() => window.confirm("¿Borrar el historial de crasheos?") && run("clear", () => api.delete(`${base}/stability/crashes`))}>
              Borrar historial
            </button>
          )}
        </div>
        {!latest ? (
          <p>Sin caídas registradas. Si el servidor se cae o no logra encender, aquí aparece qué pasó y qué hacer.</p>
        ) : (
          <>
            <div className={`st-crash st-crash--${latest.kind}`}>
              <div className="st-crash-title">
                <span className="st-crash-icon" aria-hidden>{KIND_ICON[latest.kind] ?? "❓"}</span>
                <div>
                  <b>{latest.title}</b>
                  <small>{when(latest.created_at)} · {latest.during_start ? "al encender" : "estando encendido"}{latest.exit_code ? ` · código ${latest.exit_code}` : ""}</small>
                </div>
              </div>
              <p>{latest.explanation}</p>
              {latest.culprit && (
                <p className="st-culprit">Sospechoso: <b>{latest.culprit}</b>{latest.culprit_file && <code>{latest.culprit_file}</code>}</p>
              )}
              {latest.advice.length > 0 && (
                <ul className="st-advice">{latest.advice.map((a) => <li key={a}>{a}</li>)}</ul>
              )}
              {latest.excerpt.length > 0 && (
                <details className="st-excerpt">
                  <summary>Ver las líneas del log{latest.crash_report ? ` (crash report: ${latest.crash_report})` : ""}</summary>
                  <pre>{latest.excerpt.join("\n")}</pre>
                </details>
              )}
            </div>
            {older.length > 0 && (
              <div className="st-older">
                <p className="pl-note">Antes:</p>
                {older.map((c) => (
                  <div key={c.id} className="st-older-row">
                    <button className="st-older-btn" onClick={() => setOpenCrash(openCrash === c.id ? null : c.id)} aria-expanded={openCrash === c.id}>
                      <span aria-hidden>{KIND_ICON[c.kind] ?? "❓"}</span>
                      <span className="st-older-title">{c.title}</span>
                      <small>{when(c.created_at)}</small>
                    </button>
                    {openCrash === c.id && (
                      <div className="st-older-body">
                        <p>{c.explanation}</p>
                        {c.advice.length > 0 && <ul className="st-advice">{c.advice.map((a) => <li key={a}>{a}</li>)}</ul>}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </section>

      {/* ── Arranque seguro ── */}
      <section className="mg-card">
        <h3>🛟 Arranque seguro</h3>
        <p>Si el servidor no logra encender {data.safeStartAfter} veces seguidas, se vuelve a intentar <b>sin los mods o plugins agregados desde la última vez que funcionó</b> (o sin el que causó el error, si se sabe). No se borra nada: quedan desactivados hasta que decidas.</p>
        {canManage && (
          <Switch checked={st.safe_start} disabled={!!busy} onChange={(v) => save({ safe_start: v })} title="Arranque seguro automático">
            Recomendado. Funciona en servidores con mods o plugins.
          </Switch>
        )}
        {live.failedStarts > 0 && !data.safeMode && (
          <p className="mg-warn">No encendió {live.failedStarts} {live.failedStarts === 1 ? "vez" : "veces"} seguidas.</p>
        )}
        {data.safeMode && (
          <div className="st-safe">
            <p><b>{data.safeMode.worked ? "✅ Encendió sin estos:" : "Desactivados por el arranque seguro:"}</b> {when(data.safeMode.at)} · {data.safeMode.reason}</p>
            <ul className="st-safe-list">
              {data.safeMode.disabled.map((d) => (
                <li key={d.file}>
                  <code>{d.folder}/{plainFile(d.file)}</code>
                  {canManage && (
                    <span className="st-safe-actions">
                      <button className="btn btn-ghost btn-sm" disabled={!!busy}
                        onClick={() => run(`en-${d.file}`, () => api.post(`${base}/stability/safe-mode`, { action: "enable", files: [d.file] }))}>Reactivar</button>
                      <button className="btn btn-ghost btn-sm" disabled={!!busy}
                        onClick={() => window.confirm(`¿Borrar ${plainFile(d.file)}?`) && run(`del-${d.file}`, () => api.post(`${base}/stability/safe-mode`, { action: "delete", files: [d.file] }))}>Borrar</button>
                    </span>
                  )}
                </li>
              ))}
            </ul>
            {data.safeMode.worked && <p>Uno de ellos era el problema. Puedes reactivarlos de a uno para encontrar cuál, o borrarlos.</p>}
            {canManage && (
              <div className="mg-row">
                <button className="btn btn-ghost btn-sm" disabled={!!busy}
                  onClick={() => run("keep", () => api.post(`${base}/stability/safe-mode`, { action: "keep" }))}>Dejarlos desactivados</button>
              </div>
            )}
          </div>
        )}
        {canManage && !data.safeMode && offline && (data.newSinceGood?.length ?? 0) > 0 && (
          <div className="st-safe">
            <p>Desde la última vez que encendió bien se agregaron: {data.newSinceGood!.map((n) => <code key={n.file}>{n.file}</code>)}</p>
            <div className="mg-row">
              <button className="btn btn-primary btn-sm" disabled={!!busy}
                onClick={() => run("safe-start", () => api.post(`${base}/stability/safe-start`))}>
                {busy === "safe-start" ? "Encendiendo…" : "Encender sin ellos"}
              </button>
            </div>
          </div>
        )}
      </section>

      {/* ── Ahorro: apagar sin jugadores / encender al entrar ── */}
      <section className="mg-card">
        <h3>💤 Apagar sin jugadores y encender al entrar</h3>
        <p>Ahorra RAM y CPU: el servidor se apaga si nadie juega y, si quieres, vuelve a encender solo cuando alguien intenta entrar (en la lista de servidores aparece como “Dormido”).</p>
        {canManage && (
          <div className="mg-row">
            <label className="mg-field">Apagar tras
              <select className="input" value={st.idle_shutdown_minutes} disabled={!!busy}
                onChange={(e) => save({ idle_shutdown_minutes: Number(e.target.value) })}>
                {[...new Set([...data.idleChoices, st.idle_shutdown_minutes])].sort((a, b) => a - b).map((m) => (
                  <option key={m} value={m}>{m === 0 ? "Nunca" : m < 60 ? `${m} min sin jugadores` : `${m / 60} h sin jugadores`}</option>
                ))}
              </select>
            </label>
          </div>
        )}
        {canManage && (
          <Switch checked={st.wake_on_join} disabled={!!busy || !data.java} onChange={(v) => save({ wake_on_join: v })} title="Encender cuando alguien quiera entrar">
            {data.java
              ? "Mientras esté apagado, el panel atiende su puerto: al primer intento de entrar lo enciende y le pide al jugador volver en unos 30 s. Con la lista blanca activa, solo despiertan los de la lista. Desactívalo si lo apagas por mantenimiento."
              : "Solo para servidores Java."}
          </Switch>
        )}
        <div className="st-live">
          {live.sleeping && <span className="st-pill st-pill--sleep">😴 Dormido: esperando jugadores en el puerto {live.wakePort}</span>}
          {live.wakeError && st.wake_on_join && <span className="st-pill st-pill--bad">No se pudo atender el puerto: {live.wakeError}</span>}
          {status === "online" && st.idle_shutdown_minutes > 0 && (
            live.players > 0
              ? <span className="st-pill">🎮 {live.players} jugando: no se apaga</span>
              : idleLeft !== null && <span className="st-pill st-pill--warn">⏳ Sin jugadores: se apaga en ~{Math.max(0, idleLeft)} min</span>
          )}
          {!live.sleeping && offline && !st.wake_on_join && st.idle_shutdown_minutes > 0 && live.idleStopped && (
            <span className="st-pill">Se apagó por inactividad</span>
          )}
        </div>
      </section>

      {/* ── Backup antes de cambios ── */}
      <section className="mg-card">
        <h3>🧷 Backup antes de cambios</h3>
        <p>Antes de instalar, actualizar o quitar mods/plugins, cambiar de versión o reemplazar el mundo, guarda una copia para poder deshacer. Está <b>apagado por defecto</b> para no llenar el disco; se guardan solo los últimos 3.</p>
        {canManage && (
          <Switch checked={st.backup_before_changes} disabled={!!busy} onChange={(v) => save({ backup_before_changes: v })} title="Guardar un backup antes de cada cambio">
            Mods/plugins: solo esas carpetas (liviano). Versión: el servidor completo. Mundo: solo el mundo.
          </Switch>
        )}
        {data.preChange.length > 0 && (
          <ul className="st-pre">
            {data.preChange.map((b) => (
              <li key={b.id}>
                <span><b>{b.note ?? "Antes de un cambio"}</b><small>{when(b.created_at)} · {(Number(b.size_bytes) / 1048576).toFixed(1)} MB · {b.scope === "addons" ? "mods y plugins" : b.scope === "world" ? "mundo" : "completo"}</small></span>
                {canManage && (
                  <button className="btn btn-ghost btn-sm" disabled={!!busy || !offline || data.backupsBusy} title={offline ? "Volver a como estaba" : "Apaga el servidor para deshacer"}
                    onClick={() => window.confirm("¿Volver a como estaba antes de este cambio? Lo que cambió después se pierde.") &&
                      run(`undo-${b.id}`, () => api.post(`/api/minecraft/backups/${b.id}/restore`, { safetyBackup: false }).then((r) => ({ data: { message: (r.data as { message?: string }).message ?? "Deshaciendo… (mira la pestaña Backups)" } })))}>
                    Deshacer
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        {data.preChange.length > 0 && !offline && <p className="pl-note">Para deshacer, apaga el servidor.</p>}
      </section>

      {/* ── Buscador de lag ── */}
      {!data.proxy && <TpsLive instanceId={instanceId} status={status} />}
      {!data.proxy && <EntityMap instanceId={instanceId} access={access} status={status} />}
      {!data.proxy && <LoadTest instanceId={instanceId} access={access} status={status} />}
      {!data.proxy && <LagFinder instanceId={instanceId} access={access} status={status} spark={data.spark} />}
    </div>
  );
}
