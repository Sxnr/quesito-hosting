// =========================================================
// Mapa del mundo en 3D (BlueMap) dentro del panel.
// El mapa no abre ningún puerto: lo sirve el panel con una
// sesión propia (cookie) que solo vale para este servidor.
// =========================================================

import { useCallback, useEffect, useState } from "react";
import { api, getApiError } from "../../../services/api";
import { toast } from "../../Toast";
import { can, type Access } from "../../../utils/access";

const API_BASE = import.meta.env.VITE_API_URL || "";

interface MapStatus {
  supported: boolean;
  installed: boolean;
  online?: boolean;
  ready?: boolean;
  config?: { generated: boolean; accepted: boolean; localOnly: boolean; port: number | null };
}

export default function MapPanel({ instanceId, access }: { instanceId: number; software: string; access?: Access }) {
  const base = `/api/minecraft/${instanceId}/world/map`;
  const canFiles = can(access, "files");
  const [st, setSt] = useState<MapStatus | null>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [big, setBig] = useState(false);

  const load = useCallback(async () => {
    try { setSt((await api.get<MapStatus>(base)).data); }
    catch (e) { toast.error(getApiError(e)); }
  }, [base]);

  useEffect(() => { load(); }, [load]);

  // Mientras no esté listo, se revisa cada 10 s
  const ready = st?.ready ?? false;
  const installed = st?.installed ?? false;
  useEffect(() => {
    if (ready || !installed) return;
    const t = setInterval(load, 10000);
    return () => clearInterval(t);
  }, [ready, installed, load]);

  // Sesión del mapa (cookie) y luego el iframe
  useEffect(() => {
    if (!ready) { setSrc(null); return; }
    let alive = true;
    api.post<{ url: string }>(`${base}/session`, {}, { withCredentials: true })
      .then((r) => alive && setSrc(`${API_BASE}${r.data.url}`))
      .catch((e) => toast.error(getApiError(e)));
    return () => { alive = false; };
  }, [ready, base]);

  const installMap = async () => {
    setBusy(true);
    try { const r = await api.post<{ message?: string }>(`${base}/install`); toast.success(r.data.message ?? "Listo"); await load(); }
    catch (e) { toast.error(getApiError(e)); }
    finally { setBusy(false); }
  };

  if (!st) return <div className="skeleton" style={{ height: 300, borderRadius: 12 }} />;
  if (!st.supported) return <p className="pl-hint">🗺️ El mapa necesita Paper, Purpur, Spigot, Fabric, Forge o NeoForge (usa BlueMap).</p>;

  if (!st.installed) {
    return (
      <section className="pl-sec">
        <p className="pl-hint">
          🗺️ <b>Un mapa en 3D de tu mundo</b>, como Google Maps: ves construcciones, dónde está cada jugador y puedes girar la cámara.
          Lo dibuja <b>BlueMap</b> (gratis). Al principio tarda un rato en dibujar todo; después se actualiza solo.
        </p>
        <div className="wd-actions">
          <button className="btn btn-primary btn-sm" disabled={!canFiles || busy} onClick={installMap}>{busy ? "Instalando…" : "Instalar el mapa"}</button>
        </div>
        {!canFiles && <p className="pl-note">Necesitas permiso de archivos para instalarlo.</p>}
        <p className="pl-note">Usa algo de CPU y disco mientras dibuja. Es solo para quienes entran al panel: no abre nada en tu router.</p>
      </section>
    );
  }

  if (!st.ready) {
    const msg = !st.online
      ? "Enciende el servidor para ver el mapa."
      : !st.config?.generated
        ? "BlueMap está instalado: reinicia el servidor una vez para activarlo."
        : "Preparando el mapa… (la primera vez descarga recursos y empieza a dibujar)";
    return (
      <section className="pl-sec">
        <p className="pl-hint">🗺️ {msg}</p>
        <div className="wd-actions">
          <button className="btn btn-ghost btn-sm" onClick={load}>Revisar de nuevo</button>
          {st.online && st.config?.generated && canFiles && <button className="btn btn-ghost btn-sm" disabled={busy} onClick={installMap}>Reparar configuración</button>}
        </div>
      </section>
    );
  }

  return (
    <section className={`wd-map ${big ? "wd-map--big" : ""}`}>
      <div className="wd-actions">
        <button className="btn btn-ghost btn-sm" onClick={() => setBig(!big)}>{big ? "↙ Achicar" : "⤢ Pantalla completa"}</button>
        {src && <a className="btn btn-ghost btn-sm" href={src} target="_blank" rel="noopener noreferrer">↗ Abrir en otra pestaña</a>}
        <span className="pl-muted">Arrastra para mover · rueda para acercar · clic derecho para girar. Si se ve vacío, todavía está dibujando.</span>
      </div>
      {src ? <iframe className="wd-map-frame" src={src} title="Mapa del mundo" referrerPolicy="no-referrer" /> : <div className="skeleton" style={{ height: 420, borderRadius: 12 }} />}
    </section>
  );
}
