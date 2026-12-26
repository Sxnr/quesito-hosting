// =========================================================
// ¿Dónde hay demasiadas entidades? Cuenta mobs, objetos y demás
// por tipo y por chunk ("paper entity list") y muestra las zonas
// más cargadas, con el comando para ir a verlas.
// =========================================================

import { useEffect, useState } from "react";
import { api, getApiError } from "../../../services/api";
import { toast } from "../../Toast";
import { can, type Access } from "../../../utils/access";

interface TypeCount { type: string; ticking: number; idle: number; total: number }
interface Chunk { world: string; cx: number; cz: number; x: number; z: number; total: number; ticking: boolean; types: Record<string, number> }
interface Report {
  at: number; total: number; ticking: number; worlds: { name: string; total: number; ticking: number }[];
  types: TypeCount[]; chunks: Chunk[]; verdict: string;
}

const short = (t: string) => t.replace(/^minecraft:/, "").replace(/_/g, " ");
const heat = (n: number) => (n >= 150 ? "bad" : n >= 60 ? "warn" : "ok");
const DIM: Record<string, string> = { _nether: "minecraft:the_nether", _the_end: "minecraft:the_end" };
const dimOf = (world: string) => Object.entries(DIM).find(([suf]) => world.endsWith(suf))?.[1] ?? "minecraft:overworld";

export default function EntityMap({ instanceId, access, status }: { instanceId: number; access?: Access; status: string }) {
  const base = `/api/minecraft/${instanceId}/entities`;
  const [supported, setSupported] = useState<boolean | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get<{ supported: boolean; report: Report | null }>(base)
      .then((r) => { setSupported(r.data.supported); setReport(r.data.report); })
      .catch(() => setSupported(false));
  }, [base]);

  const scan = async () => {
    setBusy(true);
    try { setReport((await api.post<{ report: Report }>(base)).data.report); }
    catch (e) { toast.error(getApiError(e)); }
    finally { setBusy(false); }
  };

  const copyTp = (c: Chunk) => {
    const cmd = `/execute in ${dimOf(c.world)} run tp @s ${c.x} ~ ${c.z}`;
    navigator.clipboard?.writeText(cmd).then(() => toast.success("Comando copiado: pégalo en el chat del juego"), () => toast.info(cmd));
  };

  if (!supported) return null;
  const maxType = report?.types[0]?.total || 1;
  const maxChunk = report?.chunks[0]?.total || 1;

  return (
    <section className="mg-card">
      <h3>🐄 ¿Dónde hay demasiadas entidades?</h3>
      <p>
        Cuenta mobs, objetos tirados, flechas y demás en todos los mundos, y te muestra las <b>zonas más cargadas</b>.
        Una granja gigante o mobs atascados en un chunk pueden bajar el TPS de todo el servidor.
      </p>
      {can(access, "operate") && (
        <div className="mg-row">
          <button className="btn btn-primary btn-sm" disabled={busy || status !== "online"} onClick={scan}>
            {busy ? <span className="spinner" /> : report ? "Contar de nuevo" : "Contar entidades"}
          </button>
          {status !== "online" && <small className="em-note">El servidor tiene que estar encendido.</small>}
        </div>
      )}

      {report && (
        <>
          <p className={`em-verdict em-verdict--${heat(report.chunks[0]?.total ?? 0)}`}>{report.verdict}</p>
          <div className="lag-now">
            <div className="lag-stat"><b>{report.total}</b><small>entidades en total</small></div>
            <div className="lag-stat"><b>{report.ticking}</b><small>activas (cerca de jugadores)</small></div>
            {report.worlds.map((w) => <div key={w.name} className="lag-stat"><b>{w.total}</b><small>{w.name}</small></div>)}
          </div>

          <div className="em-cols">
            <div>
              <h4 className="em-sub">Zonas más cargadas</h4>
              <ul className="em-list">
                {report.chunks.slice(0, 10).map((c) => (
                  <li key={`${c.world}:${c.cx}:${c.cz}`}>
                    <div className="em-line">
                      <span><b className={`em-n em-n--${heat(c.total)}`}>{c.total}</b> en {c.world} · {c.x}, {c.z}{!c.ticking && <small> (sin jugadores cerca)</small>}</span>
                      <button className="btn btn-ghost btn-sm" onClick={() => copyTp(c)} title="Copiar comando para ir">📋 Ir</button>
                    </div>
                    <div className="em-bar"><i className={`em-bar--${heat(c.total)}`} style={{ width: `${(c.total / maxChunk) * 100}%` }} /></div>
                    <small className="em-types">{Object.entries(c.types).sort((a, b) => b[1] - a[1]).map(([t, n]) => `${n} ${short(t)}`).join(" · ")}</small>
                  </li>
                ))}
                {!report.chunks.length && <li><small>Sin datos por chunk.</small></li>}
              </ul>
            </div>
            <div>
              <h4 className="em-sub">Por tipo</h4>
              <ul className="em-list">
                {report.types.slice(0, 12).map((t) => (
                  <li key={t.type}>
                    <div className="em-line"><span>{short(t.type)}</span><b>{t.total}</b></div>
                    <div className="em-bar"><i className="em-bar--type" style={{ width: `${(t.total / maxType) * 100}%` }} /></div>
                  </li>
                ))}
              </ul>
            </div>
          </div>
          <small className="em-note">Contado a las {new Date(report.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.</small>
        </>
      )}
    </section>
  );
}
