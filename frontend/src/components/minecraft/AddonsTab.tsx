// =========================================================
// PESTAÑA PLUGINS / MODS — Buscar e instalar desde Modrinth y
// Hangar, ver lo instalado, actualizar y quitar.
// =========================================================

import { useCallback, useEffect, useRef, useState } from "react";
import { api, getApiError } from "../../services/api";
import { toast } from "../Toast";
import BedrockCard from "./BedrockCard";
import ModpackBrowser from "./ModpackBrowser";
import { isAdmin } from "../../utils/access";
import { useNavigate } from "react-router-dom";

type Source = "modrinth" | "hangar";

interface Installed {
  file: string;
  size: number;
  source?: Source;
  id?: string;
  title?: string;
  version?: string;
  dependency?: boolean;
}
interface Info {
  kind: "plugin" | "mod";
  folder: string;
  hangar: boolean;
  gameVersion: string | null;
  installed: Installed[];
}
interface Hit {
  source: Source;
  id: string;
  slug: string;
  title: string;
  description: string;
  author: string;
  downloads: number;
  icon: string | null;
  url: string;
}
interface Update { file: string; title: string; current: string; latest: string }

const fmtNum = (n: number) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(1)} M` : n >= 1e3 ? `${Math.round(n / 1e3)} mil` : String(n);
const fmtBytes = (n: number) => (n >= 1024 ** 2 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export default function AddonsTab({ instanceId, running }: { instanceId: number; running: boolean }) {
  const base = `/api/minecraft/${instanceId}/addons`;
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [source, setSource] = useState<Source>("modrinth");
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [total, setTotal] = useState(0);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [updates, setUpdates] = useState<Update[] | null>(null);
  const searchSeq = useRef(0);
  const [mode, setMode] = useState<"single" | "packs">("single");
  const navigate = useNavigate();
  const admin = isAdmin();

  const load = useCallback(async () => {
    try {
      const { data } = await api.get<Info>(base);
      setInfo(data);
      setError(null);
    } catch (err) {
      setError(getApiError(err, "No se pudo cargar"));
    }
  }, [base]);

  const runSearch = useCallback(async (q: string, src: Source, offset = 0) => {
    const seq = ++searchSeq.current;
    setSearching(true);
    try {
      const { data } = await api.get<{ hits: Hit[]; total: number }>(`${base}/search`, { params: { source: src, q, offset } });
      if (seq !== searchSeq.current) return;
      setHits((prev) => (offset && prev ? [...prev, ...data.hits] : data.hits));
      setTotal(data.total);
    } catch (err) {
      if (seq === searchSeq.current) toast.error(getApiError(err, "No se pudo buscar"));
    } finally {
      if (seq === searchSeq.current) setSearching(false);
    }
  }, [base]);

  useEffect(() => { void load(); }, [load]);

  // Busca mientras escribes (con una pequeña pausa)
  useEffect(() => {
    if (!info) return;
    const t = setTimeout(() => void runSearch(query, source), query ? 350 : 0);
    return () => clearTimeout(t);
  }, [query, source, info?.kind, runSearch]); // eslint-disable-line react-hooks/exhaustive-deps

  const installedIds = new Set((info?.installed ?? []).map((a) => `${a.source}:${a.id}`));
  const word = info?.kind === "mod" ? "mod" : "plugin";

  const afterChange = (msg: string) => {
    toast.success(running ? `${msg}. Reinicia el servidor para cargarlo.` : msg);
    void load();
    setUpdates(null);
  };

  const install = async (h: Hit) => {
    setBusy(`i:${h.source}:${h.id}`);
    try {
      const { data } = await api.post<{ installed: Array<{ title: string }>; notes: string[] }>(`${base}/install`, { source: h.source, id: h.id });
      const extra = data.installed.length > 1 ? ` (+${data.installed.length - 1} dependencia${data.installed.length > 2 ? "s" : ""})` : "";
      afterChange(`${h.title} instalado${extra}`);
      for (const n of data.notes) toast.info(n);
    } catch (err) {
      toast.error(getApiError(err, "No se pudo instalar"));
    } finally {
      setBusy(null);
    }
  };

  const remove = async (a: Installed) => {
    if (!confirm(`¿Quitar ${a.title ?? a.file}?`)) return;
    setBusy(`r:${a.file}`);
    try {
      await api.delete(`${base}/${encodeURIComponent(a.file)}`);
      afterChange(`${a.title ?? a.file} quitado`);
    } catch (err) {
      toast.error(getApiError(err, "No se pudo quitar"));
    } finally {
      setBusy(null);
    }
  };

  const checkUpdates = async () => {
    setBusy("updates");
    try {
      const { data } = await api.get<{ updates: Update[] }>(`${base}/updates`);
      setUpdates(data.updates);
      if (!data.updates.length) toast.success("Todo está al día");
    } catch (err) {
      toast.error(getApiError(err, "No se pudo revisar"));
    } finally {
      setBusy(null);
    }
  };

  const update = async (u: Update) => {
    setBusy(`u:${u.file}`);
    try {
      await api.post(`${base}/update`, { file: u.file });
      afterChange(`${u.title} actualizado a ${u.latest}`);
    } catch (err) {
      toast.error(getApiError(err, "No se pudo actualizar"));
    } finally {
      setBusy(null);
    }
  };

  if (error) return <div className="mcd-tab-content"><p className="mcd-empty-text">{error}</p></div>;
  if (!info) return <div className="mcd-tab-content"><p className="mcd-empty-text">Cargando...</p></div>;

  const updFor = (file: string) => updates?.find((u) => u.file === file);

  return (
    <div className="mcd-tab-content">
      {admin && (
        <div className="mpk-switch" role="tablist" aria-label="Qué buscar">
          <button role="tab" aria-selected={mode === "single"} className={mode === "single" ? "active" : ""} onClick={() => setMode("single")}>
            {word === "mod" ? "Mods de este servidor" : "Plugins de este servidor"}
            <small>instalados y para agregar uno por uno</small>
          </button>
          <button role="tab" aria-selected={mode === "packs"} className={mode === "packs" ? "active" : ""} onClick={() => setMode("packs")}>
            Modpacks
            <small>packs completos de Modrinth y CurseForge · se crean como servidor nuevo</small>
          </button>
        </div>
      )}
      {mode === "packs" && admin ? (
        <div className="mcd-section">
          <ModpackBrowser onInstalled={(id) => navigate(`/minecraft/${id}`)} />
        </div>
      ) : (<>
      <BedrockCard instanceId={instanceId} running={running} onChanged={load} />
      {/* ── Instalados ─────────────────────────────── */}
      <div className="mcd-section">
        <div className="mcd-section-header">
          <h2 className="mcd-section-title">
            {word === "mod" ? "Mods" : "Plugins"} instalados <span className="addon-count">{info.installed.length}</span>
          </h2>
          {info.installed.some((a) => a.source) && (
            <button className="mc-btn mc-btn--ghost mc-btn--sm" onClick={checkUpdates} disabled={busy === "updates"}>
              {busy === "updates" ? "Revisando..." : "Buscar actualizaciones"}
            </button>
          )}
        </div>
        <p className="mcd-empty-text" style={{ marginTop: 0 }}>
          Carpeta <code>{info.folder}/</code>
          {info.gameVersion ? <> · Minecraft {info.gameVersion}</> : <> · versión de Minecraft desconocida (se muestran todas)</>}
          {running && <> · los cambios se aplican al reiniciar</>}
        </p>
        {info.installed.length === 0 ? (
          <p className="mcd-empty-text">Todavía no hay {word}s. Busca uno abajo.</p>
        ) : (
          <div className="mcd-files-list">
            {info.installed.map((a) => {
              const u = updFor(a.file);
              return (
                <div key={a.file} className="mcd-file-row addon-row">
                  <div className="addon-row-main">
                    <div className="addon-row-title">
                      {a.title ?? a.file}
                      {a.dependency && <span className="addon-tag">dependencia</span>}
                      {u && <span className="addon-tag addon-tag--new">nueva {u.latest}</span>}
                    </div>
                    <div className="addon-row-sub">
                      {a.version ? `${a.version} · ` : ""}{fmtBytes(a.size)}
                      {a.source ? ` · ${a.source === "hangar" ? "Hangar" : "Modrinth"}` : " · subido a mano"}
                    </div>
                  </div>
                  <div className="addon-row-actions">
                    {u && (
                      <button className="mc-btn mc-btn--primary mc-btn--sm" onClick={() => update(u)} disabled={!!busy}>
                        {busy === `u:${a.file}` ? "Actualizando..." : "Actualizar"}
                      </button>
                    )}
                    <button className="mc-btn mc-btn--danger mc-btn--sm" onClick={() => remove(a)} disabled={!!busy}>
                      {busy === `r:${a.file}` ? "Quitando..." : "Quitar"}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ── Buscar ─────────────────────────────────── */}
      <div className="mcd-section">
        <div className="mcd-section-header">
          <h2 className="mcd-section-title">Agregar {word}s</h2>
          {info.hangar && (
            <div className="addon-sources" role="tablist">
              {(["modrinth", "hangar"] as Source[]).map((s) => (
                <button key={s} role="tab" aria-selected={source === s}
                  className={`addon-source ${source === s ? "active" : ""}`} onClick={() => setSource(s)}>
                  {s === "hangar" ? "Hangar" : "Modrinth"}
                </button>
              ))}
            </div>
          )}
        </div>
        <input className="mcd-search addon-search" type="search" value={query}
          placeholder={`Buscar ${word}s… (vacío = más descargados)`} onChange={(e) => setQuery(e.target.value)} />

        {hits === null && searching && <p className="mcd-empty-text">Buscando...</p>}
        {hits && hits.length === 0 && !searching && <p className="mcd-empty-text">Sin resultados compatibles con este servidor.</p>}
        {hits && hits.length > 0 && (
          <div className="addon-grid">
            {hits.map((h) => {
              const has = installedIds.has(`${h.source}:${h.id}`);
              return (
                <div key={`${h.source}:${h.id}`} className="addon-card">
                  {h.icon ? <img className="addon-icon" src={h.icon} alt="" loading="lazy" /> : <div className="addon-icon addon-icon--empty">{h.title[0]}</div>}
                  <div className="addon-card-body">
                    <a className="addon-card-title" href={h.url} target="_blank" rel="noreferrer noopener">{h.title}</a>
                    <div className="addon-card-meta">por {h.author} · {fmtNum(h.downloads)} descargas</div>
                    <p className="addon-card-desc">{h.description}</p>
                  </div>
                  <button className={`mc-btn mc-btn--sm ${has ? "mc-btn--ghost" : "mc-btn--primary"}`}
                    onClick={() => install(h)} disabled={!!busy || has}>
                    {busy === `i:${h.source}:${h.id}` ? "Instalando..." : has ? "Instalado" : "Instalar"}
                  </button>
                </div>
              );
            })}
          </div>
        )}
        {hits && hits.length < total && (
          <button className="mc-btn mc-btn--ghost addon-more" disabled={searching}
            onClick={() => runSearch(query, source, hits.length)}>
            {searching ? "Cargando..." : "Ver más"}
          </button>
        )}
      </div>
      </>)}
    </div>
  );
}
