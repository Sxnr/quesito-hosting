// =========================================================
// Gráfico interactivo (TPS en vivo y prueba de carga)
//  - Pasar el mouse o el dedo muestra los valores de ese momento
//  - Las zonas con lag se pintan en rojo
//  - Una línea marca hasta dónde estuvo estable
//  - Ejes con números: izquierda la 1.ª serie, derecha la 2.ª
// =========================================================

import { useEffect, useRef, useState } from "react";

export type Row = { at: number } & Record<string, number | null>;
export interface Series { key: string; label: string; color: string; max: number; fmt: (v: number) => string; axis?: "left" | "right" | "none" }
interface Props {
  rows: Row[];
  series: Series[];
  t0: number;
  t1: number;
  limit?: { key: string; value: number; label: string };
  bad?: (r: Row) => boolean;
  marker?: { at: number; label: string } | null;
  extra?: (r: Row) => Array<[string, string]>; // filas extra del recuadro (CPU, RAM…)
  gapMs?: number;  // más que esto entre puntos = se corta la línea
  height?: number;
  ariaLabel: string;
}

const PAD = { l: 34, r: 34, t: 10, b: 22 };
const hhmmss = (ms: number, withSec: boolean) =>
  new Date(ms).toLocaleTimeString([], withSec ? { hour: "2-digit", minute: "2-digit", second: "2-digit" } : { hour: "2-digit", minute: "2-digit" });

export default function LiveChart({ rows, series, t0, t1, limit, bad, marker, extra, gapMs = Infinity, height = 190, ariaLabel }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(600);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(260, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const H = height;
  const span = Math.max(1, t1 - t0);
  const x = (at: number) => PAD.l + ((at - t0) / span) * (w - PAD.l - PAD.r);
  const y = (v: number, max: number) => PAD.t + (1 - Math.min(Math.max(v, 0), max) / max) * (H - PAD.t - PAD.b);
  const shortSpan = span < 30 * 60_000;

  const path = (s: Series) => {
    let d = ""; let prev: number | null = null;
    for (const r of rows) {
      const v = r[s.key];
      if (v == null) { prev = null; continue; }
      const gap = prev !== null && r.at - prev > gapMs;
      d += `${!d || gap || prev === null ? "M" : "L"}${x(r.at).toFixed(1)},${y(v, s.max).toFixed(1)} `;
      prev = r.at;
    }
    return d;
  };

  // Zonas con lag: tramos seguidos donde bad() es verdadero
  const zones: Array<[number, number]> = [];
  if (bad) {
    let start: number | null = null;
    rows.forEach((r, i) => {
      const isBad = bad(r);
      if (isBad && start === null) start = i;
      if ((!isBad || i === rows.length - 1) && start !== null) {
        const end = isBad ? i : i - 1;
        const a = rows[Math.max(0, start - 1)].at; const b = rows[Math.min(rows.length - 1, end + 1)].at;
        zones.push([(rows[start].at + a) / 2, (rows[end].at + b) / 2]);
        start = null;
      }
    });
  }

  const left = series.find((s) => (s.axis ?? "left") === "left");
  const right = series.find((s) => s.axis === "right");
  const ticks = (max: number) => [0, 0.25, 0.5, 0.75, 1].map((f) => max * f);
  const timeTicks = Array.from({ length: 5 }, (_, i) => t0 + (span * i) / 4);

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!rows.length) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left;
    let best = 0; let bestD = Infinity;
    rows.forEach((r, i) => { const d = Math.abs(x(r.at) - px); if (d < bestD) { bestD = d; best = i; } });
    setHover(bestD < 40 ? best : null);
  };

  const h = hover !== null ? rows[hover] : null;
  const hx = h ? x(h.at) : 0;

  return (
    <div className="lc" ref={box}>
      <svg width={w} height={H} role="img" aria-label={ariaLabel} onPointerMove={onMove} onPointerLeave={() => setHover(null)} onPointerDown={onMove}>
        {/* cuadrícula y ejes */}
        {left && ticks(left.max).map((v) => (
          <g key={`l${v}`}>
            <line x1={PAD.l} x2={w - PAD.r} y1={y(v, left.max)} y2={y(v, left.max)} className="lc-grid" />
            {(left.axis ?? "left") !== "none" && <text x={PAD.l - 6} y={y(v, left.max) + 3} className="lc-axis" textAnchor="end">{left.fmt(v)}</text>}
          </g>
        ))}
        {right && ticks(right.max).map((v) => (
          <text key={`r${v}`} x={w - PAD.r + 6} y={y(v, right.max) + 3} className="lc-axis" style={{ fill: right.color }}>{right.fmt(v)}</text>
        ))}
        {timeTicks.map((t, i) => (
          <text key={t} x={x(t)} y={H - 6} className="lc-axis" textAnchor={i === 0 ? "start" : i === 4 ? "end" : "middle"}>{hhmmss(t, shortSpan)}</text>
        ))}

        {/* zonas con lag */}
        {zones.map(([a, b]) => (
          <rect key={a} x={x(a)} width={Math.max(2, x(b) - x(a))} y={PAD.t} height={H - PAD.t - PAD.b} className="lc-bad" />
        ))}

        {/* límite (18 TPS) */}
        {limit && (() => { const s = series.find((q) => q.key === limit.key); if (!s) return null; const ly = y(limit.value, s.max); return (
          <g><line x1={PAD.l} x2={w - PAD.r} y1={ly} y2={ly} className="lc-limit" /><text x={w - PAD.r - 4} y={ly - 4} className="lc-limit-label" textAnchor="end">{limit.label}</text></g>
        ); })()}

        {/* hasta dónde estuvo estable */}
        {marker && (
          <g>
            <line x1={x(marker.at)} x2={x(marker.at)} y1={PAD.t} y2={H - PAD.b} className="lc-marker" />
            <text x={Math.min(x(marker.at) + 5, w - PAD.r - 120)} y={PAD.t + 12} className="lc-marker-label">{marker.label}</text>
          </g>
        )}

        {series.map((s) => <path key={s.key} d={path(s)} className="lc-line" style={{ stroke: s.color }} />)}

        {/* cursor */}
        {h && (
          <g>
            <line x1={hx} x2={hx} y1={PAD.t} y2={H - PAD.b} className="lc-cursor" />
            {series.map((s) => h[s.key] != null && <circle key={s.key} cx={hx} cy={y(h[s.key] as number, s.max)} r={4} style={{ fill: s.color }} className="lc-dot" />)}
          </g>
        )}
      </svg>
      {h && (
        <div className="lc-tip" style={{ left: Math.min(Math.max(hx - 80, 0), w - 170) }}>
          <b>{hhmmss(h.at, true)}</b>
          {series.map((s) => (
            <span key={s.key}><i style={{ background: s.color }} />{s.label}: <b>{h[s.key] == null ? "—" : s.fmt(h[s.key] as number)}</b></span>
          ))}
          {extra?.(h).map(([k, v]) => <span key={k}>{k}: <b>{v}</b></span>)}
          {bad?.(h) && <em>Con lag</em>}
        </div>
      )}
    </div>
  );
}
