// =========================================================
// SUBIR UN MUNDO DE MINECRAFT (.zip / .tar.gz / .rar)
// 1) se sube por partes  2) el servidor lo descomprime, busca
// el level.dat y lo deja como mundo activo (en segundo plano)
// =========================================================

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api, getApiError } from "../../services/api";
import { fmtBytes, uploadChunked } from "../../services/upload";
import { toast } from "../Toast";
import { useBackupDefault } from "./stability/useBackupDefault";

type Job = { running: boolean; ok?: boolean; message: string };

export default function WorldImportButton({
  instanceId,
  running,
  currentWorld,
  onDone,
}: {
  instanceId: number;
  running: boolean;
  currentWorld?: string;
  onDone?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState(currentWorld || "world");
  // null = sin tocar: se usa el ajuste "Backup antes de cambios"
  const backupDefault = useBackupDefault(instanceId);
  const [backupPick, setBackup] = useState<boolean | null>(null);
  const backup = backupPick ?? backupDefault;
  const [phase, setPhase] = useState<"idle" | "upload" | "import" | "done" | "error">("idle");
  const [sent, setSent] = useState(0);
  const [msg, setMsg] = useState("");
  const ctrl = useRef<AbortController | null>(null);
  const poll = useRef<number | null>(null);

  useEffect(() => () => { if (poll.current) window.clearInterval(poll.current); ctrl.current?.abort(); }, []);

  const reset = () => {
    setFile(null);
    setPhase("idle");
    setSent(0);
    setMsg("");
    setName(currentWorld || "world");
  };

  const start = async () => {
    if (!file) return;
    setPhase("upload");
    setMsg("");
    ctrl.current = new AbortController();
    try {
      const up = await uploadChunked<{ staged?: string }>(`/api/minecraft/${instanceId}/world/upload`, file, {
        signal: ctrl.current.signal,
        onProgress: (s) => setSent(s),
      });
      setPhase("import");
      await api.post(`/api/minecraft/${instanceId}/world/import`, { upload: up.staged, worldName: name.trim() || "world", backup });
      poll.current = window.setInterval(async () => {
        try {
          const r = await api.get<{ job: Job | null }>(`/api/minecraft/${instanceId}/world/import`);
          const j = r.data.job;
          if (!j || j.running) return;
          if (poll.current) window.clearInterval(poll.current);
          poll.current = null;
          setMsg(j.message);
          setPhase(j.ok ? "done" : "error");
          if (j.ok) {
            toast.success("Mundo cargado");
            onDone?.();
          }
        } catch { /* reintenta en el próximo ciclo */ }
      }, 1500);
    } catch (err) {
      setPhase("error");
      setMsg(ctrl.current?.signal.aborted ? "Subida cancelada" : getApiError(err, "No se pudo subir el mundo"));
    }
  };

  const close = () => {
    if (phase === "upload" && !window.confirm("¿Cancelar la subida?")) return;
    ctrl.current?.abort();
    setOpen(false);
    reset();
  };

  const pct = file?.size ? Math.floor((sent / file.size) * 100) : 0;

  return (
    <>
      <button className="mc-btn mc-btn--warning mc-btn--sm" onClick={() => setOpen(true)}>🌍 Subir mundo</button>
      {open &&
        createPortal(
          <div className="fm-modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && phase !== "upload" && phase !== "import" && close()}>
            <div className="fm-dialog" style={{ width: "min(500px, 100%)" }}>
              <h3>Subir un mundo</h3>
              {running && phase === "idle" && (
                <div className="mcd-files-error">Apaga el servidor antes de cambiar el mundo.</div>
              )}
              {phase === "idle" && (
                <>
                  <p>
                    Sube la carpeta del mundo comprimida (<b>.zip</b>, .tar.gz o .rar). Sirve el mundo de un jugador
                    (<code>.minecraft/saves/MiMundo</code>), el de otro servidor o un mapa descargado. Da igual si viene
                    dentro de otras carpetas: el panel busca el <code>level.dat</code>.
                  </p>
                  <label>
                    Archivo
                    <input type="file" accept=".zip,.tar.gz,.tgz,.tar,.rar,.7z" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
                  </label>
                  <label>
                    Nombre del mundo en el servidor
                    <input value={name} onChange={(e) => setName(e.target.value)} placeholder="world" />
                  </label>
                  <label style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                    <input type="checkbox" checked={backup} onChange={(e) => setBackup(e.target.checked)} style={{ width: 16, height: 16 }} />
                    Hacer backup del mundo actual antes de reemplazarlo
                  </label>
                  {file && <p style={{ fontSize: 13 }}>{file.name} · {fmtBytes(file.size)}</p>}
                </>
              )}
              {phase === "upload" && (
                <div className="fm-up">
                  <div className="fm-up-top">
                    <span className="fm-up-name">Subiendo {file?.name}</span>
                    <span className="fm-up-state">{pct}% · {fmtBytes(sent)} / {fmtBytes(file?.size ?? 0)}</span>
                  </div>
                  <div className="fm-bar"><div style={{ width: `${pct}%` }} /></div>
                </div>
              )}
              {phase === "import" && <p>⏳ Descomprimiendo e instalando el mundo… (los mundos grandes pueden tardar un par de minutos)</p>}
              {phase === "done" && <p style={{ color: "var(--color-green)" }}>✓ {msg}</p>}
              {phase === "error" && <div className="mcd-files-error">{msg}</div>}
              <div className="fm-dialog-btns">
                {phase === "idle" && (
                  <>
                    <button className="mc-btn mc-btn--ghost mc-btn--sm" onClick={close}>Cancelar</button>
                    <button className="mc-btn mc-btn--primary mc-btn--sm" onClick={start} disabled={!file || running || !name.trim()}>Subir mundo</button>
                  </>
                )}
                {phase === "upload" && <button className="mc-btn mc-btn--ghost mc-btn--sm" onClick={close}>Cancelar</button>}
                {(phase === "done" || phase === "error") && (
                  <>
                    {phase === "error" && <button className="mc-btn mc-btn--ghost mc-btn--sm" onClick={reset}>Reintentar</button>}
                    <button className="mc-btn mc-btn--primary mc-btn--sm" onClick={close}>Cerrar</button>
                  </>
                )}
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
