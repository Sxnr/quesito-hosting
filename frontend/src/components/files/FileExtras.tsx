// =========================================================
// Papelera (7 días) e historial de versiones del gestor de archivos
// =========================================================

import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { api, getApiError } from "../../services/api";
import { toast } from "../Toast";

interface TrashItem { id: string; path: string; name: string; isDir: boolean; size: number; deletedAt: string; by: string | null; expiresAt: string }
interface Version { id: string; at: string; size: number }

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

function fmtWhen(iso: string): string {
  return new Date(iso).toLocaleString("es-CL", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

function daysLeft(iso: string, now: number): string {
  const d = Math.ceil((new Date(iso).getTime() - now) / 86400_000);
  return d <= 1 ? "se borra hoy" : `quedan ${d} días`;
}

// ── Papelera ───────────────────────────────────────────────
export function TrashModal({ apiBase, onClose, onRestored }: { apiBase: string; onClose: () => void; onRestored: () => void }) {
  const [items, setItems] = useState<TrashItem[] | null>(null);
  const [days, setDays] = useState(7);
  const [busy, setBusy] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async () => {
    try {
      const r = await api.get<{ items: TrashItem[]; days: number }>(`${apiBase}/fs/trash`);
      setItems(r.data.items); setDays(r.data.days); setNow(Date.now());
    } catch (e) { toast.error(getApiError(e, "No se pudo abrir la papelera")); setItems([]); }
  }, [apiBase]);
  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const restore = async (it: TrashItem) => {
    setBusy(it.id);
    try {
      const r = await api.post<{ message: string }>(`${apiBase}/fs/trash/restore`, { id: it.id });
      toast.success(r.data.message); onRestored(); await load();
    } catch (e) { toast.error(getApiError(e, "No se pudo restaurar")); }
    finally { setBusy(null); }
  };

  const purge = async (ids?: string[]) => {
    const text = ids ? "¿Borrar para siempre? Esto sí no se puede deshacer." : "¿Vaciar la papelera? Todo se borra para siempre.";
    if (!window.confirm(text)) return;
    setBusy(ids?.[0] ?? "all");
    try {
      const r = await api.post<{ message: string }>(`${apiBase}/fs/trash/purge`, ids ? { ids } : { all: true });
      toast.success(r.data.message); await load();
    } catch (e) { toast.error(getApiError(e, "No se pudo borrar")); }
    finally { setBusy(null); }
  };

  const total = (items ?? []).reduce((n, i) => n + i.size, 0);

  return createPortal(
    <div className="fm-modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="fm-dialog fx-trash" role="dialog" aria-modal="true" aria-label="Papelera">
        <div className="fx-head">
          <div>
            <h3>🗑 Papelera</h3>
            <p>Lo que borras queda aquí {days} días. Después se borra solo.</p>
          </div>
          <button className="mc-btn mc-btn--ghost mc-btn--sm" onClick={onClose} aria-label="Cerrar">✕</button>
        </div>
        {items === null ? <div className="fm-empty">Cargando…</div> : items.length === 0 ? (
          <div className="fm-empty">La papelera está vacía.</div>
        ) : (
          <>
            <ul className="fx-list">
              {items.map((it) => (
                <li key={it.id}>
                  <span className="fx-ico" aria-hidden>{it.isDir ? "📁" : "📄"}</span>
                  <span className="fx-main">
                    <strong title={it.path}>{it.name}</strong>
                    <small>/{it.path} · {fmtBytes(it.size)} · {fmtWhen(it.deletedAt)}{it.by ? ` por ${it.by}` : ""} · {daysLeft(it.expiresAt, now)}</small>
                  </span>
                  <span className="fx-btns">
                    <button className="mc-btn mc-btn--primary mc-btn--sm" disabled={!!busy} onClick={() => restore(it)}>↩ Restaurar</button>
                    <button className="mc-btn mc-btn--ghost mc-btn--sm fm-icon-btn--danger" disabled={!!busy} onClick={() => purge([it.id])}
                      aria-label={`Borrar ${it.name} para siempre`} title="Borrar para siempre">✕</button>
                  </span>
                </li>
              ))}
            </ul>
            <div className="fm-dialog-btns fx-foot">
              <span>{items.length} elemento{items.length === 1 ? "" : "s"} · {fmtBytes(total)}</span>
              <button className="mc-btn mc-btn--danger mc-btn--sm" disabled={!!busy} onClick={() => purge()}>Vaciar papelera</button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}

// ── Diferencias línea por línea (LCS) ──────────────────────
type DiffLine = { kind: "same" | "add" | "del"; text: string };

function lineDiff(a: string, b: string): DiffLine[] {
  const x = a.split("\n"); const y = b.split("\n");
  // Archivos enormes: sin diff detallado
  if (x.length * y.length > 4_000_000) return [{ kind: "del", text: "(archivo muy grande para comparar)" }];
  const n = x.length; const m = y.length;
  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
    dp[i][j] = x[i] === y[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  }
  const out: DiffLine[] = [];
  let i = 0; let j = 0;
  while (i < n && j < m) {
    if (x[i] === y[j]) { out.push({ kind: "same", text: x[i] }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) out.push({ kind: "del", text: x[i++] });
    else out.push({ kind: "add", text: y[j++] });
  }
  while (i < n) out.push({ kind: "del", text: x[i++] });
  while (j < m) out.push({ kind: "add", text: y[j++] });
  return out;
}

/** Deja solo los cambios con 2 líneas de contexto */
function folded(diff: DiffLine[]): (DiffLine | { kind: "gap"; text: string })[] {
  const keep = new Set<number>();
  diff.forEach((d, i) => { if (d.kind !== "same") for (let k = i - 2; k <= i + 2; k++) keep.add(k); });
  const out: (DiffLine | { kind: "gap"; text: string })[] = [];
  let skipped = 0;
  diff.forEach((d, i) => {
    if (keep.has(i)) {
      if (skipped) { out.push({ kind: "gap", text: `··· ${skipped} línea${skipped === 1 ? "" : "s"} igual${skipped === 1 ? "" : "es"} ···` }); skipped = 0; }
      out.push(d);
    } else skipped++;
  });
  if (skipped) out.push({ kind: "gap", text: `··· ${skipped} línea${skipped === 1 ? "" : "s"} igual${skipped === 1 ? "" : "es"} ···` });
  return out;
}

// ── Historial de versiones (dentro del editor) ─────────────
export function VersionsPanel({ apiBase, path, current, onRestored, onLoadIntoEditor }: {
  apiBase: string; path: string; current: string;
  onRestored: (content: string) => void; onLoadIntoEditor: (content: string) => void;
}) {
  const [versions, setVersions] = useState<Version[] | null>(null);
  const [picked, setPicked] = useState<{ id: string; content: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { const r = await api.get<{ versions: Version[] }>(`${apiBase}/fs/versions`, { params: { path } }); setVersions(r.data.versions); }
    catch { setVersions([]); }
  }, [apiBase, path]);
  useEffect(() => { load(); }, [load]);

  const pick = async (v: Version) => {
    try {
      const r = await api.get<{ content: string }>(`${apiBase}/fs/version`, { params: { path, v: v.id } });
      setPicked({ id: v.id, content: r.data.content });
    } catch (e) { toast.error(getApiError(e, "No se pudo leer esa versión")); }
  };

  const restore = async () => {
    if (!picked) return;
    if (!window.confirm("¿Volver a esta versión? Lo que hay ahora queda guardado en el historial.")) return;
    setBusy(true);
    try {
      const r = await api.post<{ message: string }>(`${apiBase}/fs/versions/restore`, { path, v: picked.id });
      toast.success(r.data.message); onRestored(picked.content); setPicked(null); await load();
    } catch (e) { toast.error(getApiError(e, "No se pudo restaurar")); }
    finally { setBusy(false); }
  };

  const diff = useMemo(() => (picked ? folded(lineDiff(picked.content, current)) : []), [picked, current]);
  const changes = useMemo(() => diff.filter((d) => d.kind === "add" || d.kind === "del").length, [diff]);

  return (
    <aside className="fx-versions" aria-label="Historial de versiones">
      <div className="fx-vhead">
        <strong>Versiones anteriores</strong>
        <small>Se guarda una cada vez que guardas (las últimas 25).</small>
      </div>
      {versions === null ? <div className="fm-empty">Cargando…</div> : versions.length === 0 ? (
        <div className="fm-empty">Todavía no hay versiones: aparecen al guardar cambios.</div>
      ) : !picked ? (
        <ul className="fx-vlist">
          {versions.map((v, i) => (
            <li key={v.id}>
              <button onClick={() => pick(v)}>
                <span>{fmtWhen(v.at)}</span>
                <small>{i === 0 ? "la anterior a la actual" : `${fmtBytes(v.size)}`}</small>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="fx-diff-wrap">
          <div className="fx-diff-bar">
            <button className="fm-link" onClick={() => setPicked(null)}>← Versiones</button>
            <span>{fmtWhen(new Date(Number(picked.id)).toISOString())} → ahora · <b className="fx-del">− antes</b> <b className="fx-add">+ ahora</b> · {changes ? `${changes} línea${changes === 1 ? "" : "s"} distinta${changes === 1 ? "" : "s"}` : "sin diferencias"}</span>
          </div>
          <pre className="fx-diff">
            {diff.map((d, i) => (
              <div key={i} className={`fx-d fx-d--${d.kind}`}>
                <span aria-hidden>{d.kind === "add" ? "+" : d.kind === "del" ? "−" : " "}</span>{d.text || " "}
              </div>
            ))}
          </pre>
          <div className="fx-diff-btns">
            <button className="mc-btn mc-btn--ghost mc-btn--sm" onClick={() => onLoadIntoEditor(picked.content)}>Copiar al editor</button>
            <button className="mc-btn mc-btn--primary mc-btn--sm" disabled={busy} onClick={restore}>↩ Volver a esta versión</button>
          </div>
        </div>
      )}
    </aside>
  );
}
