// =========================================================
// FILE MANAGER — Administrador de archivos de un servidor
// (Minecraft, Terraria…). Usa las rutas /api/<juego>/:id/fs/*
// ---------------------------------------------------------
// - Navegar, buscar, seleccionar varios (clic, Ctrl/Shift)
// - Subir archivos o carpetas (botón o arrastrar y soltar), por
//   partes y con progreso: sirve para archivos de varios GB
// - Crear, renombrar, mover, copiar, borrar, comprimir, descomprimir
// - Descargar archivos o carpetas (en .zip)
// - Editor de texto con Ctrl+S
// =========================================================

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { TrashModal, VersionsPanel } from "./FileExtras";
import { api, getApiError } from "../../services/api";
import { fmtBytes, uploadChunked } from "../../services/upload";
import { toast } from "../Toast";

interface Entry {
  name: string;
  isDir: boolean;
  isLink: boolean;
  size: number | null;
  modified: string;
}

interface UploadItem {
  key: string;
  name: string;
  sent: number;
  total: number;
  state: "queued" | "uploading" | "done" | "error" | "canceled";
  error?: string;
  ctrl: AbortController;
}

type Dialog =
  | { kind: "prompt"; title: string; label: string; value: string; ok: string; onOk: (v: string) => Promise<void> | void }
  | { kind: "confirm"; title: string; text: string; ok: string; danger?: boolean; onOk: () => Promise<void> | void };

const API_BASE = import.meta.env.VITE_API_URL ?? "http://localhost:3001";
const ARCHIVE_RE = /\.(zip|tar|tgz|tar\.gz|tar\.xz|txz|tar\.bz2|rar|7z|mrpack)$/i;
const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);
const parentOf = (p: string) => p.split("/").slice(0, -1).join("/");

function iconFor(e: Entry): string {
  if (e.isDir) return "📁";
  const n = e.name.toLowerCase();
  if (e.isLink) return "🔗";
  if (n.endsWith(".jar")) return "☕";
  if (ARCHIVE_RE.test(n)) return "🗜️";
  if (/\.(properties|json|ya?ml|toml|cfg|conf|ini|txt\.cfg|json5|snbt)$/.test(n)) return "⚙️";
  if (/\.(log|txt|md|csv)$/.test(n) || n.endsWith(".log.gz")) return "📄";
  if (/\.(png|jpe?g|gif|webp|svg)$/.test(n)) return "🖼️";
  if (/\.(wld|dat|dat_old|mca|mcr|nbt)$/.test(n)) return "🌍";
  if (/\.(sh|bat|cmd|ps1|py|js)$/.test(n)) return "📜";
  return "📄";
}

