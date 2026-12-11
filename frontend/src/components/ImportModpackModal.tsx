// =========================================================
// IMPORTAR MODPACK — Trae un servidor ya armado (Forge,
// NeoForge, Fabric, Quilt, Paper…) desde una carpeta del
// servidor (ej. /mc/<pack>) o subiendo un .zip.
// =========================================================

import { useEffect, useState } from "react";

interface Layout {
  loader: string;
  mcVersion: string | null;
  loaderVersion: string | null;
  launchType: "jar" | "args" | "install" | null;
  javaMajor: number;
  hasMods: boolean;
  hasWorld: boolean;
  notes: string[];
}

interface Folder {
  name: string;
  path: string;
  sizeMb: number | null;
  layout: Layout;
  java: { major: number; label: string } | null;
}

const API = import.meta.env.VITE_API_URL ?? "http://localhost:3001";
const auth = () => ({ Authorization: `Bearer ${sessionStorage.getItem("token")}` });

const RAM_OPTIONS = [2048, 4096, 6144, 8192, 10240, 12288, 16384];

const LOADER_LABEL: Record<string, string> = {
  forge: "Forge",
  neoforge: "NeoForge",
  fabric: "Fabric",
  quilt: "Quilt",
  paper: "Paper",
  purpur: "Purpur",
  spigot: "Spigot",
  vanilla: "Vanilla",
  custom: "Desconocido",
};

