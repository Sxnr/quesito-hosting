// =========================================================
// GRÁFICA DE RENDIMIENTO — TPS, RAM y CPU del servidor, un punto
// por minuto. El panel guarda las últimas 24 h en memoria.
// =========================================================

import { useCallback, useEffect, useState } from "react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api } from "../../services/api";

interface Point { t: number; tps: number | null; ramMb: number; cpu: number | null }
interface Stats { tpsSupported: boolean; ramLimitMb: number; points: Point[] }

const RANGES = [
  { minutes: 60, label: "1 h" },
  { minutes: 360, label: "6 h" },
  { minutes: 1440, label: "24 h" },
];

const hhmm = (t: number) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

function Chart({ title, data, dataKey, color, unit, max, current, hint, tick, tip }: {
  title: string; data: Point[]; dataKey: "tps" | "ramMb" | "cpu"; color: string; unit: string;
  max: number | "auto"; current: string; hint?: string;
  tick?: (v: number) => string; tip?: (v: number) => string;
}) {
  const id = `stat-grad-${dataKey}`;
  return (
    <div className="stat-chart">
      <div className="stat-chart-head">
        <span className="stat-chart-title">{title}</span>
        <span className="stat-chart-current" style={{ color }}>{current}</span>
      </div>
      {hint && <span className="stat-chart-hint">{hint}</span>}
      <div className="stat-chart-body">
        {data.length < 2 ? (
          <div className="stat-chart-wait">Juntando datos (un punto por minuto)…</div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data} margin={{ top: 4, right: 4, left: -16, bottom: 0 }}>
              <defs>
                <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={color} stopOpacity={0.3} />
                  <stop offset="95%" stopColor={color} stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.04)" vertical={false} />
              <XAxis dataKey="t" tickFormatter={hhmm} tick={{ fill: "var(--color-text-faint)", fontSize: 10 }}
                tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={40} />
              <YAxis domain={[0, max]} tick={{ fill: "var(--color-text-faint)", fontSize: 10 }}
                tickLine={false} axisLine={false} tickFormatter={tick} />
              <Tooltip
                labelFormatter={(t) => hhmm(Number(t))}
                formatter={(v) => [tip ? tip(Number(v)) : `${Number(v).toFixed(1)} ${unit}`, title]}
                contentStyle={{ background: "var(--color-surface)", border: "1px solid var(--color-border)", borderRadius: 8, fontSize: 12 }}
              />
              <Area type="monotone" dataKey={dataKey} stroke={color} strokeWidth={2} fill={`url(#${id})`}
                dot={false} connectNulls={false} isAnimationActive={false} />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  );
}

export default function ServerStats({ instanceId, online }: { instanceId: number; online: boolean }) {
  const [minutes, setMinutes] = useState(60);
  const [stats, setStats] = useState<Stats | null>(null);

  const load = useCallback(async () => {
    try {
      const { data } = await api.get<Stats>(`/api/minecraft/${instanceId}/stats`, { params: { minutes } });
      setStats(data);
    } catch { /* la gráfica es opcional: si falla no molesta */ }
  }, [instanceId, minutes]);

  useEffect(() => {
    void load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [load]);

  if (!stats) return null;
  const pts = stats.points;
  const last = pts[pts.length - 1];
  const lastTps = [...pts].reverse().find((p) => p.tps !== null)?.tps ?? null;
  const tpsColor = lastTps === null ? "var(--color-text-muted)" : lastTps >= 18 ? "var(--color-green)" : lastTps >= 15 ? "var(--color-yellow)" : "var(--color-red)";

  return (
    <div className="mcd-section">
      <div className="mcd-section-header">
        <h2 className="mcd-section-title">Rendimiento</h2>
        <div className="stat-ranges">
          {RANGES.map((r) => (
            <button key={r.minutes} className={`stat-range ${minutes === r.minutes ? "stat-range--active" : ""}`}
              onClick={() => setMinutes(r.minutes)}>{r.label}</button>
          ))}
        </div>
      </div>
      {!online && pts.length === 0 ? (
        <p className="conn-hint">Enciende el servidor para ver cómo rinde. Se guarda un punto por minuto (las últimas 24 h).</p>
      ) : (
        <div className="stat-grid">
          {stats.tpsSupported && (
            <Chart title="TPS" data={pts} dataKey="tps" color={tpsColor} unit="TPS" max={20}
              current={lastTps === null ? "—" : lastTps.toFixed(1)}
              hint="20 es perfecto. Menos de 15 se nota lag." />
          )}
          <Chart title="RAM" data={pts} dataKey="ramMb" color="var(--color-primary)" unit="MB"
            max={Math.max(stats.ramLimitMb, ...pts.map((p) => p.ramMb))}
            tick={(v) => `${(v / 1024).toFixed(1)}G`} tip={(v) => `${(v / 1024).toFixed(2)} GB`}
            current={last ? `${(last.ramMb / 1024).toFixed(1)} / ${(stats.ramLimitMb / 1024).toFixed(1)} GB` : "—"} />
          <Chart title="CPU" data={pts} dataKey="cpu" color="var(--color-purple)" unit="%" max="auto"
            current={last?.cpu != null ? `${last.cpu.toFixed(0)} %` : "—"} hint="% del total de la máquina." />
        </div>
      )}
      {!stats.tpsSupported && pts.length > 0 && (
        <p className="conn-hint">Este tipo de servidor no tiene comando de TPS: solo se mide RAM y CPU.</p>
      )}
    </div>
  );
}
