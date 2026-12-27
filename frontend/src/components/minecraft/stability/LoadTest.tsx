// =========================================================
// Prueba de carga: N jugadores falsos entran de a poco y se
// anota cómo responde el servidor. Sirve para saber, antes de
// un evento, hasta cuántas personas aguanta fluido.
// =========================================================

import { useCallback, useEffect, useState } from "react";
import { api } from "../../../services/api";
import { can, isAdmin, type Access } from "../../../utils/access";

interface Point { at: number; bots: number; tps: number | null; mspt: number | null; cpu: number | null; ramMb: number | null; botsCpu: number | null; load: number }
interface Report {
  status: "running" | "done" | "stopped" | "aborted" | "error";
  startedAt: number; endsAt: number; finishedAt: number | null;
  params: { bots: number; minutes: number; spread: boolean };
  joined: number; peakBots: number; failed: number; reasons: string[]; warnings: string[];
  timeline: Point[]; error?: string;
  verdict: { text: string; level: "ok" | "warn" | "bad"; stableBots: number; minTps: number | null } | null;
}
interface Data {
  tool: { installed: boolean; installing: boolean; error: string | null; log: string[] };
  report: Report | null; busy: boolean; limits: { bots: number; minutes: number };
}

const STATUS: Record<Report["status"], string> = {
  running: "En curso", done: "Terminada", stopped: "Detenida a mano", aborted: "Cortada (el servidor se apagó)", error: "Falló",
};
const errMsg = (e: unknown) => (e as { response?: { data?: { message?: string } } })?.response?.data?.message ?? "No se pudo";

function Chart({ r }: { r: Report }) {
  const W = 600; const H = 150; const P = 4;
  const pts = r.timeline;
  if (pts.length < 2) return <p className="mg-muted">Juntando mediciones (una cada 10 s)…</p>;
  const t0 = r.startedAt; const t1 = Math.max(r.finishedAt ?? r.endsAt, pts[pts.length - 1].at);
  const x = (at: number) => P + ((at - t0) / (t1 - t0)) * (W - 2 * P);
  const maxBots = Math.max(r.params.bots, 1);
  const yT = (t: number) => P + (1 - t / 20) * (H - 2 * P);
  const yB = (b: number) => P + (1 - b / maxBots) * (H - 2 * P);
  const line = (val: (p: Point) => number | null, y: (v: number) => number) =>
    pts.filter((p) => val(p) !== null).map((p, i) => `${i ? "L" : "M"}${x(p.at).toFixed(1)},${y(val(p) as number).toFixed(1)}`).join(" ");
  return (
    <svg className="tps-chart" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="TPS y bots durante la prueba">
      <line x1={P} x2={W - P} y1={yT(18)} y2={yT(18)} className="tps-chart__limit" />
      <path d={line((p) => p.bots, yB)} className="lt-chart__bots" />
      <path d={line((p) => p.tps, yT)} className="tps-chart__tps" />
    </svg>
  );
}