function fmtSize(mb: number | null) {
  if (mb == null) return "";
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${mb} MB`;
}

export function ImportModpackModal<T extends { id: number; name: string }>({
  onClose,
  onImported,
}: {
  onClose: () => void;
  onImported: (inst: T) => void;
}) {
  const [tab, setTab] = useState<"folder" | "zip">("folder");
  const [folders, setFolders] = useState<Folder[] | null>(null);
  const [roots, setRoots] = useState<string[]>([]);
  const [selected, setSelected] = useState<Folder | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState("");
  const [ramMb, setRamMb] = useState(6144);
  const [copy, setCopy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadFolders = () => {
    setFolders(null);
    fetch(`${API}/api/minecraft/import/folders`, { headers: auth() })
      .then((r) => r.json())
      .then((d) => {
        setFolders(d.folders ?? []);
        setRoots(d.roots ?? []);
      })
      .catch(() => setFolders([]));
  };

  useEffect(loadFolders, []);

  const pick = (f: Folder) => {
    setSelected(f);
    if (!name) setName(f.name);
  };

  const submitFolder = async () => {
    if (!selected) return;
    const res = await fetch(`${API}/api/minecraft/import/folder`, {
      method: "POST",
      headers: { ...auth(), "Content-Type": "application/json" },
      body: JSON.stringify({ name, path: selected.path, ramMb, copy }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.message ?? data.error ?? "Error al importar");
    return data.instance as T;
  };

  // XHR para poder mostrar el progreso de subida
  const submitZip = () =>
    new Promise<T>((resolve, reject) => {
      if (!file) return reject(new Error("Elige un archivo .zip"));
      const fd = new FormData();
      fd.append("name", name || file.name.replace(/\.zip$/i, ""));
      fd.append("ramMb", String(ramMb));
      fd.append("file", file); // el archivo SIEMPRE al final
      const xhr = new XMLHttpRequest();
      xhr.open("POST", `${API}/api/minecraft/import/zip`);
      xhr.setRequestHeader("Authorization", auth().Authorization);
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) setProgress(Math.round((e.loaded / e.total) * 100));
      };
      xhr.onload = () => {
        let data: { instance?: T; message?: string; error?: string } = {};
        try {
          data = JSON.parse(xhr.responseText);
        } catch {
          /* respuesta no JSON (p. ej. 413 de Cloudflare) */
        }
        if (xhr.status === 413) return reject(new Error("El archivo es demasiado grande para subirlo por la web"));
        if (xhr.status >= 400 || !data.instance)
          return reject(new Error(data.message ?? data.error ?? `Error ${xhr.status}`));
        resolve(data.instance);
      };
      xhr.onerror = () => reject(new Error("Falló la subida"));
      xhr.send(fd);
    });

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const inst = tab === "folder" ? await submitFolder() : await submitZip();
      if (inst) {
        onImported(inst);
        onClose();
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Error desconocido");
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const bigZip = file && file.size > 95 * 1024 * 1024;
  const canSubmit =
    !busy && name.trim() && (tab === "folder" ? selected?.layout.launchType : file);

  return (
    <div className="mc-modal-overlay" onClick={busy ? undefined : onClose}>
      <div className="mc-modal" style={{ maxWidth: 680 }} onClick={(e) => e.stopPropagation()}>
        <div className="mc-modal-header">
          <h2 className="mc-modal-title">Importar modpack</h2>
          <button className="mc-modal-close" onClick={onClose} disabled={busy}>
            ✕
          </button>
        </div>

        <div className="mc-modal-form">
          <div style={{ display: "flex", gap: 8, marginBottom: 4 }}>
            <button
              type="button"
              className={`mc-btn ${tab === "folder" ? "mc-btn--primary" : "mc-btn--ghost"}`}
              onClick={() => setTab("folder")}
            >
              Desde carpeta del servidor
            </button>
            <button
              type="button"
              className={`mc-btn ${tab === "zip" ? "mc-btn--primary" : "mc-btn--ghost"}`}
              onClick={() => setTab("zip")}
            >
              Subir .zip
            </button>
          </div>

          {tab === "folder" ? (
            <>
              <p style={{ fontSize: 13, opacity: 0.75, margin: 0 }}>
                Copia la carpeta del servidor (con <code>mods/</code>, <code>config/</code>, el jar o
                <code> libraries/</code>) a <code>{roots.join(", ") || "/mc"}</code> por SFTP o scp y
                elígela aquí. El panel detecta el loader, la versión y el Java que necesita.
              </p>
              <div style={{ maxHeight: 260, overflowY: "auto", display: "flex", flexDirection: "column", gap: 6 }}>
                {folders === null && <div style={{ opacity: 0.6 }}>Buscando carpetas...</div>}
                {folders?.length === 0 && (
                  <div style={{ opacity: 0.6 }}>
                    No hay carpetas en {roots.join(", ") || "/mc"}.{" "}
                    <button type="button" className="mc-btn mc-btn--ghost" onClick={loadFolders}>
                      Volver a buscar
                    </button>
                  </div>
                )}
                {folders?.map((f) => {
                  const l = f.layout;
                  const ok = !!l.launchType;
                  const active = selected?.path === f.path;
                  return (
                    <button
                      type="button"
                      key={f.path}
                      onClick={() => ok && pick(f)}
                      disabled={!ok}
                      style={{
                        textAlign: "left",
                        padding: "10px 12px",
                        borderRadius: 8,
                        border: `1px solid ${active ? "var(--accent, #22c55e)" : "rgba(255,255,255,0.1)"}`,
                        background: active ? "rgba(34,197,94,0.08)" : "rgba(255,255,255,0.02)",
                        color: "inherit",
                        cursor: ok ? "pointer" : "not-allowed",
                        opacity: ok ? 1 : 0.55,
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                        <strong>{f.name}</strong>
                        <span style={{ fontSize: 12, opacity: 0.7 }}>{fmtSize(f.sizeMb)}</span>
                      </div>
                      <div style={{ fontSize: 12, opacity: 0.8, marginTop: 2 }}>
                        {LOADER_LABEL[l.loader] ?? l.loader}
                        {l.loaderVersion ? ` ${l.loaderVersion}` : ""} · MC {l.mcVersion ?? "?"} · Java{" "}
                        {l.javaMajor}{" "}
                        {f.java ? (
                          <span style={{ color: "#22c55e" }}>✓ instalado</span>
                        ) : (
                          <span style={{ color: "#f59e0b" }}>⚠ no instalado</span>
                        )}
                        {l.hasMods ? " · mods" : ""}
                        {l.hasWorld ? " · con mundo" : ""}
                      </div>
                      {l.notes.length > 0 && (
                        <div style={{ fontSize: 12, opacity: 0.65, marginTop: 2 }}>{l.notes.join(" · ")}</div>
                      )}
                    </button>
                  );
                })}
              </div>
              {selected && !selected.java && (
                <div className="mc-modal-error" style={{ background: "rgba(245,158,11,0.1)", color: "#f59e0b" }}>
                  Falta Java {selected.layout.javaMajor} en el servidor. Instálalo con{" "}
                  <code>apt install openjdk-{selected.layout.javaMajor}-jre-headless</code> (o Temurin) antes de
                  arrancar.
                </div>
              )}
              <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13 }}>
                <input type="checkbox" checked={copy} onChange={(e) => setCopy(e.target.checked)} />
                Copiar en vez de mover (deja la carpeta original; ocupa el doble de disco)
              </label>
            </>
          ) : (
            <>
              <div className="mc-form-row">
                <label>Archivo .zip del servidor</label>
                <input
                  type="file"
                  accept=".zip,application/zip"
                  onChange={(e) => {
                    const f = e.target.files?.[0] ?? null;
                    setFile(f);
                    if (f && !name) setName(f.name.replace(/\.zip$/i, ""));
                  }}
                />
              </div>
              <p style={{ fontSize: 13, opacity: 0.75, margin: 0 }}>
                Sirve el "server pack" que publican CurseForge o Modrinth. Si el zip solo trae el instalador
                de Forge/NeoForge, se instala solo al primer arranque.
              </p>
              {bigZip && (
                <div className="mc-modal-error" style={{ background: "rgba(245,158,11,0.1)", color: "#f59e0b" }}>
                  Pesa más de 100 MB: por el túnel de Cloudflare la subida puede fallar. Para packs grandes usa
                  "Desde carpeta del servidor".
                </div>
              )}
              {progress !== null && (
                <div style={{ fontSize: 13 }}>
                  Subiendo... {progress}%
                  <div style={{ height: 6, background: "rgba(255,255,255,0.1)", borderRadius: 3, marginTop: 4 }}>
                    <div
                      style={{ width: `${progress}%`, height: "100%", background: "#22c55e", borderRadius: 3 }}
                    />
                  </div>
                </div>
              )}
            </>
          )}

          <div className="mc-form-grid">
            <div className="mc-form-row">
              <label>Nombre *</label>
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Mi modpack" />
            </div>
            <div className="mc-form-row">
              <label>RAM</label>
              <select value={ramMb} onChange={(e) => setRamMb(parseInt(e.target.value))}>
                {RAM_OPTIONS.map((mb) => (
                  <option key={mb} value={mb}>
                    {mb / 1024} GB
                  </option>
                ))}
              </select>
            </div>
          </div>

          {error && <div className="mc-modal-error">{error}</div>}

          <div className="mc-modal-footer">
            <button type="button" className="mc-btn mc-btn--ghost" onClick={onClose} disabled={busy}>
              Cancelar
            </button>
            <button type="button" className="mc-btn mc-btn--primary" onClick={submit} disabled={!canSubmit}>
              {busy ? "Importando..." : "Importar"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
