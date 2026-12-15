// =========================================================
// Enrutador por dominio — un solo puerto abierto para todos
// los servidores de Minecraft Java (solo admin)
// =========================================================

import { useCallback, useEffect, useState } from "react";
import { api, getApiError } from "../../services/api";
import { toast } from "../Toast";

interface Status {
  enabled: boolean; port: number; listening: boolean
  routed: number; rejected: number; dnsErrors: string[]
}

export default function RouterCard() {
  const [st, setSt] = useState<Status | null>(null);
  const [port, setPort] = useState("25565");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const { data } = await api.get<Status>("/api/minecraft/router");
      setSt(data); setPort(String(data.port));
    } catch { setSt(null); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (!st) return null;

  const save = async (enabled: boolean) => {
    setBusy(true);
    try {
      const { data } = await api.put<Status>("/api/minecraft/router", { enabled, port: Number(port) });
      setSt(data);
      if (data.dnsErrors.length) toast.error(`Algunos dominios no se actualizaron: ${data.dnsErrors.join(" · ")}`);
      else toast.success(enabled ? `Enrutador activo en el puerto ${data.port}` : "Enrutador desactivado");
    } catch (err) {
      toast.error(getApiError(err, "No se pudo cambiar el enrutador"));
    } finally { setBusy(false); }
  };

  return (
    <div className="card mc-router-card">
      <button type="button" className="mc-router-head" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <span className={`mc-router-dot ${st.enabled && st.listening ? "on" : ""}`} aria-hidden="true" />
        <span className="mc-router-title">Enrutador por dominio</span>
        <span className="mc-router-sub">
          {st.enabled
            ? st.listening ? `Activo en el puerto ${st.port} · ${st.routed} conexiones` : `No pudo escuchar en ${st.port}`
            : "Desactivado: cada servidor usa su propio puerto"}
        </span>
        <span className="mc-router-chevron" aria-hidden="true">{open ? "▴" : "▾"}</span>
      </button>

      {open && (
        <div className="mc-router-body">
          <p>
            Con el enrutador abres <b>un solo puerto</b> en el router de tu casa y cada jugador llega al servidor
            correcto según el dominio que escribe (por ejemplo <code>parkour2.quesitohosting.shop</code>). Los
            servidores siguen en sus puertos internos; si uno está apagado, el jugador ve un mensaje claro.
          </p>
          <ul>
            <li>Solo sirve para servidores con <b>dominio publicado</b> (pestaña Red y Dominio).</li>
            <li>El puerto del enrutador no puede ser el de un servidor: si eliges 25565, cámbiale el puerto al servidor que lo usa.</li>
            <li>Los servidores verán a todos los jugadores con la IP 127.0.0.1 (los baneos por nombre siguen funcionando, los de IP no).</li>
          </ul>
          <div className="mc-router-actions">
            <label>
              Puerto
              <input className="input" inputMode="numeric" value={port}
                onChange={(e) => setPort(e.target.value.replace(/\D/g, "").slice(0, 5))} />
            </label>
            {st.enabled ? (
              <>
                <button className="btn btn-ghost" disabled={busy || Number(port) === st.port} onClick={() => save(true)}>Cambiar puerto</button>
                <button className="btn btn-danger" disabled={busy} onClick={() => save(false)}>Desactivar</button>
              </>
            ) : (
              <button className="btn btn-primary" disabled={busy || !port} onClick={() => save(true)}>
                {busy ? "Activando…" : "Activar"}
              </button>
            )}
          </div>
          {st.enabled && st.rejected > 0 && (
            <p className="mc-router-note">{st.rejected} conexiones rechazadas (dominio desconocido, servidor apagado o tráfico que no es Minecraft).</p>
          )}
        </div>
      )}
    </div>
  );
}
