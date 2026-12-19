// =========================================================
// PESTAÑA MUNDO — Todo lo del mundo sin escribir comandos:
// hora, clima, dificultad, reglas explicadas, borde, MOTD,
// ícono, bienvenida, pre-generado y el mapa en 3D.
// =========================================================

import { useCallback, useEffect, useState } from "react";
import { api, getApiError } from "../../../services/api";
import { toast } from "../../Toast";
import { can, type Access } from "../../../utils/access";
import {
  DIFFICULTY_INFO, RULE_GROUPS, TIME_PRESETS, WEATHER_INFO, clock, isNight,
  type Rule, type WorldResponse,
} from "./data";
import Branding from "./Branding";
import Pregen from "./Pregen";
import MapPanel from "./MapPanel";
import WorldStore from "./WorldStore";

type Section = "mundo" | "reglas" | "presentacion" | "pregen" | "mapa" | "tienda";

const SECTIONS: { id: Section; label: string; emoji: string }[] = [
  { id: "mundo", label: "Mundo", emoji: "🌍" },
  { id: "reglas", label: "Reglas del juego", emoji: "📜" },
  { id: "presentacion", label: "MOTD, ícono y bienvenida", emoji: "🎨" },
  { id: "pregen", label: "Pre-generar", emoji: "🧱" },
  { id: "mapa", label: "Mapa", emoji: "🗺️" },
  { id: "tienda", label: "Tienda de mundos", emoji: "🏪" },
];

const BORDER_MAX = 59_999_968;
const BORDER_PRESETS = [500, 1000, 2000, 5000, 10000];

