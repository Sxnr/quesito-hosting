// =========================================================
// BUSCAR MODPACKS — Modrinth y CurseForge
// Elegir pack → versión → nombre y RAM → se instala solo como
// servidor nuevo (con barra de progreso).
// =========================================================

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, getApiError } from "../../services/api";
import { toast } from "../Toast";

type PackSource = "modrinth" | "curseforge";

interface PackHit {
  source: PackSource;
  id: string;
  slug: string;
  title: string;
  description: string;
  author: string;
  downloads: number;
  icon: string | null;
  url: string;
  gameVersions: string[];
  loaders: string[];
}
interface PackVersion {
  id: string;
  name: string;
  gameVersions: string[];
  loaders: string[];
  date: string;
  serverPack: boolean;
}
interface Job {
  id: string;
  name: string;
  status: "running" | "done" | "error";
  step: string;
  done: number;
  total: number;
  notes: string[];
  instanceId: number | null;
  message: string | null;
}

const LOADER_LABEL: Record<string, string> = { fabric: "Fabric", quilt: "Quilt", forge: "Forge", neoforge: "NeoForge" };
const RAM_OPTIONS = [2048, 3072, 4096, 6144, 8192, 10240, 12288];
const fmtNum = (n: number) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(1)} M` : n >= 1e3 ? `${Math.round(n / 1e3)} mil` : String(n);
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString("es", { day: "numeric", month: "short", year: "numeric" });

export default function ModpackBrowser({ onInstalled }: { onInstalled: (instanceId: number) => void }) {
  const [sources, setSources] = useState<{ modrinth: boolean; curseforge: boolean } | null>(null);
  const [source, setSource] = useState<PackSource>("modrinth");
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<PackHit[] | null>(null);
  const [total, setTotal] = useState(0);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [picked, setPicked] = useState<PackHit | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    api.get("/api/minecraft/modpacks/sources").then(({ data }) => setSources(data)).catch(() => setSources({ modrinth: true, curseforge: false }));
  }, []);

  const runSearch = useCallback(async (q: string, src: PackSource, offset = 0) => {
    const n = ++seq.current;
    setSearching(true);
    setSearchError(null);
    try {
      const { data } = await api.get<{ hits: PackHit[]; total: number }>("/api/minecraft/modpacks/search", { params: { source: src, q, offset } });
      if (n !== seq.current) return;
      setHits((prev) => (offset && prev ? [...prev, ...data.hits] : data.hits));
      setTotal(data.total);
    } catch (err) {
      if (n === seq.current) { setHits(null); setSearchError(getApiError(err, "No se pudo buscar")); }
    } finally {
      if (n === seq.current) setSearching(false);
    }
  }, []);

  useEffect(() => {
    if (source === "curseforge" && sources && !sources.curseforge) { setHits(null); return; }
    const t = setTimeout(() => void runSearch(query, source), query ? 350 : 0);
    return () => clearTimeout(t);
  }, [query, source, sources, runSearch]);

  // Progreso de la instalación
  useEffect(() => {
    if (!job || job.status !== "running") return;
    const t = setInterval(async () => {
      try {
        const { data } = await api.get<{ job: Job }>(`/api/minecraft/modpacks/jobs/${job.id}`);
        setJob(data.job);
        if (data.job.status === "done") toast.success(`${data.job.name} quedó instalado`);
      } catch { /* se reintenta en el siguiente tick */ }
    }, 1200);
    return () => clearInterval(t);
  }, [job]);

  if (job) return <InstallProgress job={job} onOpen={onInstalled} onBack={() => { setJob(null); setPicked(null); }} />;
  if (picked) return <PackSetup pack={picked} onBack={() => setPicked(null)} onStarted={setJob} />;

  const cfMissing = source === "curseforge" && sources !== null && !sources.curseforge;

  return (
    <div className="mpk">
      <div className="mpk-toolbar">
        <div className="addon-sources" role="tablist" aria-label="Plataforma">
          {(["modrinth", "curseforge"] as PackSource[]).map((s) => (
            <button key={s} role="tab" aria-selected={source === s}
              className={`addon-source ${source === s ? "active" : ""}`} onClick={() => { setSource(s); setHits(null); }}>
              {s === "modrinth" ? "Modrinth" : "CurseForge"}
            </button>
          ))}
        </div>
        <input className="mcd-search addon-search mpk-search" type="search" value={query} disabled={cfMissing}
          placeholder="Buscar modpacks… (vacío = más populares)" onChange={(e) => setQuery(e.target.value)} />
      </div>

      {cfMissing && (
        <div className="mpk-notice">
          <b>CurseForge necesita una clave (gratis).</b>
          <ol>
            <li>Entra a <a href="https://console.curseforge.com/" target="_blank" rel="noreferrer noopener">console.curseforge.com</a> e inicia sesión.</li>
            <li>En <i>API keys</i> copia tu clave.</li>
            <li>En el servidor, agrégala al <code>.env</code> del panel como <code>CURSEFORGE_API_KEY=tu_clave</code> y reinicia el panel.</li>
          </ol>
          Mientras tanto puedes usar Modrinth, que no pide nada.
        </div>
      )}

      {searchError && !cfMissing && <p className="mcd-empty-text">{searchError}</p>}
      {hits === null && searching && <div className="mpk-grid">{Array.from({ length: 6 }, (_, i) => <div key={i} className="skeleton mpk-skel" />)}</div>}
      {hits && hits.length === 0 && !searching && <p className="mcd-empty-text">No se encontraron modpacks.</p>}
      {hits && hits.length > 0 && (
        <div className="mpk-grid">
          {hits.map((h) => (
            <button key={`${h.source}:${h.id}`} className="mpk-card" onClick={() => setPicked(h)}>
              {h.icon ? <img className="mpk-icon" src={h.icon} alt="" loading="lazy" /> : <span className="mpk-icon mpk-icon--empty">{h.title[0]}</span>}
              <span className="mpk-card-body">
                <span className="mpk-card-title">{h.title}</span>
                <span className="mpk-card-meta">{h.author ? `por ${h.author} · ` : ""}{fmtNum(h.downloads)} descargas</span>
                <span className="mpk-card-desc">{h.description}</span>
                <span className="mpk-chips">
                  {h.loaders.map((l) => <span key={l} className={`mpk-chip mpk-chip--${l}`}>{LOADER_LABEL[l] ?? l}</span>)}
                  {h.gameVersions[0] && <span className="mpk-chip">{h.gameVersions[0]}{h.gameVersions.length > 1 ? " y más" : ""}</span>}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}
      {hits && hits.length < total && (
        <button className="mc-btn mc-btn--ghost addon-more" disabled={searching} onClick={() => runSearch(query, source, hits.length)}>
          {searching ? "Cargando..." : "Ver más"}
        </button>
      )}
    </div>
  );
}

// ── Paso 2: versión, nombre y RAM ─────────────────────────
function PackSetup({ pack, onBack, onStarted }: { pack: PackHit; onBack: () => void; onStarted: (job: Job) => void }) {
  const [versions, setVersions] = useState<PackVersion[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mc, setMc] = useState("");
  const [versionId, setVersionId] = useState("");
  const [name, setName] = useState(pack.title.slice(0, 60));
  const [ramMb, setRamMb] = useState(4096);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get<{ versions: PackVersion[] }>(`/api/minecraft/modpacks/${pack.source}/${encodeURIComponent(pack.id)}/versions`)
      .then(({ data }) => {
        setVersions(data.versions);
        const first = data.versions[0];
        if (first) { setMc(first.gameVersions[0] ?? ""); setVersionId(first.id); }
      })
      .catch((err) => setError(getApiError(err, "No se pudieron cargar las versiones")));
  }, [pack]);

  // Versiones de Minecraft disponibles (más nuevas primero, en el orden del pack)
  const mcOptions = useMemo(() => {
    const seen: string[] = [];
    for (const v of versions ?? []) for (const g of v.gameVersions) if (!seen.includes(g)) seen.push(g);
    return seen;
  }, [versions]);
  const filtered = useMemo(() => (versions ?? []).filter((v) => !mc || v.gameVersions.includes(mc)), [versions, mc]);
  const selected = filtered.find((v) => v.id === versionId) ?? filtered[0];

  const install = async () => {
    if (!selected || !name.trim()) return;
    setBusy(true);
    try {
      const { data } = await api.post<{ job: Job }>("/api/minecraft/modpacks/install", {
        source: pack.source, projectId: pack.id, versionId: selected.id, name: name.trim(), ramMb,
      });
      onStarted(data.job);
    } catch (err) {
      toast.error(getApiError(err, "No se pudo empezar la instalación"));
      setBusy(false);
    }
  };

  return (
    <div className="mpk mpk-setup">
      <button className="mc-btn mc-btn--ghost mc-btn--sm mpk-back" onClick={onBack}>← Volver a la búsqueda</button>
      <div className="mpk-setup-head">
        {pack.icon ? <img className="mpk-icon mpk-icon--lg" src={pack.icon} alt="" /> : <span className="mpk-icon mpk-icon--lg mpk-icon--empty">{pack.title[0]}</span>}
        <div>
          <h3 className="mpk-setup-title">{pack.title}</h3>
          <p className="mpk-card-desc">{pack.description}</p>
          <a className="mpk-link" href={pack.url} target="_blank" rel="noreferrer noopener">Ver en {pack.source === "modrinth" ? "Modrinth" : "CurseForge"} ↗</a>
        </div>
      </div>

      {error && <div className="mc-modal-error">{error}</div>}
      {!versions && !error && <div className="skeleton" style={{ height: 120, borderRadius: 10 }} />}
      {versions && versions.length === 0 && <p className="mcd-empty-text">Este modpack no tiene versiones para instalar.</p>}
      {versions && versions.length > 0 && (
        <>
          <div className="mc-form-grid">
            <div className="mc-form-row">
              <label htmlFor="mpk-mc">Versión de Minecraft</label>
              <select id="mpk-mc" value={mc} onChange={(e) => { setMc(e.target.value); setVersionId(""); }}>
                {mcOptions.map((g) => <option key={g} value={g}>{g}</option>)}
              </select>
            </div>
            <div className="mc-form-row">
              <label htmlFor="mpk-ver">Versión del pack</label>
              <select id="mpk-ver" value={selected?.id ?? ""} onChange={(e) => setVersionId(e.target.value)}>
                {filtered.slice(0, 60).map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} · {v.loaders.map((l) => LOADER_LABEL[l] ?? l).join("/") || "—"} · {fmtDate(v.date)}{v.serverPack ? " · server pack" : ""}
                  </option>
                ))}
              </select>
            </div>
            <div className="mc-form-row">
              <label htmlFor="mpk-name">Nombre del servidor</label>
              <input id="mpk-name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="mc-form-row">
              <label htmlFor="mpk-ram">Memoria (RAM)</label>
              <select id="mpk-ram" value={ramMb} onChange={(e) => setRamMb(Number(e.target.value))}>
                {RAM_OPTIONS.map((r) => <option key={r} value={r}>{r / 1024} GB{r === 4096 ? " (recomendado)" : ""}</option>)}
              </select>
            </div>
          </div>
          <p className="mpk-hint">
            Se crea un servidor nuevo con su propia versión y loader. Solo se bajan los mods que sirven en un servidor
            {pack.source === "curseforge" ? "; si el autor publica un server pack oficial, se usa ese" : ""}.
          </p>
          <div className="mc-modal-footer">
            <button className="mc-btn mc-btn--primary" onClick={install} disabled={busy || !selected || !name.trim()}>
              {busy ? "Empezando..." : "Instalar modpack"}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

// ── Paso 3: progreso ──────────────────────────────────────
function InstallProgress({ job, onOpen, onBack }: { job: Job; onOpen: (id: number) => void; onBack: () => void }) {
  const pct = job.total > 0 ? Math.round((job.done / job.total) * 100) : null;
  return (
    <div className="mpk mpk-progress" aria-live="polite">
      <h3 className="mpk-setup-title">{job.name}</h3>
      {job.status === "running" && (
        <>
          <p className="mpk-step">{job.step}{job.total > 0 ? ` · ${job.done} de ${job.total}` : "…"}</p>
          <div className={`mpk-bar ${pct === null ? "mpk-bar--busy" : ""}`}>
            <span style={pct === null ? undefined : { width: `${pct}%` }} />
          </div>
          <p className="mpk-hint">Puedes cerrar esto: la instalación sigue en el servidor y aparecerá en la lista al terminar.</p>
        </>
      )}
      {job.status === "done" && (
        <>
          <p className="mpk-step mpk-step--ok">Listo: el servidor está creado.</p>
          {job.notes.length > 0 && <ul className="mpk-notes">{job.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
          <div className="mc-modal-footer">
            <button className="mc-btn mc-btn--ghost" onClick={onBack}>Instalar otro</button>
            {job.instanceId && <button className="mc-btn mc-btn--primary" onClick={() => onOpen(job.instanceId!)}>Ir al servidor</button>}
          </div>
        </>
      )}
      {job.status === "error" && (
        <>
          <div className="mc-modal-error">{job.message ?? "La instalación falló"}</div>
          <div className="mc-modal-footer">
            <button className="mc-btn mc-btn--ghost" onClick={onBack}>Volver</button>
          </div>
        </>
      )}
    </div>
  );
}
