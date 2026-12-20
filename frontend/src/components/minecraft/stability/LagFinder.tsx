// =========================================================
// Buscador de lag (Spark): TPS ahora mismo y "¿qué consume más?"
// con una medición de 30 s, repartida en plugins/mods y partes del
// juego. Todo se mide en el servidor: no se sube nada a internet.
// =========================================================

import { useCallback, useEffect, useState } from "react";
import { api, getApiError } from "../../../services/api";
import { toast } from "../../Toast";
import { can, type Access } from "../../../utils/access";

interface Slice { name: string; kind: "source" | "game"; percent: number; ms: number }
interface Report {
  platform: string; seconds: number; ticks: number; tps: number | null; msptMean: number | null; msptMax: number | null;
  busyPercent: number; slices: Slice[]; verdict: string;
  world: { players: number | null; entities: number | null; tileEntities: number | null; chunks: number | null };
}
interface Job { running: boolean; startedAt: string; seconds: number; report: Report | null; error: string | null }
interface Now { tps: number | null; msptMedian: number | null; msptMax: number | null; cpuProcess: number | null; cpuSystem: number | null }

const tpsTone = (t: number | null) => (t === null ? "" : t >= 19 ? "ok" : t >= 15 ? "warn" : "bad");
const msptTone = (m: number | null) => (m === null ? "" : m <= 35 ? "ok" : m <= 50 ? "warn" : "bad");

export default function LagFinder({ instanceId, access, status, spark }: {
  instanceId: number; access?: Access; status: string;
  spark: { supported: boolean; builtIn: boolean; installed: boolean };
}) {
  const base = `/api/minecraft/${instanceId}/lag`;
  const canOperate = can(access, "operate");
  const canFiles = can(access, "files");
  const online = status === "online";
  const [job, setJob] = useState<Job | null>(null);
  const [now, setNow] = useState<Now | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [left, setLeft] = useState(0);

  const load = useCallback(() => {
    api.get<{ job: Job | null }>(base).then((r) => setJob(r.data.job)).catch(() => {});
  }, [base]);
  useEffect(() => { load(); }, [load]);

  // Mientras mide: cuenta regresiva y consulta cada 3 s
  const running = !!job?.running;
  const startedAt = job?.startedAt;
  const total = job?.seconds ?? 30;
  useEffect(() => {
    if (!running || !startedAt) return;
    const tick = () => setLeft(Math.max(0, total - Math.round((Date.now() - Date.parse(startedAt)) / 1000)));
    tick();
    const a = setInterval(tick, 1000);
    const b = setInterval(load, 3000);
    return () => { clearInterval(a); clearInterval(b); };
  }, [running, startedAt, total, load]);

  const measureNow = async () => {
    setBusy("now");
    try { setNow((await api.post<{ now: Now }>(`${base}/now`)).data.now); }
    catch (e) { toast.error(getApiError(e)); }
    finally { setBusy(null); }
  };
  const profile = async () => {
    setBusy("profile");
    try { setJob((await api.post<{ job: Job }>(`${base}/profile`)).data.job); }
    catch (e) { toast.error(getApiError(e)); }
    finally { setBusy(null); }
  };
  const install = async () => {
    setBusy("install");
    try {
      const r = await api.post<{ message: string }>(`${base}/install`);
      toast.success(r.data.message);
      window.setTimeout(() => window.location.reload(), 800);
    } catch (e) { toast.error(getApiError(e)); }
    finally { setBusy(null); }
  };

  const r = job?.report;
  const max = r?.slices[0]?.percent ?? 100;

  return (
    <section className="mg-card">
      <h3>🐢 Buscador de lag</h3>
      <p>Mide qué está haciendo el servidor con <b>Spark</b> y te dice qué plugin, mod o parte del juego consume más. Todo queda en tu servidor.</p>

      {!spark.supported ? (
        <p className="pl-note">No disponible para este tipo de servidor (vanilla o Bedrock).</p>
      ) : !spark.installed ? (
        <div className="mg-row">
          <p className="pl-note" style={{ flexBasis: "100%" }}>Este servidor no tiene Spark. Se instala gratis desde Modrinth (no lo necesitan los jugadores).</p>
          {canFiles && <button className="btn btn-primary btn-sm" disabled={!!busy} onClick={install}>{busy === "install" ? "Instalando…" : "Instalar Spark"}</button>}
        </div>
      ) : (
        <>
          {!online && <p className="mg-warn">Enciende el servidor para medir.</p>}
          {canOperate && (
            <div className="mg-row">
              <button className="btn btn-ghost btn-sm" disabled={!online || !!busy || running} onClick={measureNow}>
                {busy === "now" ? "Midiendo…" : "Ver TPS ahora"}
              </button>
              <button className="btn btn-primary btn-sm" disabled={!online || !!busy || running} onClick={profile}>
                {running ? `Midiendo… ${left} s` : `Buscar qué causa lag (${total} s)`}
              </button>
            </div>
          )}

          {now && (
            <div className="lag-now">
              <div className={`lag-stat lag-stat--${tpsTone(now.tps)}`}><b>{now.tps ?? "—"}</b><small>TPS (20 = perfecto)</small></div>
              <div className={`lag-stat lag-stat--${msptTone(now.msptMedian)}`}><b>{now.msptMedian ?? "—"} ms</b><small>por tick (máx. 50)</small></div>
              <div className="lag-stat"><b>{now.msptMax ?? "—"} ms</b><small>tick más lento</small></div>
              <div className="lag-stat"><b>{now.cpuProcess ?? "—"}%</b><small>CPU del servidor</small></div>
            </div>
          )}

          {running && (
            <div className="lag-progress" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={total - left}>
              <span style={{ width: `${Math.round(((total - left) / total) * 100)}%` }} />
            </div>
          )}
          {job?.error && !running && <p className="mg-bad">{job.error}</p>}

          {r && !running && (
            <div className="lag-report">
              <p className={`lag-verdict lag-verdict--${tpsTone(r.tps) || msptTone(r.msptMean)}`}>{r.verdict}</p>
              <div className="lag-now">
                <div className={`lag-stat lag-stat--${tpsTone(r.tps)}`}><b>{r.tps ?? "—"}</b><small>TPS promedio</small></div>
                <div className={`lag-stat lag-stat--${msptTone(r.msptMean)}`}><b>{r.msptMean ?? "—"} ms</b><small>por tick</small></div>
                <div className="lag-stat"><b>{r.world.entities ?? "—"}</b><small>entidades</small></div>
                <div className="lag-stat"><b>{r.world.chunks ?? "—"}</b><small>chunks cargados</small></div>
              </div>
              {r.slices.length > 0 ? (
                <>
                  <p className="pl-note">Del tiempo que el servidor estuvo trabajando ({r.seconds} s medidos{r.platform ? ` · ${r.platform}` : ""}):</p>
                  <ul className="lag-bars">
                    {r.slices.map((s) => (
                      <li key={s.name}>
                        <span className="lag-bar-label">
                          {s.kind === "source" ? <b>{s.name}</b> : s.name}
                          {s.kind === "source" && <em>plugin/mod</em>}
                        </span>
                        <span className="lag-bar"><span className={`lag-bar-fill ${s.kind === "source" ? "lag-bar-fill--src" : ""}`} style={{ width: `${Math.max(2, (s.percent / max) * 100)}%` }} /></span>
                        <span className="lag-bar-val">{s.percent}%</span>
                      </li>
                    ))}
                  </ul>
                </>
              ) : <p className="pl-note">El servidor casi no tuvo trabajo durante la medición.</p>}
            </div>
          )}
        </>
      )}
    </section>
  );
}