function fmtDate(iso: string) {
  const d = new Date(iso);
  return d.toLocaleString("es-CL", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" });
}

// Recorre lo soltado con arrastrar y soltar (archivos y carpetas)
async function filesFromDrop(dt: DataTransfer): Promise<{ file: File; rel: string }[]> {
  const out: { file: File; rel: string }[] = [];
  type FsEntry = { isFile: boolean; isDirectory: boolean; name: string; fullPath: string };
  type FileEntry = FsEntry & { file: (ok: (f: File) => void, err: (e: unknown) => void) => void };
  type DirEntry = FsEntry & { createReader: () => { readEntries: (ok: (e: FsEntry[]) => void, err: (e: unknown) => void) => void } };
  const walk = async (entry: FsEntry, prefix: string): Promise<void> => {
    if (entry.isFile) {
      const f = await new Promise<File>((ok, err) => (entry as FileEntry).file(ok, err));
      out.push({ file: f, rel: prefix + entry.name });
    } else if (entry.isDirectory) {
      const reader = (entry as DirEntry).createReader();
      for (;;) {
        const batch = await new Promise<FsEntry[]>((ok, err) => reader.readEntries(ok, err));
        if (!batch.length) break;
        for (const e of batch) await walk(e, `${prefix}${entry.name}/`);
      }
    }
  };
  const entries = Array.from(dt.items)
    .map((i) => (i as DataTransferItem & { webkitGetAsEntry?: () => FsEntry | null }).webkitGetAsEntry?.())
    .filter(Boolean) as FsEntry[];
  if (!entries.length) return Array.from(dt.files).map((f) => ({ file: f, rel: f.name }));
  for (const e of entries) await walk(e, "");
  return out;
}

export default function FileManager({
  apiBase,
  rootLabel = "Servidor",
  extraActions,
  hint,
}: {
  apiBase: string; // p. ej. /api/minecraft/3
  rootLabel?: string;
  extraActions?: ReactNode;
  hint?: ReactNode;
}) {
  const [dir, setDir] = useState("");
  const [files, setFiles] = useState<Entry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const lastClicked = useRef<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [showTrash, setShowTrash] = useState(false);
  const [showVersions, setShowVersions] = useState(false);
  const [editor, setEditor] = useState<{ path: string; content: string; original: string; loading: boolean; error?: string; saving?: boolean } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const dirRef = useRef(dir);
  useEffect(() => { dirRef.current = dir; }, [dir]);

  const load = useCallback(
    async (d: string, keepSelection = false) => {
      setLoading(true);
      setError(null);
      try {
        const r = await api.get<{ files: Entry[] }>(`${apiBase}/fs/list`, { params: { dir: d } });
        setFiles(r.data.files);
        setDir(d);
        if (!keepSelection) setSelected(new Set());
      } catch (err) {
        setError(getApiError(err, "No se pudo abrir la carpeta"));
        if (d) setDir(d);
      } finally {
        setLoading(false);
      }
    },
    [apiBase],
  );

  useEffect(() => {
    setFilter("");
    void load("");
  }, [load]);

  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? files.filter((f) => f.name.toLowerCase().includes(q)) : files;
  }, [files, filter]);

  const selectedEntries = visible.filter((f) => selected.has(f.name));
  const selPaths = selectedEntries.map((f) => join(dir, f.name));

  const run = async (label: string, fn: () => Promise<string | void>, reload = true) => {
    setBusy(label);
    try {
      const msg = await fn();
      if (msg) toast.success(msg);
      if (reload) await load(dirRef.current);
    } catch (err) {
      toast.error(getApiError(err, `Error: ${label}`));
    } finally {
      setBusy(null);
    }
  };

  // ── Selección ──
  const clickRow = (e: React.MouseEvent, f: Entry) => {
    const next = new Set(e.ctrlKey || e.metaKey ? selected : []);
    if (e.shiftKey && lastClicked.current) {
      const names = visible.map((v) => v.name);
      const a = names.indexOf(lastClicked.current);
      const b = names.indexOf(f.name);
      if (a >= 0 && b >= 0) for (const n of names.slice(Math.min(a, b), Math.max(a, b) + 1)) next.add(n);
    } else if ((e.ctrlKey || e.metaKey) && selected.has(f.name)) {
      next.delete(f.name);
    } else {
      next.add(f.name);
    }
    lastClicked.current = f.name;
    setSelected(next);
  };
  const toggle = (name: string) => {
    const next = new Set(selected);
    if (next.has(name)) next.delete(name);
    else next.add(name);
    lastClicked.current = name;
    setSelected(next);
  };
  const allChecked = visible.length > 0 && visible.every((f) => selected.has(f.name));

  // ── Abrir ──
  const open = (f: Entry) => {
    const p = join(dir, f.name);
    if (f.isDir) return void load(p);
    void openEditor(p);
  };

  const openEditor = async (p: string) => {
    setEditor({ path: p, content: "", original: "", loading: true });
    try {
      const r = await api.get<{ content: string }>(`${apiBase}/fs/read`, { params: { path: p } });
      setEditor({ path: p, content: r.data.content, original: r.data.content, loading: false });
    } catch (err) {
      setEditor({ path: p, content: "", original: "", loading: false, error: getApiError(err, "No se pudo abrir") });
    }
  };

  const saveEditor = async () => {
    if (!editor || editor.loading || editor.error || editor.saving) return;
    setEditor({ ...editor, saving: true });
    try {
      await api.put(`${apiBase}/fs/write`, { path: editor.path, content: editor.content });
      setEditor((e) => (e ? { ...e, original: e.content, saving: false } : e));
      toast.success("Guardado");
      void load(dirRef.current, true);
    } catch (err) {
      setEditor((e) => (e ? { ...e, saving: false } : e));
      toast.error(getApiError(err, "No se pudo guardar"));
    }
  };
  // Ctrl+S siempre llama a la versión más reciente de saveEditor
  const saveRef = useRef(saveEditor);
  useEffect(() => { saveRef.current = saveEditor; });
  const editorOpen = editor !== null;

  const closeEditor = () => {
    if (editor && editor.content !== editor.original && !window.confirm("Hay cambios sin guardar. ¿Cerrar igual?")) return;
    setEditor(null);
  };

  useEffect(() => {
    if (!editorOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void saveRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editorOpen]);

  // ── Descargar ──
  const download = async (p: string) => {
    try {
      const r = await api.post<{ url: string }>(`${apiBase}/fs/download-link`, { path: p });
      const a = document.createElement("a");
      a.href = API_BASE + r.data.url;
      a.rel = "noopener";
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (err) {
      toast.error(getApiError(err, "No se pudo descargar"));
    }
  };

  // ── Acciones ──
  const newFolder = () =>
    setDialog({
      kind: "prompt", title: "Nueva carpeta", label: "Nombre", value: "", ok: "Crear",
      onOk: (v) => run("crear carpeta", async () => { await api.post(`${apiBase}/fs/mkdir`, { path: join(dir, v.trim()) }); return "Carpeta creada"; }),
    });

  const newFile = () =>
    setDialog({
      kind: "prompt", title: "Nuevo archivo", label: "Nombre (con extensión)", value: "", ok: "Crear",
      onOk: async (v) => {
        const p = join(dir, v.trim());
        if (files.some((f) => f.name === v.trim())) throw new Error("Ya existe un archivo con ese nombre");
        await run("crear archivo", async () => { await api.put(`${apiBase}/fs/write`, { path: p, content: "" }); });
        void openEditor(p);
      },
    });

  const renameOne = (f: Entry) =>
    setDialog({
      kind: "prompt", title: `Renombrar ${f.isDir ? "carpeta" : "archivo"}`, label: "Nuevo nombre", value: f.name, ok: "Renombrar",
      onOk: (v) => run("renombrar", async () => {
        if (v.trim() === f.name) return;
        await api.post(`${apiBase}/fs/rename`, { from: join(dir, f.name), to: join(dir, v.trim()) });
        return "Renombrado";
      }),
    });

  const moveSelected = (copy: boolean) =>
    setDialog({
      kind: "prompt",
      title: `${copy ? "Copiar" : "Mover"} ${selPaths.length} elemento(s)`,
      label: "Carpeta de destino (vacío = raíz del servidor)",
      value: dir,
      ok: copy ? "Copiar" : "Mover",
      onOk: (v) => run(copy ? "copiar" : "mover", async () => {
        const dest = v.trim().replace(/^\/+|\/+$/g, "");
        if (!copy && dest === dir) return;
        await api.post(`${apiBase}/fs/move`, { paths: selPaths, dest, copy });
        return copy ? "Copiado" : "Movido";
      }),
    });

  const deleteSelected = (paths = selPaths) =>
    setDialog({
      kind: "confirm", danger: true, title: "Eliminar",
      text: (paths.length === 1 ? `¿Eliminar "${paths[0]}"?` : `¿Eliminar ${paths.length} elementos?`)
        + " Va a la papelera: lo puedes recuperar durante 7 días.",
      ok: "Eliminar",
      onOk: () => run("eliminar", async () => {
        const r = await api.post<{ message: string }>(`${apiBase}/fs/delete`, { paths });
        return r.data.message;
      }),
    });

  const compressSelected = () => {
    const suggested = selectedEntries.length === 1 ? `${selectedEntries[0].name.replace(/\.[^.]+$/, "")}.zip` : "archivo.zip";
    setDialog({
      kind: "prompt", title: `Comprimir ${selPaths.length} elemento(s)`, label: "Nombre del .zip", value: suggested, ok: "Comprimir",
      onOk: (v) => run("comprimir", async () => {
        const r = await api.post<{ message: string }>(`${apiBase}/fs/compress`, { paths: selPaths, dest: join(dir, v.trim()) }, { timeout: 0 });
        return r.data.message;
      }),
    });
  };

  const extractOne = (f: Entry) =>
    setDialog({
      kind: "prompt", title: `Descomprimir ${f.name}`, label: "Carpeta de destino (vacío = raíz del servidor)",
      value: dir, ok: "Descomprimir",
      onOk: (v) => run("descomprimir", async () => {
        const r = await api.post<{ message: string }>(`${apiBase}/fs/extract`, { path: join(dir, f.name), dest: v.trim().replace(/^\/+|\/+$/g, "") }, { timeout: 0 });
        return r.data.message;
      }),
    });

  // ── Subidas ──
  const upload = async (items: { file: File; rel: string }[]) => {
    if (!items.length) return;
    const base = dirRef.current;
    const queue: UploadItem[] = items.map((it, i) => ({
      key: `${Date.now()}-${i}-${it.rel}`,
      name: it.rel,
      sent: 0,
      total: it.file.size,
      state: "queued",
      ctrl: new AbortController(),
    }));
    setUploads((u) => [...u.filter((x) => x.state === "uploading" || x.state === "queued"), ...queue]);
    const patch = (key: string, p: Partial<UploadItem>) => setUploads((u) => u.map((x) => (x.key === key ? { ...x, ...p } : x)));

    let next = 0;
    let ok = 0;
    const worker = async () => {
      while (next < items.length) {
        const i = next++;
        const it = items[i];
        const q = queue[i];
        if (q.ctrl.signal.aborted) continue;
        patch(q.key, { state: "uploading" });
        try {
          await uploadChunked(`${apiBase}/fs/upload`, it.file, {
            query: { path: join(base, it.rel) },
            signal: q.ctrl.signal,
            onProgress: (sent) => patch(q.key, { sent }),
          });
          patch(q.key, { state: "done", sent: it.file.size });
          ok++;
        } catch (err) {
          if (q.ctrl.signal.aborted) patch(q.key, { state: "canceled" });
          else patch(q.key, { state: "error", error: getApiError(err, "Falló") });
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(3, items.length) }, worker));
    if (ok) toast.success(ok === 1 ? "Archivo subido" : `${ok} archivos subidos`);
    if (dirRef.current === base) void load(base, true);
  };

  const onPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const list = Array.from(e.target.files ?? []).map((f) => ({
      file: f,
      rel: (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name,
    }));
    e.target.value = "";
    void upload(list);
  };

  const onDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    try {
      void upload(await filesFromDrop(e.dataTransfer));
    } catch {
      toast.error("No se pudieron leer los archivos soltados");
    }
  };

  const activeUploads = uploads.filter((u) => u.state === "uploading" || u.state === "queued");
  const crumbs = dir ? dir.split("/") : [];
  const single = selectedEntries.length === 1 ? selectedEntries[0] : null;

  return (
    <div className="fm">
      {hint && <div className="fm-hint">{hint}</div>}

      <div className="fm-toolbar">
        <nav className="fm-crumbs" aria-label="Ruta">
          <button className="fm-crumb" onClick={() => load("")}>🏠 {rootLabel}</button>
          {crumbs.map((c, i) => (
            <span key={i} className="fm-crumb-wrap">
              <span className="fm-crumb-sep">/</span>
              <button className="fm-crumb" onClick={() => load(crumbs.slice(0, i + 1).join("/"))}>{c}</button>
            </span>
          ))}
        </nav>
        <input className="fm-search" placeholder="Buscar en esta carpeta…" value={filter} onChange={(e) => setFilter(e.target.value)} />
      </div>

      <div className="fm-actions">
        <button className="mc-btn mc-btn--ghost mc-btn--sm" onClick={() => load(parentOf(dir))} disabled={!dir || loading}>↑ Atrás</button>
        <button className="mc-btn mc-btn--ghost mc-btn--sm" onClick={() => load(dir, true)} disabled={loading}>↻ Actualizar</button>
        <button className="mc-btn mc-btn--ghost mc-btn--sm" onClick={() => setShowTrash(true)}>🗑 Papelera</button>
        <span className="fm-sep" />
        <button className="mc-btn mc-btn--ghost mc-btn--sm" onClick={newFolder}>＋ Carpeta</button>
        <button className="mc-btn mc-btn--ghost mc-btn--sm" onClick={newFile}>＋ Archivo</button>
        <button className="mc-btn mc-btn--primary mc-btn--sm" onClick={() => fileInput.current?.click()}>⬆ Subir archivos</button>
        <button className="mc-btn mc-btn--ghost mc-btn--sm" onClick={() => folderInput.current?.click()}>📂 Subir carpeta</button>
        {extraActions}
        <input ref={fileInput} type="file" multiple hidden onChange={onPick} />
        <input
          ref={(el) => {
            folderInput.current = el;
            if (el) { el.setAttribute("webkitdirectory", ""); el.setAttribute("directory", ""); }
          }}
          type="file"
          hidden
          onChange={onPick}
        />
      </div>

      {selectedEntries.length > 0 && (
        <div className="fm-selbar">
          <span className="fm-selcount">{selectedEntries.length} seleccionado(s)</span>
          {single && <button className="mc-btn mc-btn--ghost mc-btn--sm" onClick={() => renameOne(single)}>✎ Renombrar</button>}
          {single && !single.isDir && ARCHIVE_RE.test(single.name) && (
            <button className="mc-btn mc-btn--ghost mc-btn--sm" onClick={() => extractOne(single)}>📦 Descomprimir</button>
          )}
          {single && <button className="mc-btn mc-btn--ghost mc-btn--sm" onClick={() => download(join(dir, single.name))}>⬇ Descargar</button>}
          <button className="mc-btn mc-btn--ghost mc-btn--sm" onClick={compressSelected}>🗜️ Comprimir</button>
          <button className="mc-btn mc-btn--ghost mc-btn--sm" onClick={() => moveSelected(false)}>➜ Mover</button>
          <button className="mc-btn mc-btn--ghost mc-btn--sm" onClick={() => moveSelected(true)}>⧉ Copiar</button>
          <button className="mc-btn mc-btn--danger mc-btn--sm" onClick={() => deleteSelected()}>🗑 Eliminar</button>
          <button className="fm-link" onClick={() => setSelected(new Set())}>Quitar selección</button>
        </div>
      )}

      {busy && <div className="fm-busy">⏳ {busy[0].toUpperCase() + busy.slice(1)}…</div>}
      {error && <div className="mcd-files-error">{error}</div>}

      <div
        className={`fm-list${dragOver ? " fm-list--drag" : ""}`}
        onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDragOver(true); } }}
        onDragLeave={(e) => { if (e.currentTarget === e.target) setDragOver(false); }}
        onDrop={onDrop}
      >
        <div className="fm-row fm-row--head">
          <input type="checkbox" checked={allChecked} onChange={() => setSelected(allChecked ? new Set() : new Set(visible.map((f) => f.name)))} aria-label="Seleccionar todo" />
          <span>Nombre</span>
          <span className="fm-col-size">Tamaño</span>
          <span className="fm-col-date">Modificado</span>
          <span />
        </div>

        {loading && files.length === 0 &&
          [1, 2, 3, 4].map((i) => (
            <div key={i} className="fm-row">
              <span />
              <div className="skeleton" style={{ height: 14, borderRadius: 4 }} />
              <span />
              <span />
              <span />
            </div>
          ))}

        {!loading && visible.length === 0 && (
          <div className="fm-empty">{filter ? "Nada coincide con la búsqueda" : "Carpeta vacía — arrastra archivos aquí para subirlos"}</div>
        )}

        {visible.map((f) => {
          const p = join(dir, f.name);
          const sel = selected.has(f.name);
          return (
            <div
              key={f.name}
              className={`fm-row${sel ? " fm-row--sel" : ""}${f.isDir ? " fm-row--dir" : ""}`}
              onClick={(e) => clickRow(e, f)}
              onDoubleClick={() => open(f)}
            >
              <input type="checkbox" checked={sel} onClick={(e) => e.stopPropagation()} onChange={() => toggle(f.name)} aria-label={`Seleccionar ${f.name}`} />
              <button className="fm-name" onClick={(e) => { e.stopPropagation(); open(f); }} title={f.isDir ? "Abrir carpeta" : "Abrir / editar"}>
                <span className="fm-icon">{iconFor(f)}</span>
                <span className="fm-name-text">{f.name}</span>
              </button>
              <span className="fm-col-size">{f.isDir ? "—" : fmtBytes(f.size)}</span>
              <span className="fm-col-date">{fmtDate(f.modified)}</span>
              <span className="fm-row-actions" onClick={(e) => e.stopPropagation()}>
                {!f.isDir && ARCHIVE_RE.test(f.name) && (
                  <button className="fm-icon-btn" title="Descomprimir" onClick={() => extractOne(f)}>📦</button>
                )}
                <button className="fm-icon-btn" title={f.isDir ? "Descargar como .zip" : "Descargar"} onClick={() => download(p)}>⬇</button>
                <button className="fm-icon-btn" title="Renombrar" onClick={() => renameOne(f)}>✎</button>
                <button className="fm-icon-btn fm-icon-btn--danger" title="Eliminar" onClick={() => deleteSelected([p])}>🗑</button>
              </span>
            </div>
          );
        })}
        {dragOver && <div className="fm-drop">Suelta para subir a /{dir}</div>}
      </div>

      <div className="fm-footer">
        {files.length} elementos · doble clic o clic en el nombre para abrir · arrastra archivos o carpetas para subirlos
      </div>

      {uploads.length > 0 && (
        <div className="fm-uploads">
          <div className="fm-uploads-head">
            <b>{activeUploads.length ? `Subiendo ${activeUploads.length} archivo(s)…` : "Subidas terminadas"}</b>
            {!activeUploads.length && <button className="fm-link" onClick={() => setUploads([])}>Cerrar</button>}
          </div>
          {uploads.slice(-50).map((u) => (
            <div key={u.key} className={`fm-up fm-up--${u.state}`}>
              <div className="fm-up-top">
                <span className="fm-up-name" title={u.name}>{u.name}</span>
                <span className="fm-up-state">
                  {u.state === "uploading" && `${u.total ? Math.floor((u.sent / u.total) * 100) : 100}% · ${fmtBytes(u.sent)} / ${fmtBytes(u.total)}`}
                  {u.state === "queued" && "En cola"}
                  {u.state === "done" && "✓ Listo"}
                  {u.state === "canceled" && "Cancelado"}
                  {u.state === "error" && `✕ ${u.error}`}
                </span>
                {(u.state === "uploading" || u.state === "queued") && (
                  <button className="fm-link" onClick={() => u.ctrl.abort()}>Cancelar</button>
                )}
              </div>
              <div className="fm-bar"><div style={{ width: `${u.total ? (u.sent / u.total) * 100 : 100}%` }} /></div>
            </div>
          ))}
        </div>
      )}

      {editor &&
        createPortal(
          <div className="fm-modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && closeEditor()}>
            <div className="fm-editor" role="dialog" aria-label={`Editar ${editor.path}`}>
              <div className="fm-editor-head">
                <div>
                  <div className="fm-editor-title">{editor.path.split("/").pop()}</div>
                  <div className="fm-editor-path">/{editor.path}</div>
                </div>
                <div className="fm-editor-btns">
                  <span className="fm-editor-status">
                    {editor.saving ? "Guardando…" : editor.content !== editor.original ? "● Sin guardar" : editor.loading ? "" : "Sin cambios"}
                  </span>
                  {!editor.error && !editor.loading && (
                    <button className="mc-btn mc-btn--primary mc-btn--sm" onClick={saveEditor} disabled={editor.saving || editor.content === editor.original}>
                      Guardar (Ctrl+S)
                    </button>
                  )}
                  {!editor.error && !editor.loading && (
                    <button className={`mc-btn mc-btn--sm ${showVersions ? "mc-btn--primary" : "mc-btn--ghost"}`} aria-pressed={showVersions}
                      onClick={() => setShowVersions((v) => !v)}>🕘 Versiones</button>
                  )}
                  <button className="mc-btn mc-btn--ghost mc-btn--sm" onClick={() => download(editor.path)} aria-label="Descargar">⬇</button>
                  <button className="mc-btn mc-btn--ghost mc-btn--sm" onClick={closeEditor}>✕ Cerrar</button>
                </div>
              </div>
              {editor.loading && <div className="fm-empty">Cargando…</div>}
              {editor.error && (
                <div className="fm-empty">
                  {editor.error}
                  <div style={{ marginTop: 12 }}>
                    <button className="mc-btn mc-btn--primary mc-btn--sm" onClick={() => download(editor.path)}>⬇ Descargar archivo</button>
                  </div>
                </div>
              )}
              {!editor.loading && !editor.error && (
                <div className="fx-editor-body">
                <textarea
                  className="fm-editor-text"
                  value={editor.content}
                  spellCheck={false}
                  autoFocus
                  onChange={(e) => setEditor({ ...editor, content: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === "Tab") {
                      e.preventDefault();
                      const t = e.currentTarget;
                      const { selectionStart: a, selectionEnd: b } = t;
                      const v = t.value.slice(0, a) + "  " + t.value.slice(b);
                      setEditor({ ...editor, content: v });
                      requestAnimationFrame(() => t.setSelectionRange(a + 2, a + 2));
                    }
                  }}
                />
                {showVersions && (
                  <VersionsPanel key={editor.path} apiBase={apiBase} path={editor.path} current={editor.content}
                    onRestored={(c) => setEditor({ ...editor, content: c, original: c })}
                    onLoadIntoEditor={(c) => setEditor({ ...editor, content: c })} />
                )}
                </div>
              )}
              {!editor.loading && !editor.error && (
                <div className="fm-editor-foot">{editor.content.split("\n").length} líneas · {fmtBytes(new Blob([editor.content]).size)}</div>
              )}
            </div>
          </div>,
          document.body,
        )}

      {dialog && <FmDialog dialog={dialog} onClose={() => setDialog(null)} />}
      {showTrash && <TrashModal apiBase={apiBase} onClose={() => setShowTrash(false)} onRestored={() => load(dir, true)} />}
    </div>
  );
}

