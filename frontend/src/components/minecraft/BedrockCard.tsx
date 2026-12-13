// =========================================================
// BEDROCK — Deja entrar a jugadores de celular, consola y
// Windows (Bedrock) con Geyser + Floodgate, sin cuenta de Java.
// =========================================================

import { useCallback, useEffect, useState } from "react";
import { api, getApiError } from "../../services/api";
import { toast } from "../Toast";

interface Status { supported: boolean; enabled: boolean; port: number | null; floodgate: boolean; note?: string }

export default function BedrockCard({ instanceId, running, onChanged }: {
  instanceId: number; running: boolean; onChanged?: () => void;
}) {
  const url = `/api/minecraft/${instanceId}/bedrock`;
  const [st, setSt] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [notes, setNotes] = useState<string[]>([]);

  const load = useCallback(async () => {
    try { setSt((await api.get<Status>(url)).data); } catch { setSt(null); }
  }, [url]);
  useEffect(() => { void load(); }, [load]);

  if (!st) return null;

  const enable = async () => {
    setBusy(true);
    try {
      const { data } = await api.post<{ installed: string[]; notes: string[]; status: Status }>(url);
      setSt(data.status);
      setNotes(data.notes);
      toast.success(`Bedrock activado: ${data.installed.join(", ")}`);
      onChanged?.();
    } catch (err) {
      toast.error(getApiError(err, "No se pudo activar Bedrock"));
    } finally { setBusy(false); }
  };

  const disable = async () => {
    if (!confirm("¿Quitar Geyser y Floodgate? Los jugadores de Bedrock ya no podrán entrar.")) return;
    setBusy(true);
    try {
      await api.delete(url);
      setNotes([]);
      await load();
      toast.success("Bedrock desactivado");
      onChanged?.();
    } catch (err) {
      toast.error(getApiError(err, "No se pudo desactivar"));
    } finally { setBusy(false); }
  };

  return (
    <div className="mcd-section bedrock-card">
      <div className="bedrock-head">
        <div>
          <span className="bedrock-title">Jugadores de Bedrock</span>
          <span className="bedrock-sub">Celular, consolas y Minecraft para Windows, con Geyser{st.floodgate ? " + Floodgate" : ""}.</span>
        </div>
        {st.supported && (st.enabled ? (
          <button className="mc-btn mc-btn--sm mc-btn--ghost" onClick={disable} disabled={busy}>
            {busy ? "Quitando…" : "Desactivar"}
          </button>
        ) : (
          <button className="mc-btn mc-btn--sm mc-btn--success" onClick={enable} disabled={busy}>
            {busy ? "Instalando…" : "Activar"}
          </button>
        ))}
      </div>
      {!st.supported && <p className="bedrock-note">{st.note}</p>}
      {st.enabled && (
        <ul className="bedrock-info">
          <li>Entran con la misma dirección, puerto <b>{st.port}</b>.</li>
          <li>Bedrock usa <b>UDP</b>: en el router abre el puerto {st.port} también en UDP (no solo TCP).</li>
          {st.floodgate && <li>Con Floodgate no necesitan cuenta de Java; sus nombres empiezan con un punto.</li>}
          {running && <li className="bedrock-warn">Reinicia el servidor para que tome los cambios.</li>}
        </ul>
      )}
      {notes.map((n) => <p key={n} className="bedrock-note">{n}</p>)}
    </div>
  );
}
