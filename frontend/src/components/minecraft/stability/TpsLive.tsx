// =========================================================
// TPS en vivo: el panel mide cada minuto (con Spark) qué tan
// fluido va el servidor y guarda las últimas 24 h.
//   TPS  = ticks por segundo (20 es perfecto)
//   MSPT = milisegundos que tarda cada tick (menos de 50 = al día)
// =========================================================

import { useCallback, useEffect, useState } from "react";
import { api } from "../../../services/api";
import LiveChart, { type Row } from "./LiveChart";

interface Point { at: number; tps: number | null; mspt: number | null; msptMax: number | null; players: number }
interface Summary { samples: number; avgTps: number; minTps: number; lagMinutes: number; peakPlayers: number }
interface Data {
  spark: { supported: boolean; installed: boolean };
  latest: Point | null; history: Point[]; summary: Summary | null; hours: number;
}

const HOURS = [1, 6, 24];
const tone = (t: number | null | undefined) => (t == null ? "" : t >= 19.5 ? "ok" : t >= 18 ? "warn" : "bad");
const msTone = (m: number | null | undefined) => (m == null ? "" : m < 40 ? "ok" : m <= 50 ? "warn" : "bad");

function Chart({ points, hours, end }: { points: Point[]; hours: number; end: number }) {
  const msMax = Math.max(100, ...points.map((p) => p.mspt ?? 0));
  return (
    <LiveChart
      ariaLabel={`TPS de las últimas ${hours} horas`}
      rows={points as unknown as Row[]}
      t0={end - hours * 3600_000} t1={end}
      gapMs={3 * 60_000}
      series={[
        { key: "tps", label: "TPS", color: "var(--color-green)", max: 20, fmt: (v) => v.toFixed(1) },
        { key: "mspt", label: "ms por tick", color: "var(--color-teal)", max: msMax, fmt: (v) => v.toFixed(0), axis: "right" },
      ]}
      limit={{ key: "tps", value: 18, label: "18: empieza el lag" }}
      bad={(row) => row.tps != null && (row.tps as number) < 18}
      extra={(row) => [["Jugadores", String(row.players ?? 0)], ["Tick más lento", row.msptMax == null ? "—" : `${(row.msptMax as number).toFixed(0)} ms`]]}
    />
  );
}

export default function TpsLive({ instanceId, status }: { instanceId: number; status: string }) {
  const [hours, setHours] = useState(1);
  const [data, setData] = useState<(Data & { at: number }) | null>(null);

  const load = useCallback(() => {
    api.get<Data>(`/api/minecraft/${instanceId}/tps`, { params: { hours } }).then((r) => setData({ ...r.data, at: Date.now() })).catch(() => {});
  }, [instanceId, hours]);
  useEffect(() => {
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [load]);

  if (!data || !data.spark.supported) return null;
  const l = data.latest;
  const s = data.summary;

  return (
    <section className="mg-card">
      <h3>📈 TPS en vivo</h3>
      <p>
        El panel mide cada minuto qué tan fluido va el servidor. <b>20 TPS</b> es perfecto; bajo <b>18</b> se nota el lag
        y te llega un aviso si dura más de 3 minutos.
      </p>

      {!data.spark.installed ? (
        <p className="tps-empty">Necesita <b>Spark</b>: instálalo en el Buscador de lag, aquí abajo.</p>
      ) : status !== "online" && !data.history.length ? (
        <p className="tps-empty">Enciende el servidor y en un minuto aparece la primera medición.</p>
      ) : (
        <>
          <div className="lag-now">
            <div className={`lag-stat lag-stat--${tone(l?.tps)}`}><b>{l?.tps != null ? l.tps.toFixed(1) : "—"}</b><small>TPS ahora</small></div>
            <div className={`lag-stat lag-stat--${msTone(l?.mspt)}`}><b>{l?.mspt != null ? `${l.mspt.toFixed(1)} ms` : "—"}</b><small>duración del tick</small></div>
            <div className="lag-stat"><b>{l ? l.players : "—"}</b><small>jugadores</small></div>
            {s && <div className={`lag-stat lag-stat--${tone(s.minTps)}`}><b>{s.minTps.toFixed(1)}</b><small>TPS más bajo ({hours} h)</small></div>}
            {s && <div className={`lag-stat ${s.lagMinutes ? "lag-stat--warn" : "lag-stat--ok"}`}><b>{s.lagMinutes} min</b><small>con lag ({hours} h)</small></div>}
          </div>

          <div className="tps-head">
            <span className="tps-legend"><i className="tps-dot tps-dot--tps" />TPS <i className="tps-dot tps-dot--mspt" />ms por tick <i className="tps-dot tps-dot--limit" />límite 18</span>
            <div className="tps-range" role="tablist" aria-label="Rango">
              {HOURS.map((h) => (
                <button key={h} role="tab" aria-selected={hours === h} className={hours === h ? "active" : ""} onClick={() => setHours(h)}>{h} h</button>
              ))}
            </div>
          </div>
          {data.history.length > 1 ? (
            <>
              <Chart points={data.history} hours={data.hours} end={data.at} />
              
            </>
          ) : (
            <p className="tps-empty">Juntando mediciones… el gráfico aparece en un par de minutos.</p>
          )}
          {s && s.peakPlayers > 0 && (
            <p>Promedio <b>{s.avgTps} TPS</b> con un máximo de <b>{s.peakPlayers}</b> jugadores a la vez.</p>
          )}
        </>
      )}
    </section>
  );
}