export default function WorldTab({ instanceId, access, software, version }: { instanceId: number; access?: Access; software: string; version: string }) {
  const base = `/api/minecraft/${instanceId}/world`;
  const [data, setData] = useState<WorldResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [section, setSection] = useState<Section>("mundo");
  const [busy, setBusy] = useState<string | null>(null);
  const [ticks, setTicks] = useState<number | null>(null);
  const [border, setBorder] = useState({ size: "", centerX: "0", centerZ: "0", seconds: "0" });
  const [spawn, setSpawn] = useState({ x: "", y: "", z: "" });
  const [ruleDraft, setRuleDraft] = useState<Record<string, string>>({});

  const canOperate = can(access, "operate");

  const load = useCallback(async () => {
    try {
      const r = await api.get<WorldResponse>(base);
      setData(r.data);
      setTicks(r.data.world.daytime);
      setError(null);
    } catch (e) { setError(getApiError(e)); }
  }, [base]);

  useEffect(() => {
    load();
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, [load]);

  // El reloj avanza solo en pantalla (20 ticks por segundo) si el día corre
  const cycle = data?.world.rules.find((r) => r.key === "daylightCycle")?.value !== false;
  const live = data?.world.online ?? false;
  useEffect(() => {
    if (!live || !cycle) return;
    const t = setInterval(() => setTicks((v) => (v === null ? v : (v + 20) % 24000)), 1000);
    return () => clearInterval(t);
  }, [live, cycle]);

  // Rellena los formularios con lo que dice el servidor
  const b = data?.world.border;
  const sp = data?.world.spawn;
  useEffect(() => {
    if (b) setBorder((f) => ({ ...f, size: b.size >= BORDER_MAX ? "" : String(Math.round(b.size)), centerX: String(Math.floor(b.centerX)), centerZ: String(Math.floor(b.centerZ)) }));
  }, [b]);
  useEffect(() => { if (sp) setSpawn({ x: String(sp.x), y: String(sp.y), z: String(sp.z) }); }, [sp]);

  const change = async (key: string, body: Record<string, unknown>) => {
    setBusy(key);
    try {
      const r = await api.put<{ message?: string }>(base, body);
      toast.success(r.data.message ?? "Listo");
      await load();
    } catch (e) { toast.error(getApiError(e)); }
    finally { setBusy(null); }
  };

  if (error && !data) return <div className="mcd-section"><p className="pl-note">{error}</p></div>;
  if (!data) return <div className="mcd-section"><div className="skeleton" style={{ height: 220, borderRadius: 12 }} /></div>;

  const w = data.world;
  const off = !w.online;
  const lockLive = off || !canOperate;
  const offHint = data.running ? "El servidor está encendiendo…" : "Enciende el servidor para cambiar esto en vivo.";

  return (
    <div className="wd">
      <nav className="pl-chips wd-nav" aria-label="Secciones del mundo">
        {SECTIONS.map((s) => (
          <button key={s.id} className={`pl-chip ${section === s.id ? "pl-chip--on" : ""}`} aria-pressed={section === s.id} onClick={() => setSection(s.id)}>
            <span aria-hidden>{s.emoji}</span> {s.label}
          </button>
        ))}
      </nav>

      {section === "mundo" && (
        <>
          {/* ── Resumen ── */}
          <div className={`wd-hero ${ticks !== null && isNight(ticks) ? "wd-hero--night" : ""} ${w.weather === "rain" || w.weather === "thunder" ? "wd-hero--rain" : ""}`}>
            <div className="wd-hero-sky" aria-hidden>
              <span className="wd-hero-orb">{ticks !== null && isNight(ticks) ? "🌙" : "☀️"}</span>
              {w.weather === "thunder" && <span className="wd-hero-bolt">⚡</span>}
            </div>
            <div className="wd-hero-main">
              <div className="wd-hero-clock">{ticks === null ? "--:--" : clock(ticks)}</div>
              <div className="wd-hero-sub">
                {w.day !== null && <>Día {w.day} · </>}
                {WEATHER_INFO.find((x) => x.id === w.weather)?.label ?? "Clima desconocido"}
                {off && " · datos guardados (servidor apagado)"}
              </div>
            </div>
            <dl className="wd-facts">
              <div><dt>Mundo</dt><dd>{w.levelName}</dd></div>
              <div><dt>Tamaño</dt><dd>{w.sizeMb === null ? "—" : `${w.sizeMb.toLocaleString("es")} MB`}</dd></div>
              <div><dt>Aparición</dt><dd>{w.spawn ? `${w.spawn.x}, ${w.spawn.y}, ${w.spawn.z}` : "—"}</dd></div>
              {w.seed && (
                <div><dt>Semilla</dt><dd>
                  <button className="wd-seed" title="Copiar semilla" onClick={() => navigator.clipboard?.writeText(w.seed ?? "").then(() => toast.success("Semilla copiada"))}>{w.seed}</button>
                </dd></div>
              )}
              {w.hardcore && <div><dt>Modo</dt><dd className="wd-hardcore">❤️‍🔥 Extremo</dd></div>}
            </dl>
          </div>

          {off && <p className="pl-hint">💤 {offHint} Mientras tanto ves lo último que guardó el mundo.</p>}

          {/* ── Hora ── */}
          <section className="pl-sec">
            <h3 className="pl-sec-title">🕒 Hora del día <span className="pl-sec-hint">un día de Minecraft dura 20 minutos</span></h3>
            <div className="wd-presets">
              {TIME_PRESETS.map((p) => (
                <button key={p.id} className="wd-preset" disabled={lockLive || !!busy} onClick={() => change(`time-${p.id}`, { time: p.id })}>
                  <span aria-hidden>{p.emoji}</span>{p.label}<small>{clock(p.ticks)}</small>
                </button>
              ))}
            </div>
            <label className="wd-inline">
              <span>¿Que el tiempo no avance?</span>
              <RuleSwitch rule={w.rules.find((r) => r.key === "daylightCycle")} invert disabled={lockLive || !!busy}
                onChange={(v) => change("cycle", { rule: { key: "daylightCycle", value: v } })} labelOn="Hora fija" labelOff="El día avanza" />
            </label>
          </section>

          {/* ── Clima ── */}
          <section className="pl-sec">
            <h3 className="pl-sec-title">🌦️ Clima</h3>
            <div className="wd-presets">
              {WEATHER_INFO.map((x) => (
                <button key={x.id} className={`wd-preset ${w.weather === x.id ? "wd-preset--on" : ""}`} disabled={lockLive || !!busy}
                  onClick={() => change(`weather-${x.id}`, { weather: x.id })}>
                  <span aria-hidden>{x.emoji}</span>{x.label}
                </button>
              ))}
            </div>
            <label className="wd-inline">
              <span>¿Dejar el clima fijo?</span>
              <RuleSwitch rule={w.rules.find((r) => r.key === "weatherCycle")} invert disabled={lockLive || !!busy}
                onChange={(v) => change("wcycle", { rule: { key: "weatherCycle", value: v } })} labelOn="Clima fijo" labelOff="Cambia solo" />
            </label>
          </section>

          {/* ── Dificultad ── */}
          <section className="pl-sec">
            <h3 className="pl-sec-title">🎚️ Dificultad <span className="pl-sec-hint">{off ? "se guarda para el próximo encendido" : "cambia al instante"}</span></h3>
            {w.hardcore && <p className="pl-note">En modo extremo la dificultad siempre es Difícil.</p>}
            <div className="wd-diffs">
              {DIFFICULTY_INFO.map((d) => (
                <button key={d.id} className={`wd-diff ${w.difficulty === d.id ? "wd-diff--on" : ""}`} aria-pressed={w.difficulty === d.id}
                  disabled={!canOperate || w.hardcore || !!busy} onClick={() => w.difficulty !== d.id && change(`diff-${d.id}`, { difficulty: d.id })}>
                  <span className="wd-diff-emoji" aria-hidden>{d.emoji}</span>
                  <b>{d.label}</b>
                  <small>{d.help}</small>
                </button>
              ))}
            </div>
          </section>

          {/* ── Borde ── */}
          <section className="pl-sec">
            <h3 className="pl-sec-title">🧭 Borde del mundo <span className="pl-sec-hint">una pared que no deja ir más lejos</span></h3>
            <p className="pl-note">
              {w.border && w.border.size < BORDER_MAX
                ? <>Ahora: <b>{Math.round(w.border.size).toLocaleString("es")}</b> bloques de lado ({Math.round(w.border.size / 2).toLocaleString("es")} desde el centro {Math.floor(w.border.centerX)}, {Math.floor(w.border.centerZ)}).</>
                : "Ahora: sin límite (el máximo de Minecraft)."}
              {" "}Un borde chico ahorra disco y hace que todos jueguen cerca.
            </p>
            <div className="wd-presets">
              {BORDER_PRESETS.map((n) => (
                <button key={n} className={`wd-preset wd-preset--sm ${border.size === String(n) ? "wd-preset--on" : ""}`} disabled={lockLive} onClick={() => setBorder((f) => ({ ...f, size: String(n) }))}>
                  {n.toLocaleString("es")}
                </button>
              ))}
            </div>
            <form className="wd-form" onSubmit={(e) => {
              e.preventDefault();
              change("border", { border: { size: Number(border.size || BORDER_MAX), centerX: Number(border.centerX || 0), centerZ: Number(border.centerZ || 0), seconds: Number(border.seconds || 0) } });
            }}>
              <label>Lado (bloques)<input className="input" type="number" min={1} max={BORDER_MAX} placeholder="sin límite" value={border.size} disabled={lockLive} onChange={(e) => setBorder({ ...border, size: e.target.value })} /></label>
              <label>Centro X<input className="input" type="number" value={border.centerX} disabled={lockLive} onChange={(e) => setBorder({ ...border, centerX: e.target.value })} /></label>
              <label>Centro Z<input className="input" type="number" value={border.centerZ} disabled={lockLive} onChange={(e) => setBorder({ ...border, centerZ: e.target.value })} /></label>
              <label title="Si es más de 0, el borde se mueve despacio (los jugadores alcanzan a escapar)">Mover en (segundos)<input className="input" type="number" min={0} max={86400} value={border.seconds} disabled={lockLive} onChange={(e) => setBorder({ ...border, seconds: e.target.value })} /></label>
              <button className="btn btn-primary btn-sm" disabled={lockLive || !!busy}>Aplicar borde</button>
            </form>
          </section>

          {/* ── Aparición ── */}
          <section className="pl-sec">
            <h3 className="pl-sec-title">📍 Punto de aparición <span className="pl-sec-hint">donde salen los jugadores nuevos y los que mueren sin cama</span></h3>
            <form className="wd-form" onSubmit={(e) => { e.preventDefault(); change("spawn", { spawnHere: { x: Number(spawn.x), y: Number(spawn.y), z: Number(spawn.z) } }); }}>
              <label>X<input className="input" type="number" value={spawn.x} disabled={lockLive} onChange={(e) => setSpawn({ ...spawn, x: e.target.value })} /></label>
              <label>Y (altura)<input className="input" type="number" min={-64} max={320} value={spawn.y} disabled={lockLive} onChange={(e) => setSpawn({ ...spawn, y: e.target.value })} /></label>
              <label>Z<input className="input" type="number" value={spawn.z} disabled={lockLive} onChange={(e) => setSpawn({ ...spawn, z: e.target.value })} /></label>
              <button className="btn btn-ghost btn-sm" disabled={lockLive || !!busy || !spawn.x || !spawn.y || !spawn.z}>Mover aparición</button>
            </form>
            <p className="pl-note">Tip: en el juego pulsa F3 para ver tus coordenadas (XYZ).</p>
          </section>
        </>
      )}

      {section === "reglas" && (
        <>
          <p className="pl-hint">📜 Las reglas cambian cómo funciona el juego. Cada una dice lo que hace; los cambios son al instante y quedan guardados en el mundo.{off && <><br />💤 {offHint}</>}</p>
          {RULE_GROUPS.map((g) => {
            const rules = w.rules.filter((r) => r.group === g.id && r.supported && !["daylightCycle", "weatherCycle"].includes(r.key));
            if (!rules.length) return null;
            return (
              <section key={g.id} className="pl-sec">
                <h3 className="pl-sec-title"><span aria-hidden>{g.emoji}</span> {g.label}</h3>
                <div className="wd-rules">
                  {rules.map((r) => (
                    <div key={r.key} className="wd-rule">
                      <div className="wd-rule-text">
                        <b>{r.label}</b>
                        <small>{r.help}</small>
                      </div>
                      {r.type === "bool" ? (
                        <RuleSwitch rule={r} disabled={lockLive || !!busy} onChange={(v) => change(`rule-${r.key}`, { rule: { key: r.key, value: v } })} />
                      ) : (
                        <form className="wd-rule-num" onSubmit={(e) => {
                          e.preventDefault();
                          const v = ruleDraft[r.key];
                          if (v === undefined || v === "") return;
                          change(`rule-${r.key}`, { rule: { key: r.key, value: Number(v) } }).then(() => setRuleDraft((d) => { const n = { ...d }; delete n[r.key]; return n; }));
                        }}>
                          <input className="input" type="number" min={r.min} max={r.max} disabled={lockLive}
                            value={ruleDraft[r.key] ?? (r.value === null ? "" : String(r.value))}
                            onChange={(e) => setRuleDraft((d) => ({ ...d, [r.key]: e.target.value }))} aria-label={r.label} />
                          {ruleDraft[r.key] !== undefined && <button className="btn btn-primary btn-sm" disabled={lockLive || !!busy}>Guardar</button>}
                        </form>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            );
          })}
        </>
      )}

      {section === "presentacion" && (
        <Branding base={base} data={data} access={access} reload={load} />
      )}

      {section === "pregen" && (
        <Pregen base={base} info={data.pregen} online={w.online} running={data.running} access={access} reload={load} />
      )}

      {section === "mapa" && (
        <MapPanel instanceId={instanceId} software={software} access={access} />
      )}

      {section === "tienda" && (
        <WorldStore instanceId={instanceId} version={version} running={data.running} access={access} reload={load} />
      )}
    </div>
  );
}

function RuleSwitch({ rule, disabled, onChange, invert, labelOn, labelOff }: {
  rule?: Rule; disabled: boolean; onChange: (v: boolean) => void; invert?: boolean; labelOn?: string; labelOff?: string;
}) {
  if (!rule || !rule.supported) return null;
  const value = rule.value === true;
  const shown = invert ? !value : value;
  return (
    <label className={`pl-switch ${disabled ? "pl-switch--off" : ""}`}>
      <input type="checkbox" checked={shown} disabled={disabled || rule.value === null} aria-label={rule.label}
        onChange={(e) => onChange(invert ? !e.target.checked : e.target.checked)} />
      <span className="pl-switch-track" aria-hidden><span /></span>
      <span className="wd-switch-label">{rule.value === null ? "—" : shown ? (labelOn ?? "Sí") : (labelOff ?? "No")}</span>
    </label>
  );
}