export default function LoadTest({ instanceId, access, status }: { instanceId: number; access?: Access; status: string }) {
  const [d, setD] = useState<Data | null>(null);
  const [bots, setBots] = useState(30);
  const [minutes, setMinutes] = useState(5);
  const [spread, setSpread] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const isOwner = can(access, "owner");
  const admin = isAdmin();

  const load = useCallback(() => {
    api.get<Data>(`/api/minecraft/${instanceId}/load-test`).then((r) => setD(r.data)).catch(() => {});
  }, [instanceId]);

  const live = d?.report?.status === "running" || d?.tool.installing;
  useEffect(() => {
    load();
    const t = setInterval(load, live ? 3000 : 30000);
    return () => clearInterval(t);
  }, [load, live]);

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true); setMsg(null);
    try { await fn(); load(); } catch (e) { setMsg(errMsg(e)); } finally { setBusy(false); }
  };

  if (!d) return null;
  const r = d.report;
  const last = r?.timeline[r.timeline.length - 1];
  const peakCpu = r ? Math.max(0, ...r.timeline.map((p) => p.cpu ?? 0)) : 0;
  const peakRam = r ? Math.max(0, ...r.timeline.map((p) => p.ramMb ?? 0)) : 0;
  const botsCpu = r ? Math.max(0, ...r.timeline.map((p) => p.botsCpu ?? 0)) : 0;

  return (
    <section className="mg-card">
      <h3>🤖 Prueba de carga con bots</h3>
      <p>
        Entran jugadores falsos <b>de a poco</b> (se mueven, saltan y se reparten por el mapa) y cada 10 s se anota el TPS,
        la CPU y la RAM. Así sabes <b>hasta cuántas personas aguanta fluido</b> antes de un evento.
      </p>
      <p className="mg-muted">
        Los bots se conectan desde el mismo equipo: miden CPU y RAM, no tu internet. No usan plugins ni pelean como gente
        real, así que toma el resultado como lo mejor posible: con jugadores de verdad, cuenta con algo menos.
        El servidor necesita <code>online-mode=false</code>; lo más seguro es probar en una <b>copia</b> (Administrar → Clonar).
      </p>

      {!d.tool.installed ? (
        <div className="lt-tool">
          <p>Para esto se necesita una herramienta de bots (mineflayer, ~550 MB en disco). Se instala una sola vez y se puede quitar.</p>
          {admin ? (
            <button className="btn btn-primary btn-sm" disabled={busy || d.tool.installing} onClick={() => act(() => api.post("/api/minecraft/load-test/tool"))}>
              {d.tool.installing ? "Instalando…" : "Instalar herramienta"}
            </button>
          ) : <p className="mg-muted">Pídele al administrador que la instale.</p>}
          {d.tool.error && <p className="mg-warn">{d.tool.error}</p>}
          {d.tool.installing && d.tool.log.length > 0 && <pre className="lt-log">{d.tool.log.join("\n")}</pre>}
        </div>
      ) : r?.status !== "running" && (
        isOwner ? (
          <div className="lt-form">
            <label className="mg-field">Bots: <b>{bots}</b>
              <input type="range" min={5} max={d.limits.bots} step={5} value={bots} onChange={(e) => setBots(Number(e.target.value))} />
            </label>
            <label className="mg-field">Duración
              <select className="input" value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
                {[2, 5, 10, 15].filter((m) => m <= d.limits.minutes).map((m) => <option key={m} value={m}>{m} minutos</option>)}
              </select>
            </label>
            <label className="lt-check">
              <input type="checkbox" checked={spread} onChange={(e) => setSpread(e.target.checked)} />
              Repartirlos por el mapa (carga más chunks: lo más realista para un evento)
            </label>
            <div className="mg-row">
              <button className="btn btn-primary btn-sm" disabled={busy || status !== "online" || d.busy}
                onClick={() => act(() => api.post(`/api/minecraft/${instanceId}/load-test`, { bots, minutes, spread }))}>
                ▶ Empezar prueba
              </button>
              {admin && <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => { if (confirm("¿Quitar la herramienta de bots? Libera ~550 MB.")) void act(() => api.delete("/api/minecraft/load-test/tool")); }}>Quitar herramienta</button>}
            </div>
            {status !== "online" && <p className="mg-muted">Enciende el servidor para probar.</p>}
            {d.busy && <p className="mg-warn">Hay una prueba corriendo en otro servidor: solo una a la vez.</p>}
          </div>
        ) : <p className="mg-muted">Solo el dueño del servidor puede lanzar la prueba.</p>
      )}
      {msg && <p className="mg-warn">{msg}</p>}

      {r && (
        <div className="lt-report">
          <div className="mg-row lt-head">
            <b>{STATUS[r.status]}</b>
            <span className="mg-muted">{r.params.bots} bots · {r.params.minutes} min · {new Date(r.startedAt).toLocaleString()}</span>
            {r.status === "running" && isOwner && (
              <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => act(() => api.delete(`/api/minecraft/${instanceId}/load-test`))}>⏹ Detener</button>
            )}
          </div>
          {r.verdict && <p className={`lt-verdict lag-stat--${r.verdict.level}`}>{r.verdict.text}</p>}
          {r.error && <p className="mg-warn">{r.error}</p>}
          {r.warnings.map((w) => <p key={w} className="mg-muted">⚠ {w}</p>)}
          <div className="lag-now">
            <div className="lag-stat"><small>Bots dentro</small><b>{last?.bots ?? 0}</b><small>máx {r.peakBots}</small></div>
            <div className={`lag-stat lag-stat--${last?.tps == null ? "" : last.tps >= 19.5 ? "ok" : last.tps >= 18 ? "warn" : "bad"}`}><small>TPS ahora</small><b>{last?.tps?.toFixed(1) ?? "—"}</b><small>mín {r.verdict?.minTps?.toFixed(1) ?? (r.timeline.length ? Math.min(...r.timeline.filter((p) => p.tps != null).map((p) => p.tps as number)).toFixed(1) : "—")}</small></div>
            <div className="lag-stat"><small>CPU del servidor</small><b>{peakCpu.toFixed(0)}%</b><small>pico (de todo el equipo)</small></div>
            <div className="lag-stat"><small>RAM</small><b>{peakRam ? `${(peakRam / 1024).toFixed(1)} GB` : "—"}</b><small>pico</small></div>
          </div>
          <Chart r={r} />
          <p className="tps-legend"><i className="tps-dot tps-dot--tps" />TPS <i className="tps-dot lt-dot--bots" />bots dentro <i className="tps-dot tps-dot--limit" />18 (empieza el lag)</p>
          <p className="mg-muted">
            Los bots usaron hasta {botsCpu.toFixed(0)}% de CPU (corren con prioridad baja; no se cuentan en la CPU del servidor).
            {r.failed > 0 && ` ${r.failed} no pudieron entrar.`}
          </p>
          {r.reasons.length > 0 && (
            <details><summary>Por qué se desconectaron algunos</summary><ul className="ev-list">{r.reasons.map((x) => <li key={x}><small>{x}</small></li>)}</ul></details>
          )}
        </div>
      )}
    </section>
  );
}