function FmDialog({ dialog, onClose }: { dialog: Dialog; onClose: () => void }) {
  const [value, setValue] = useState(dialog.kind === "prompt" ? dialog.value : "");
  const [err, setErr] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (dialog.kind === "prompt" && !value.trim() && !dialog.label.includes("vacío")) return setErr("Escribe un nombre");
    setWorking(true);
    try {
      if (dialog.kind === "prompt") await dialog.onOk(value);
      else await dialog.onOk();
      onClose();
    } catch (ex) {
      setErr(getApiError(ex, "Error"));
      setWorking(false);
    }
  };
  return createPortal(
    <div className="fm-modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="fm-dialog" onSubmit={submit} onKeyDown={(e) => e.key === "Escape" && onClose()}>
        <h3>{dialog.title}</h3>
        {dialog.kind === "confirm" ? (
          <p>{dialog.text}</p>
        ) : (
          <label>
            {dialog.label}
            <input
              autoFocus
              value={value}
              onChange={(e) => { setValue(e.target.value); setErr(null); }}
              onFocus={(e) => {
                const dot = e.target.value.lastIndexOf(".");
                e.target.setSelectionRange(0, dot > 0 ? dot : e.target.value.length);
              }}
            />
          </label>
        )}
        {err && <div className="mcd-files-error">{err}</div>}
        <div className="fm-dialog-btns">
          <button type="button" className="mc-btn mc-btn--ghost mc-btn--sm" onClick={onClose}>Cancelar</button>
          <button type="submit" className={`mc-btn mc-btn--sm ${dialog.kind === "confirm" && dialog.danger ? "mc-btn--danger" : "mc-btn--primary"}`} disabled={working}>
            {working ? "…" : dialog.ok}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
