// =========================================================
// TIENDA DE MUNDOS — mapas de aventura, parkour, lobbies…
// de CurseForge. Buscar, elegir versión y cargarlo en el
// servidor (con backup del mundo actual si se quiere).
// =========================================================

import { useCallback, useEffect, useRef, useState } from "react";
import { api, getApiError } from "../../../services/api";
import { toast } from "../../Toast";
import { can, type Access } from "../../../utils/access";
import { useBackupDefault } from "../stability/useBackupDefault";

interface Hit { id: string; title: string; description: string; author: string; downloads: number; icon: string | null; url: string; gameVersions: string[]; categories: string[] }
interface WFile { id: string; name: string; gameVersions: string[]; date: string; sizeMb: number; downloadable: boolean }
type Job = { running: boolean; ok?: boolean; message: string };

const fmtNum = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} M` : n >= 1e3 ? `${Math.round(n / 1e3)} mil` : String(n));
const mcMinor = (v: string) => v.split(".").slice(0, 2).join(".");
const cmp = (a: string, b: string) => {
  const x = a.split(".").map(Number), y = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
};

// ¿El mapa sirve en esta versión? Más viejo: Minecraft lo actualiza. Más nuevo: puede no abrir.
function fit(f: { gameVersions: string[] }, version: string): { text: string; bad: boolean } | null {
  if (!f.gameVersions.length || f.gameVersions.some((v) => mcMinor(v) === mcMinor(version))) return null;
  const newest = [...f.gameVersions].sort(cmp).pop()!;
  return cmp(newest, version) < 0
    ? { text: "hecho para una versión anterior: el servidor lo actualiza al abrirlo", bad: false }
    : { text: "hecho para una versión más nueva: puede no cargar", bad: true };
}

export default function WorldStore({ instanceId, version, running, access, reload }: {
  instanceId: number; version: string; running: boolean; access?: Access; reload: () => void;
}) {
  const base = `/api/minecraft/${instanceId}`;
  const canManage = can(access, "manage");
  const [q, setQ] = useState("");
  const [onlyMine, setOnlyMine] = useState(true);
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [total, setTotal] = useState(0);
  const [available, setAvailable] = useState(true);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState<Hit | null>(null);
  const [files, setFiles] = useState<WFile[] | null>(null);
  // null = sin tocar: se usa el ajuste "Backup antes de cambios"
  const backupDefault = useBackupDefault(instanceId);
  const [backupPick, setBackup] = useState<boolean | null>(null);
  const backup = backupPick ?? backupDefault;
  const [job, setJob] = useState<Job | null>(null);
  const poll = useRef<number | null>(null);

  const search = useCallback(async (offset = 0) => {
    setLoading(true);
    try {
      const r = await api.get(`${base}/worlds/search`, { params: { q, offset, version: onlyMine ? version : "" } });
      setAvailable(r.data.available !== false);
      setTotal(r.data.total ?? 0);
      setHits((prev) => (offset && prev ? [...prev, ...r.data.hits] : r.data.hits));
    } catch (err) {
      toast.error(getApiError(err, "No se pudo buscar en CurseForge"));
      setHits((h) => h ?? []);
    } finally {
      setLoading(false);
    }
  }, [base, q, onlyMine, version]);

  // Primera carga: los más populares (y al cambiar el filtro de versión)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (canManage) void search(0); }, [onlyMine, canManage]);
  useEffect(() => () => { if (poll.current) window.clearInterval(poll.current); }, []);

  const pick = async (h: Hit) => {
    setOpen(h);
    setFiles(null);
    try {
      const r = await api.get(`${base}/worlds/${h.id}/files`);
      setFiles(r.data.files);
    } catch (err) {
      toast.error(getApiError(err));
      setFiles([]);
    }
  };

  const install = async (f: WFile) => {
    if (!open) return;
    if (!window.confirm(`¿Reemplazar el mundo actual por "${open.title}" (${f.name})?${backup ? " Se guarda un backup antes." : " ¡Sin backup!"}`)) return;
    try {
      await api.post(`${base}/worlds/install`, { projectId: open.id, fileId: f.id, backup });
      setJob({ running: true, message: "Descargando el mundo…" });
      poll.current = window.setInterval(async () => {
        try {
          const r = await api.get<{ job: Job | null }>(`${base}/world/import`);
          const j = r.data.job;
          if (!j) return;
          setJob(j);
          if (j.running) return;
          if (poll.current) window.clearInterval(poll.current);
          poll.current = null;
          if (j.ok) { toast.success(j.message); reload(); } else toast.error(j.message);
        } catch { /* reintenta */ }
      }, 1500);
    } catch (err) {
      toast.error(getApiError(err, "No se pudo cargar el mundo"));
    }
  };

  if (!canManage) return <section className="pl-sec"><p className="pl-hint">Necesitas permiso de gestión para cambiar el mundo.</p></section>;

  if (!available) {
    return (
      <section className="pl-sec">
        <h3>🏪 Tienda de mundos</h3>
        <p className="pl-hint">
          Para buscar mapas en CurseForge falta la clave de su API. Créala gratis en console.curseforge.com y agrégala al
          <code> .env</code> del panel como <code>CURSEFORGE_API_KEY</code> (es la misma que usan los modpacks). Después reinicia el panel.
        </p>
      </section>
    );
  }

  return (
    <section className="pl-sec ws">
      <h3>🏪 Tienda de mundos</h3>
      <p className="pl-hint">Mapas de aventura, parkour, puzzles, lobbies y ciudades hechos por la comunidad de CurseForge. Se cargan en lugar del mundo actual.</p>

      {job && (
        <div className={`ws-job ${job.running ? "" : job.ok ? "ws-job--ok" : "ws-job--bad"}`}>
          {job.running ? "⏳ " : job.ok ? "✓ " : "✕ "}{job.message}
          {!job.running && <button className="btn btn-ghost btn-sm" onClick={() => setJob(null)}>OK</button>}
        </div>
      )}

      <form className="mg-row" onSubmit={(e) => { e.preventDefault(); void search(0); }}>
        <input className="input" style={{ flex: "1 1 220px" }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar: parkour, skyblock, aventura…" />
        <button className="btn btn-primary btn-sm" disabled={loading}>{loading ? "Buscando…" : "Buscar"}</button>
        <label className="ws-only">
          <input type="checkbox" checked={onlyMine} onChange={(e) => setOnlyMine(e.target.checked)} /> Solo para {version}
        </label>
      </form>

      {hits?.length === 0 && !loading && <p className="pl-hint">No encontré mundos{onlyMine ? ` para ${version}` : ""}. Prueba otra búsqueda{onlyMine ? " o quita el filtro de versión" : ""}.</p>}

      <div className="ws-grid">
        {hits?.map((h) => (
          <button key={h.id} type="button" className={`ws-card ${open?.id === h.id ? "ws-card--on" : ""}`} onClick={() => pick(h)}>
            {h.icon ? <img src={h.icon} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <span className="ws-noimg">🌍</span>}
            <span className="ws-card-body">
              <b>{h.title}</b>
              <small>{h.description}</small>
              <small className="ws-meta">⬇ {fmtNum(h.downloads)}{h.author && ` · ${h.author}`}{h.gameVersions[0] && ` · ${h.gameVersions[0]}`}</small>
            </span>
          </button>
        ))}
      </div>
      {hits && hits.length < total && (
        <button className="btn btn-ghost btn-sm" disabled={loading} onClick={() => search(hits.length)}>Ver más</button>
      )}

      {open && (
        <div className="ws-detail">
          <div className="mg-row" style={{ alignItems: "center" }}>
            <b style={{ flex: 1 }}>{open.title}</b>
            <a className="btn btn-ghost btn-sm" href={open.url} target="_blank" rel="noreferrer noopener">Ver en CurseForge ↗</a>
            <button className="btn btn-ghost btn-sm" onClick={() => setOpen(null)}>Cerrar</button>
          </div>
          {running && <p className="mg-warn">Apaga el servidor para cambiar el mundo.</p>}
          <label className="cw-toggle">
            <span className="pl-switch">
              <input type="checkbox" checked={backup} onChange={(e) => setBackup(e.target.checked)} />
              <span className="pl-switch-track" aria-hidden><span /></span>
            </span>
            <span><b>Backup del mundo actual antes</b><small>Si el mapa no te gusta, lo restauras desde Backups.</small></span>
          </label>
          {files === null && <p className="pl-hint">Cargando versiones…</p>}
          {files?.length === 0 && <p className="pl-hint">Este mundo no tiene archivos descargables.</p>}
          <ul className="ws-files">
            {files?.map((f) => (
              <li key={f.id}>
                <span>
                  <b>{f.name}</b>
                  <small>
                    {f.gameVersions.join(", ") || "versión sin indicar"} · {f.sizeMb} MB · {new Date(f.date).toLocaleDateString("es-CL")}
                    {(() => { const w = fit(f, version); return w && <em className={w.bad ? "mg-bad" : "mg-warn"}> · {w.text}</em>; })()}
                  </small>
                </span>
                {f.downloadable
                  ? <button className="btn btn-primary btn-sm" disabled={running || !!job?.running} onClick={() => install(f)}>Cargar</button>
                  : <a className="btn btn-ghost btn-sm" href={open.url} target="_blank" rel="noreferrer noopener" title="El autor no permite descargas desde otras apps: bájalo y usa Subir mundo">Solo en su página ↗</a>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
