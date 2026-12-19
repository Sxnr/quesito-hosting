// =========================================================
// PACK DE MODS PARA TUS AMIGOS — un enlace que ellos abren
// para bajar exactamente los mods del servidor (sin los que
// son solo de servidor) e importarlos en su launcher.
// =========================================================

import { useEffect, useState } from "react";
import { api, getApiError } from "../../services/api";
import { toast } from "../Toast";
import { can, type Access } from "../../utils/access";

type Side = "both" | "server" | "client" | "unknown";
interface Mod { file: string; title: string; side: Side; url: string | null; size: number }
interface Info {
  supported: boolean; reason?: string; loader: string | null; loaderVersion: string | null; mcVersion: string;
  mods: Mod[]; included: number; skipped: number; bundledMb: number; mrpack: boolean;
}
interface Link { expiresAt: string; mrpack: string; zip: string }

const SIDE: Record<Side, { label: string; cls: string }> = {
  both: { label: "Va en el pack", cls: "fp-tag--ok" },
  client: { label: "Va en el pack", cls: "fp-tag--ok" },
  unknown: { label: "Incluido (no está en Modrinth)", cls: "fp-tag--warn" },
  server: { label: "Solo servidor: no va", cls: "fp-tag--off" },
};

const absolute = (p: string) => new URL(p, api.defaults.baseURL || window.location.origin).toString();

export default function FriendsPack({ instanceId, access }: { instanceId: number; access?: Access }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [days, setDays] = useState(7);
  const [link, setLink] = useState<Link | null>(null);
  const [busy, setBusy] = useState(false);
  const [showMods, setShowMods] = useState(false);
  const canManage = can(access, "manage");

  useEffect(() => {
    api.get(`/api/minecraft/${instanceId}/friends-pack`)
      .then((r) => setInfo(r.data))
      .catch(() => setInfo(null));
  }, [instanceId]);

  if (!info || !info.supported) return null;

  const create = async () => {
    setBusy(true);
    try {
      const r = await api.post(`/api/minecraft/${instanceId}/friends-pack/link`, { days });
      setLink(r.data);
    } catch (err) {
      toast.error(getApiError(err, "No se pudo crear el enlace"));
    } finally {
      setBusy(false);
    }
  };

  const revoke = async () => {
    if (!window.confirm("¿Invalidar todos los enlaces que ya compartiste? Tendrás que mandar uno nuevo.")) return;
    try {
      const r = await api.post(`/api/minecraft/${instanceId}/friends-pack/revoke`);
      setLink(null);
      toast.success(r.data.message);
    } catch (err) {
      toast.error(getApiError(err));
    }
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Enlace copiado");
    } catch {
      window.prompt("Copia el enlace:", text);
    }
  };

  const loader = `${info.loader ?? ""}${info.loaderVersion ? ` ${info.loaderVersion}` : ""}`;

  return (
    <div className="mcd-section fp">
      <div className="mcd-section-header">
        <h2 className="mcd-section-title">🎁 Pack para tus amigos</h2>
      </div>
      <p className="fp-lead">
        Un enlace para que tus amigos bajen <b>los mismos mods</b> del servidor ({info.included} mods · Minecraft {info.mcVersion} con {loader}).
        {info.skipped > 0 && <> Los {info.skipped} que son solo de servidor no van.</>}
        {info.bundledMb > 0 && <> {info.bundledMb} MB van incluidos porque no están en Modrinth.</>}
      </p>

      {canManage ? (
        <div className="mg-row" style={{ alignItems: "center" }}>
          <label className="mg-field" style={{ minWidth: 0 }}>El enlace dura
            <select className="input" value={days} onChange={(e) => setDays(Number(e.target.value))}>
              <option value={1}>1 día</option>
              <option value={7}>7 días</option>
              <option value={30}>30 días</option>
            </select>
          </label>
          <button className="btn btn-primary btn-sm" disabled={busy} onClick={create}>{busy ? "Creando…" : "Crear enlace"}</button>
          <button className="btn btn-ghost btn-sm" onClick={revoke}>Revocar enlaces</button>
        </div>
      ) : (
        <p className="fp-lead">Pídele el enlace a quien administra el servidor.</p>
      )}

      {link && (
        <div className="fp-links">
          {info.mrpack && (
            <div className="fp-link">
              <span><span><b>.mrpack</b> — recomendado</span><small>Modrinth App, Prism Launcher o ATLauncher: “Importar” y listo (instala {info.loader} solo).</small></span>
              <code>{absolute(link.mrpack)}</code>
              <button className="btn btn-ghost btn-sm" onClick={() => copy(absolute(link.mrpack))}>Copiar</button>
            </div>
          )}
          <div className="fp-link">
            <span><span><b>.zip</b> — a mano</span><small>Trae los .jar y un LEEME con los pasos para copiarlos a .minecraft/mods.</small></span>
            <code>{absolute(link.zip)}</code>
            <button className="btn btn-ghost btn-sm" onClick={() => copy(absolute(link.zip))}>Copiar</button>
          </div>
          <small className="fp-exp">Vence: {new Date(link.expiresAt).toLocaleString("es-CL", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} — cualquiera con el enlace puede bajar los mods (no da acceso al panel).</small>
        </div>
      )}

      <button className="fp-toggle" onClick={() => setShowMods((v) => !v)}>{showMods ? "▾" : "▸"} Ver qué mods van ({info.mods.length})</button>
      {showMods && (
        <ul className="fp-mods">
          {info.mods.map((m) => (
            <li key={m.file}>
              <span title={m.file}>{m.title}</span>
              <span className={`fp-tag ${SIDE[m.side].cls}`}>{SIDE[m.side].label}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
