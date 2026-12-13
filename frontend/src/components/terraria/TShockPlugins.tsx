// =========================================================
// PLUGINS DE TSHOCK — Subir un .dll/.zip o instalar la última
// versión publicada en un repositorio de GitHub.
// =========================================================

import { useCallback, useEffect, useRef, useState } from "react";
import { api, getApiError } from "../../services/api";
import { uploadChunked } from "../../services/upload";
import { toast } from "../Toast";

interface Plugin { file: string; size: number; title: string; source: "github" | "upload"; repo?: string; tag?: string }
interface Update { repo: string; current: string; latest: string }

const fmtBytes = (n: number) => (n >= 1024 ** 2 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export default function TShockPlugins({ serverId, running }: { serverId: number; running: boolean }) {
  const base = `/api/terraria/${serverId}/plugins`;
  const [items, setItems] = useState<Plugin[] | null>(null);
  const [repo, setRepo] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [uploading, setUploading] = useState<number | null>(null);
  const [updates, setUpdates] = useState<Update[] | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try { setItems((await api.get<{ plugins: Plugin[] }>(base)).data.plugins); }
    catch (err) { toast.error(getApiError(err, "No se pudieron cargar los plugins")); }
  }, [base]);
  useEffect(() => { void load(); }, [load]);

  const installRepo = async (r: string) => {
    setBusy(r);
    try {
      const { data } = await api.post<{ message: string }>(base, { repo: r }, { timeout: 0 });
      toast.success(data.message);
      setRepo("");
      setUpdates((u) => u?.filter((x) => x.repo !== r) ?? null);
      load();
    } catch (err) {
      toast.error(getApiError(err, "No se pudo instalar"));
    } finally { setBusy(null); }
  };

  const upload = async (file: File) => {
    setUploading(0);
    try {
      const up = await uploadChunked<{ staged?: string }>(`/api/terraria/${serverId}/fs/upload`, file, {
        query: { stage: "1" },
        onProgress: (sent, total) => setUploading(total ? Math.floor((sent / total) * 100) : 100),
      });
      const { data } = await api.post<{ message: string }>(base, { upload: up.staged, fileName: file.name }, { timeout: 0 });
      toast.success(data.message);
      load();
    } catch (err) {
      toast.error(getApiError(err, "No se pudo subir"));
    } finally {
      setUploading(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const remove = async (p: Plugin) => {
    if (!confirm(`¿Quitar ${p.title}?`)) return;
    setBusy(p.file);
    try {
      await api.delete(`${base}/${encodeURIComponent(p.file)}`);
      toast.success(running ? "Quitado. Reinicia el servidor para descargarlo." : "Quitado");
      load();
    } catch (err) {
      toast.error(getApiError(err, "No se pudo quitar"));
    } finally { setBusy(null); }
  };

  const check = async () => {
    setBusy("check");
    try {
      const { data } = await api.get<{ updates: Update[] }>(`${base}/updates`, { timeout: 60_000 });
      setUpdates(data.updates);
      if (!data.updates.length) toast.success("Todo al día");
    } catch (err) {
      toast.error(getApiError(err, "No se pudo revisar"));
    } finally { setBusy(null); }
  };

  const hasGithub = items?.some((p) => p.source === "github");

  return (
    <div className="mcd-tab-content">
      <div className="mcd-section">
        <div className="mcd-section-header">
          <h2 className="mcd-section-title">Plugins instalados <span className="addon-count">{items?.length ?? 0}</span></h2>
          <div className="addon-actions">
            {hasGithub && (
              <button className="mc-btn mc-btn--sm mc-btn--ghost" onClick={check} disabled={busy !== null}>
                {busy === "check" ? "Revisando…" : "Buscar actualizaciones"}
              </button>
            )}
            <input ref={fileRef} type="file" accept=".dll,.zip" hidden onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
            <button className="mc-btn mc-btn--sm mc-btn--ghost" onClick={() => fileRef.current?.click()} disabled={uploading !== null}>
              {uploading !== null ? `Subiendo ${uploading}%` : "Subir .dll / .zip"}
            </button>
          </div>
        </div>
        {items === null ? (
          <p className="conn-hint">Cargando…</p>
        ) : items.length === 0 ? (
          <p className="conn-hint">Todavía no hay plugins. Sube uno o instálalo desde GitHub aquí abajo.</p>
        ) : (
          <div className="mcd-files-list">
            {items.map((p) => {
              const u = p.repo ? updates?.find((x) => x.repo === p.repo) : undefined;
              return (
                <div key={p.file} className="mcd-file-row addon-row">
                  <div className="addon-row-main">
                    <div className="addon-row-title">
                      <span>{p.title}</span>
                      {p.tag && <span className="addon-tag">{p.tag}</span>}
                      {u && <span className="addon-tag addon-tag--new">nueva {u.latest}</span>}
                    </div>
                    <span className="addon-row-sub">
                      {p.file} · {fmtBytes(p.size)}{p.repo ? ` · github.com/${p.repo}` : " · subido a mano"}
                    </span>
                  </div>
                  <div className="addon-row-actions">
                    {u && (
                      <button className="mc-btn mc-btn--sm mc-btn--success" onClick={() => installRepo(u.repo)} disabled={busy !== null}>
                        {busy === u.repo ? "Actualizando…" : "Actualizar"}
                      </button>
                    )}
                    <button className="mc-btn mc-btn--sm mc-btn--ghost" onClick={() => remove(p)} disabled={busy !== null}>
                      {busy === p.file ? "Quitando…" : "Quitar"}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {running && <p className="bedrock-note">Los cambios se cargan al reiniciar el servidor.</p>}
      </div>

      <div className="mcd-section">
        <h2 className="mcd-section-title">Instalar desde GitHub</h2>
        <p className="conn-hint">
          Muchos plugins de TShock publican el .dll en las versiones de su repositorio. Escribe el repositorio
          (por ejemplo <code>dueño/repo</code>) o pega su enlace, y se instala la última versión.
          Instala solo plugins en los que confíes: corren con acceso al servidor.
        </p>
        <form className="tsp-form" onSubmit={(e) => { e.preventDefault(); if (repo.trim()) installRepo(repo.trim()); }}>
          <input className="mcd-search addon-search tsp-input" placeholder="dueño/repo o https://github.com/dueño/repo" value={repo}
            onChange={(e) => setRepo(e.target.value)} maxLength={200} />
          <button className="mc-btn mc-btn--success" type="submit" disabled={!repo.trim() || busy !== null}>
            {busy === repo.trim() && busy ? "Instalando…" : "Instalar"}
          </button>
        </form>
      </div>
    </div>
  );
}
