// =========================================================
// MONITOREO — Historial de métricas (hasta 30 días) y alertas
// a Discord por CPU, RAM, disco, temperatura y caídas.
// =========================================================

import { useCallback, useEffect, useState } from "react";
import {
  AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from "recharts";
import DashboardLayout from "../layouts/DashboardLayout";
import { api, getApiError } from "../services/api";
import { getStoredUser } from "../services/auth";
import { toast } from "../components/Toast";
import { fmtKbps } from "../utils/format";

interface Point {
  t: string;
  cpu: number | null;
  cpu_max: number | null;
  ram_pct: number | null;
  ram_used_gb: number | null;
  temp: number | null;
  rx_kbps: number | null;
  tx_kbps: number | null;
  disk_pct: number | null;
  load1: number | null;
  mc_online: number | null;
  mc_players: number | null;
}

interface Settings {
  enabled: boolean;
  mention: string;
  cpuPct: number;
  ramPct: number;
  diskPct: number;
  tempC: number;
  sustainMin: number;
  mcCrash: boolean;
  botCrash: boolean;
  retentionDays: number;
  webhookSet: boolean;
  webhookHint: string;
  changelogEnabled: boolean;
  activityEnabled: boolean;
  weeklySummary: boolean;
  changelogWebhookSet: boolean;
  changelogWebhookHint: string;
}

interface AlertRow {
  id: number;
  ts: string;
  kind: string;
  level: "alert" | "resolved" | "info";
  message: string;
  delivered: boolean;
}

const RANGES = [
  { id: "1h", label: "1 hora" },
  { id: "6h", label: "6 horas" },
  { id: "24h", label: "24 horas" },
  { id: "7d", label: "7 días" },
  { id: "30d", label: "30 días" },
];

const COLORS = { cpu: "#ff9f1c", ram: "#ffb347", temp: "#ef4444", rx: "#ffcf5c", tx: "#38bdf8", disk: "#ffd23f", mc: "#22c55e" };

function fmtTick(iso: string, range: string) {
  const d = new Date(iso);
  if (range === "7d" || range === "30d")
    return d.toLocaleDateString("es-CL", { day: "numeric", month: "short" }) +
      (range === "7d" ? ` ${d.getHours()}h` : "");
  return d.toLocaleTimeString("es-CL", { hour: "2-digit", minute: "2-digit" });
}

const fmtFull = (iso: string) =>
  new Date(iso).toLocaleString("es-CL", { dateStyle: "medium", timeStyle: "short" });

interface Series { key: keyof Point; color: string; name: string }

function HistoryChart({
  title, data, series, unit, max, range, summary, format,
}: {
  title: string;
  data: Point[];
  series: Series[];
  unit: string;
  max?: number;
  range: string;
  summary?: string;
  format?: (v: number) => string;
}) {
  const fmt = format ?? ((v: number) => `${v.toFixed(1)}${unit}`);
  const hasData = data.some((p) => series.some((s) => p[s.key] !== null));
  return (
    <div className="metric-chart card">
      <div className="metric-chart-header">
        <div>
          <span className="metric-chart-title">{title}</span>
          {summary && <span className="metric-chart-subtitle">{summary}</span>}
        </div>
        <div style={{ display: "flex", gap: 10 }}>
          {series.length > 1 &&
            series.map((s) => (
              <span key={String(s.key)} style={{ fontSize: 11, color: s.color }}>● {s.name}</span>
            ))}
        </div>
      </div>
      <div className="metric-chart-body">
        {!hasData ? (
          <div className="chart-waiting"><span>Sin datos todavía (se guarda 1 punto por minuto)</span></div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data} margin={{ top: 4, right: 4, left: -10, bottom: 0 }}>
              <defs>
                {series.map((s) => (
                  <linearGradient key={String(s.key)} id={`mon-${String(s.key)}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor={s.color} stopOpacity={0.3} />
                    <stop offset="95%" stopColor={s.color} stopOpacity={0.02} />
                  </linearGradient>
                ))}
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.04)" vertical={false} />
              <XAxis
                dataKey="t"
                tickFormatter={(v) => fmtTick(v, range)}
                tick={{ fill: "var(--color-text-faint)", fontSize: 10 }}
                tickLine={false}
                axisLine={false}
                minTickGap={40}
              />
              <YAxis
                domain={[0, max ?? "auto"]}
                tick={{ fill: "var(--color-text-faint)", fontSize: 10 }}
                tickLine={false}
                axisLine={false}
                tickFormatter={(v: number) => (format ? format(v) : `${v}${unit}`)}
                width={format ? 74 : 44}
              />
              <Tooltip
                contentStyle={{ background: "var(--color-surface)", border: "1px solid var(--color-border)", borderRadius: 8, fontSize: 12 }}
                labelFormatter={(v) => fmtFull(String(v))}
                formatter={(v, name) => [fmt(Number(v)), String(name)]}
              />
              {series.map((s) => (
                <Area
                  key={String(s.key)}
                  type="monotone"
                  dataKey={s.key}
                  name={s.name}
                  stroke={s.color}
                  strokeWidth={1.8}
                  fill={`url(#mon-${String(s.key)})`}
                  connectNulls
                  dot={false}
                  isAnimationActive={false}
                />
              ))}
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  );
}

function stats(data: Point[], key: keyof Point) {
  const vals = data.map((p) => p[key]).filter((v): v is number => typeof v === "number");
  if (!vals.length) return null;
  return { avg: vals.reduce((a, b) => a + b, 0) / vals.length, max: Math.max(...vals) };
}

function AlertSettings() {
  const [s, setS] = useState<Settings | null>(null);
  const [webhook, setWebhook] = useState("");
  const [changelogWebhook, setChangelogWebhook] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api.get("/api/monitor/settings").then((r) => setS(r.data)).catch(() => setS(null));
  }, []);

  if (!s) return null;
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setS({ ...s, [k]: v });

  const save = async () => {
    setSaving(true);
    try {
      const body: Record<string, unknown> = { ...s };
      delete body.webhookSet;
      delete body.webhookHint;
      delete body.changelogWebhookSet;
      delete body.changelogWebhookHint;
      if (webhook.trim()) body.discordWebhook = webhook.trim();
      if (changelogWebhook.trim()) body.changelogWebhook = changelogWebhook.trim();
      const r = await api.put("/api/monitor/settings", body);
      setS(r.data);
      setWebhook("");
      setChangelogWebhook("");
      toast.success("Alertas guardadas");
    } catch (err) {
      toast.error(getApiError(err, "No se pudo guardar"));
    } finally {
      setSaving(false);
    }
  };

  const removeWebhook = async () => {
    if (!window.confirm("¿Quitar el webhook de Discord? Las alertas solo quedarán registradas en el panel.")) return;
    try {
      const r = await api.put("/api/monitor/settings", { discordWebhook: "" });
      setS(r.data);
    } catch (err) {
      toast.error(getApiError(err));
    }
  };

  const removeChangelogWebhook = async () => {
    try {
      const r = await api.put("/api/monitor/settings", { changelogWebhook: "" });
      setS(r.data);
      toast.success("Los avisos de cambios usarán el webhook de las alertas");
    } catch (err) {
      toast.error(getApiError(err));
    }
  };

  const testChangelog = async () => {
    try {
      await api.post("/api/monitor/changelog/test");
      toast.success("Ejemplo de actualización enviado a Discord");
    } catch (err) {
      toast.error(getApiError(err, "No se pudo enviar"));
    }
  };

  const testWeekly = async () => {
    try {
      const r = await api.post("/api/monitor/weekly/test");
      toast.success(r.data.discord ? "Resumen de la semana enviado a Discord y a la campanita" : "Resumen dejado en la campanita (Discord no está configurado)");
    } catch (err) {
      toast.error(getApiError(err, "No se pudo armar el resumen"));
    }
  };

  const test = async () => {
    try {
      await api.post("/api/monitor/test");
      toast.success("Mensaje de prueba enviado a Discord");
    } catch (err) {
      toast.error(getApiError(err, "No se pudo enviar"));
    }
  };

  const num = (k: "cpuPct" | "ramPct" | "diskPct" | "tempC" | "sustainMin", label: string, suffix: string) => (
    <label className="mon-field">
      <span>{label}</span>
      <div className="mon-input-suffix">
        <input type="number" value={s[k]} onChange={(e) => set(k, parseInt(e.target.value) || 0)} />
        <span>{suffix}</span>
      </div>
    </label>
  );

  return (
    <div className="card mon-card">
      <div className="mon-card-header">
        <h3>Alertas</h3>
        <label className="mon-check">
          <input type="checkbox" checked={s.enabled} onChange={(e) => set("enabled", e.target.checked)} />
          Activadas
        </label>
      </div>

      <label className="mon-field mon-field--full">
        <span>
          Webhook de Discord{" "}
          {s.webhookSet && <em className="mon-ok">configurado ({s.webhookHint})</em>}
        </span>
        <input
          type="password"
          autoComplete="off"
          value={webhook}
          onChange={(e) => setWebhook(e.target.value)}
          placeholder={s.webhookSet ? "Pega otra URL para cambiarlo" : "https://discord.com/api/webhooks/..."}
        />
        <small>En Discord: Ajustes del canal → Integraciones → Webhooks → Nuevo webhook → Copiar URL.</small>
      </label>

      <div className="mon-grid">
        {num("cpuPct", "CPU sobre", "%")}
        {num("ramPct", "RAM sobre", "%")}
        {num("diskPct", "Disco sobre", "%")}
        {num("tempC", "Temperatura sobre", "°C")}
        {num("sustainMin", "Durante al menos", "min")}
        <label className="mon-field">
          <span>Mencionar</span>
          <input value={s.mention} onChange={(e) => set("mention", e.target.value)} placeholder="@here (opcional)" />
        </label>
      </div>

      <div className="mon-checks">
        <label className="mon-check">
          <input type="checkbox" checked={s.mcCrash} onChange={(e) => set("mcCrash", e.target.checked)} />
          Avisar si un servidor de Minecraft se cae
        </label>
        <label className="mon-check">
          <input type="checkbox" checked={s.botCrash} onChange={(e) => set("botCrash", e.target.checked)} />
          Avisar si un bot se cae y no logra reiniciarse
        </label>
      </div>

      <div className="mon-subsection">
        <h4>Avisos de cambios</h4>
        <p className="mon-hint">
          Manda a Discord un embed con las mejoras cada vez que se actualiza el panel, y avisa los cambios importantes
          hechos desde aquí (servidores creados o borrados, permisos, usuarios, encendido/apagado…).
        </p>
        <div className="mon-checks">
          <label className="mon-check">
            <input type="checkbox" checked={s.changelogEnabled} onChange={(e) => set("changelogEnabled", e.target.checked)} />
            Avisar las actualizaciones del panel (lista de cambios)
          </label>
          <label className="mon-check">
            <input type="checkbox" checked={s.activityEnabled} onChange={(e) => set("activityEnabled", e.target.checked)} />
            Avisar los cambios hechos desde el panel y quién los hizo
          </label>
          <label className="mon-check">
            <input type="checkbox" checked={s.weeklySummary ?? true} onChange={(e) => set("weeklySummary", e.target.checked)} />
            Mandar un resumen de la semana los lunes a las 9:00 (encendido, uso, caídas, backups)
          </label>
        </div>
        <label className="mon-field mon-field--full">
          <span>
            Webhook para los cambios <span className="mon-optional">(opcional)</span>{" "}
            {s.changelogWebhookSet && <em className="mon-ok">configurado ({s.changelogWebhookHint})</em>}
          </span>
          <input
            type="password"
            autoComplete="off"
            value={changelogWebhook}
            onChange={(e) => setChangelogWebhook(e.target.value)}
            placeholder={s.changelogWebhookSet ? "Pega otra URL para cambiarlo" : "Vacío = mismo canal que las alertas"}
          />
          <small>Útil para mandar los cambios a un canal #novedades distinto del de alertas.</small>
        </label>
        <div className="mon-actions mon-actions--left">
          {s.changelogWebhookSet && (
            <button className="mon-btn mon-btn--ghost" onClick={removeChangelogWebhook}>Usar el webhook de alertas</button>
          )}
          {(s.webhookSet || s.changelogWebhookSet) && (
            <button className="mon-btn mon-btn--ghost" onClick={testChangelog}>Enviar ejemplo</button>
          )}
          <button className="mon-btn mon-btn--ghost" onClick={testWeekly}>Mandar resumen de la semana ahora</button>
        </div>
      </div>

      <div className="mon-actions">
        {s.webhookSet && (
          <>
            <button className="mon-btn mon-btn--ghost" onClick={removeWebhook}>Quitar webhook</button>
            <button className="mon-btn mon-btn--ghost" onClick={test}>Enviar prueba</button>
          </>
        )}
        <button className="mon-btn mon-btn--primary" onClick={save} disabled={saving}>
          {saving ? "Guardando..." : "Guardar"}
        </button>
      </div>
    </div>
  );
}

export default function MonitoringPage() {
  const isAdmin = getStoredUser()?.role === "admin";
  const [range, setRange] = useState(() => {
    try { return localStorage.getItem("monitor-range") || "24h"; } catch { return "24h"; }
  });
  const [points, setPoints] = useState<Point[] | null>(null);
  const [alerts, setAlerts] = useState<AlertRow[]>([]);

  const load = useCallback(() => {
    api
      .get(`/api/monitor/history?range=${range}`)
      .then((r) => setPoints(r.data.points))
      .catch((err) => {
        setPoints([]);
        toast.error(getApiError(err, "No se pudo cargar el historial"));
      });
    if (isAdmin) api.get("/api/monitor/alerts?limit=30").then((r) => setAlerts(r.data.alerts)).catch(() => {});
  }, [range, isAdmin]);

  useEffect(() => {
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [load]);

  const pickRange = (r: string) => {
    setRange(r);
    try { localStorage.setItem("monitor-range", r); } catch { /* sin storage */ }
  };

  const data = points ?? [];
  const cpu = stats(data, "cpu");
  const cpuPeak = stats(data, "cpu_max");
  const ram = stats(data, "ram_pct");
  const temp = stats(data, "temp");
  const rx = stats(data, "rx_kbps");
  const tx = stats(data, "tx_kbps");
  const players = stats(data, "mc_players");
  const hasTemp = data.some((p) => p.temp !== null);

  return (
    <DashboardLayout>
      <div className="dashboard-content">
        <div className="page-header">
          <div>
            <h1 className="page-title">Monitoreo</h1>
            <p className="page-subtitle">Historial del servidor y alertas</p>
          </div>
          <div className="mon-ranges">
            {RANGES.map((r) => (
              <button
                key={r.id}
                className={`mon-range ${range === r.id ? "mon-range--active" : ""}`}
                onClick={() => pickRange(r.id)}
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>

        {points === null ? (
          <p style={{ opacity: 0.6 }}>Cargando historial...</p>
        ) : (
          <div className="charts-grid">
            <HistoryChart
              title="CPU"
              data={data}
              range={range}
              unit="%"
              max={100}
              series={[{ key: "cpu", color: COLORS.cpu, name: "Promedio" }, { key: "cpu_max", color: "#f97316", name: "Pico" }]}
              summary={cpu ? `Promedio ${cpu.avg.toFixed(0)}% · pico ${cpuPeak?.max.toFixed(0)}%` : undefined}
            />
            <HistoryChart
              title="RAM"
              data={data}
              range={range}
              unit="%"
              max={100}
              series={[{ key: "ram_pct", color: COLORS.ram, name: "RAM" }]}
              summary={ram ? `Promedio ${ram.avg.toFixed(0)}% · máximo ${ram.max.toFixed(0)}%` : undefined}
            />
            {hasTemp && (
              <HistoryChart
                title="Temperatura CPU"
                data={data}
                range={range}
                unit="°C"
                series={[{ key: "temp", color: COLORS.temp, name: "Temp" }]}
                summary={temp ? `Promedio ${temp.avg.toFixed(0)}°C · máxima ${temp.max.toFixed(0)}°C` : undefined}
              />
            )}
            <HistoryChart
              title="Red"
              data={data}
              range={range}
              unit=""
              format={fmtKbps}
              series={[{ key: "rx_kbps", color: COLORS.rx, name: "Entrada" }, { key: "tx_kbps", color: COLORS.tx, name: "Salida" }]}
              summary={rx && tx ? `↓ prom. ${fmtKbps(rx.avg)} · ↑ prom. ${fmtKbps(tx.avg)} · pico ${fmtKbps(Math.max(rx.max, tx.max))}` : undefined}
            />
            <HistoryChart
              title="Disco"
              data={data}
              range={range}
              unit="%"
              max={100}
              series={[{ key: "disk_pct", color: COLORS.disk, name: "Disco" }]}
            />
            <HistoryChart
              title="Jugadores de Minecraft"
              data={data}
              range={range}
              unit=""
              format={(v) => `${Math.round(v)}`}
              series={[{ key: "mc_players", color: COLORS.mc, name: "Jugadores" }, { key: "mc_online", color: "#64748b", name: "Servidores" }]}
              summary={players ? `Máximo ${players.max} jugadores a la vez` : undefined}
            />
          </div>
        )}

        <div className="mon-bottom">
          {isAdmin && <AlertSettings />}

          {isAdmin && <div className="card mon-card">
            <div className="mon-card-header">
              <h3>Últimas alertas</h3>
            </div>
            {alerts.length === 0 ? (
              <p style={{ opacity: 0.6, fontSize: 13 }}>Sin alertas. Todo tranquilo 🧀</p>
            ) : (
              <ul className="mon-alerts">
                {alerts.map((a) => (
                  <li key={a.id} className={`mon-alert mon-alert--${a.level}`}>
                    <div className="mon-alert-msg">{a.message.replace(/\*\*/g, "")}</div>
                    <div className="mon-alert-meta">
                      {fmtFull(a.ts)}
                      {a.level !== "info" && !a.delivered && " · no enviada a Discord"}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>}
        </div>
      </div>
    </DashboardLayout>
  );
}
