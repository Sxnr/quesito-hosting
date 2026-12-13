// =========================================================
// TEAMSPEAK — Servidores de voz TeamSpeak 3
// Lista a la izquierda y, del servidor elegido: canales y
// usuarios en vivo, registro, ajustes, llave de admin, baneos,
// archivos y dominio.
// =========================================================

import { useCallback, useEffect, useRef, useState } from "react";
import DashboardLayout from "../layouts/DashboardLayout";
import { api, getApiError } from "../services/api";
import { can, isAdmin, type Access } from "../utils/access";
import { toast } from "../components/Toast";
import FileManager from "../components/files/FileManager";
import BackupsTab from "../components/minecraft/BackupsTab";
import SchedulesTab from "../components/minecraft/SchedulesTab";
import { wsUrl } from "../services/wsTicket";
import LogDownloadButton from "../components/LogDownloadButton";
import "../styles/minecraft.css";
import "../styles/minecraft-detail.css";
import "../styles/terraria.css";
import "../styles/teamspeak.css";

type Status = "offline" | "installing" | "starting" | "online" | "stopping";

interface Server {
  id: number;
  name: string;
  description: string | null;
  version: string;
  voice_port: number;
  file_port: number;
  max_clients: number;
  welcome: string | null;
  has_password: boolean;
  has_token: boolean;
  subdomain: string | null;
  dns_created: boolean;
  public_listed: boolean;
  auto_restart: boolean;
  installed: boolean;
  status: Status;
  players: string[];
  playerCount: number;
  fqdn: string | null;
  address: string;
  access?: Access;
}

interface Channel {
  cid: number; pid: number; name: string; order: number; clients: number;
  maxClients: number; hasPassword: boolean; permanent: boolean; isDefault: boolean;
}
interface Client { clid: number; nickname: string; channelId: number; idleSec: number; away: boolean; muted: boolean; country: string | null }
interface Overview {
  online: boolean;
  channels: Channel[];
  clients: Client[];
  info: { uptimeSec: number; version: string; packetLoss: number; ping: number } | null;
}
interface Ban { id: number; name: string | null; ip: string | null; reason: string | null; created: number; durationSec: number }
interface Line { timestamp: string; level: string; text: string }
interface Limits { maxSlots: number; maxServers: number; version: string }

const WS = import.meta.env.VITE_WS_URL ?? "ws://localhost:3001";

const STATUS_LABEL: Record<Status, string> = {
  offline: "Apagado", installing: "Instalando...", starting: "Iniciando...", online: "En línea", stopping: "Apagando...",
};
const STATUS_DOT: Record<Status, string> = {
  offline: "status-dot--offline", installing: "status-dot--starting", starting: "status-dot--starting",
  online: "status-dot--online", stopping: "status-dot--stopping",
};

const fmtDur = (sec: number) => {
  if (sec < 60) return `${sec} s`;
  const m = Math.floor(sec / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h} h ${m % 60} min` : `${Math.floor(h / 24)} d ${h % 24} h`;
};

// Enlace que abre el cliente de TeamSpeak directo en el servidor
const tsLink = (s: Server) => `ts3server://${encodeURIComponent(s.address.split(":")[0])}?port=${s.voice_port}`;

// ── Crear servidor ───────────────────────────────────────

function CreateModal({ limits, onClose, onCreated }: { limits: Limits; onClose: () => void; onCreated: (s: Server) => void }) {
  const [f, setF] = useState({ name: "", maxClients: limits.maxSlots, password: "", welcome: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f, v: string | number) => setF((p) => ({ ...p, [k]: v }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api.post("/api/teamspeak", f);
      onCreated(r.data.server);
      onClose();
    } catch (err) {
      setError(getApiError(err, "No se pudo crear"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mc-modal-overlay" onClick={onClose}>
      <div className="mc-modal" onClick={(e) => e.stopPropagation()}>
        <div className="mc-modal-header">
          <h2 className="mc-modal-title">Nuevo servidor de TeamSpeak</h2>
          <button className="mc-modal-close" onClick={onClose}>✕</button>
        </div>
        <form className="mc-modal-form" onSubmit={submit}>
          <div className="mc-form-row">
            <label>Nombre *</label>
            <input value={f.name} onChange={(e) => set("name", e.target.value)} placeholder="Quesito Voz" maxLength={80} required />
          </div>
          <div className="mc-form-grid">
            <div className="mc-form-row">
              <label>Slots (personas a la vez)</label>
              <input type="number" min={1} max={limits.maxSlots} value={f.maxClients}
                onChange={(e) => set("maxClients", Math.min(limits.maxSlots, parseInt(e.target.value) || 1))} />
            </div>
            <div className="mc-form-row">
              <label>Contraseña <span className="mcd-optional">(opcional)</span></label>
              <input value={f.password} onChange={(e) => set("password", e.target.value)} autoComplete="off" />
            </div>
          </div>
          <div className="mc-form-row">
            <label>Mensaje de bienvenida <span className="mcd-optional">(opcional)</span></label>
            <input value={f.welcome} onChange={(e) => set("welcome", e.target.value)} placeholder="¡Bienvenido! Lee las reglas en #info" />
          </div>
          {error && <div className="mc-modal-error">{error}</div>}
          <div className="mc-modal-footer">
            <button type="button" className="mc-btn mc-btn--ghost" onClick={onClose}>Cancelar</button>
            <button type="submit" className="mc-btn mc-btn--primary" disabled={busy || !f.name.trim()}>
              {busy ? "Creando..." : "Crear servidor"}
            </button>
          </div>
          <p className="tr-note">
            Se descarga TeamSpeak {limits.version} (~10 MB) y queda listo en segundos. Sin licencia, TeamSpeak permite hasta{" "}
            {limits.maxSlots} personas por servidor.
          </p>
        </form>
      </div>
    </div>
  );
}

// ── Canales y usuarios en vivo ───────────────────────────

function Live({ server }: { server: Server }) {
  const [data, setData] = useState<Overview | null>(null);
  const [newChannel, setNewChannel] = useState("");
  const [busy, setBusy] = useState(false);
  const canOperate = can(server.access, "operate");
  const canManage = can(server.access, "manage");

  const load = useCallback(() => {
    api.get<Overview>(`/api/teamspeak/${server.id}/overview`)
      .then((r) => setData(r.data))
      .catch(() => setData({ online: false, channels: [], clients: [], info: null }));
  }, [server.id]);

  useEffect(() => {
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [load, server.status]);

  const kick = async (c: Client) => {
    const reason = window.prompt(`Expulsar a ${c.nickname}. Motivo (opcional):`, "");
    if (reason === null) return;
    try {
      await api.post(`/api/teamspeak/${server.id}/kick`, { clid: c.clid, reason });
      toast.success(`${c.nickname} fue expulsado`);
      load();
    } catch (err) {
      toast.error(getApiError(err));
    }
  };

  const ban = async (c: Client) => {
    const mins = window.prompt(`Banear a ${c.nickname}. ¿Cuántos minutos? (0 = para siempre)`, "60");
    if (mins === null) return;
    const reason = window.prompt("Motivo (opcional):", "") ?? "";
    try {
      await api.post(`/api/teamspeak/${server.id}/ban`, { clid: c.clid, minutes: parseInt(mins) || 0, reason });
      toast.success(`${c.nickname} fue baneado`);
      load();
    } catch (err) {
      toast.error(getApiError(err));
    }
  };

  const addChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newChannel.trim()) return;
    setBusy(true);
    try {
      await api.post(`/api/teamspeak/${server.id}/channels`, { name: newChannel });
      setNewChannel("");
      toast.success("Canal creado");
      load();
    } catch (err) {
      toast.error(getApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const delChannel = async (ch: Channel) => {
    if (!window.confirm(`¿Borrar el canal "${ch.name}"? Quien esté dentro pasa al canal por defecto.`)) return;
    try {
      await api.delete(`/api/teamspeak/${server.id}/channels/${ch.cid}`);
      load();
    } catch (err) {
      toast.error(getApiError(err));
    }
  };

  if (server.status !== "online") {
    return (
      <div className="mcd-section ts-offline">
        <p>{server.status === "offline" ? "El servidor está apagado. Enciéndelo para ver los canales y quién está conectado." : STATUS_LABEL[server.status]}</p>
      </div>
    );
  }
  if (!data) return <div className="mcd-section"><p className="mcd-empty-text">Cargando...</p></div>;

  // Árbol de canales (padre → hijos), en el orden de TeamSpeak
  const byParent = new Map<number, Channel[]>();
  for (const ch of data.channels) {
    const list = byParent.get(ch.pid) ?? [];
    list.push(ch);
    byParent.set(ch.pid, list);
  }
  const sorted = (pid: number) => {
    const list = byParent.get(pid) ?? [];
    const out: Channel[] = [];
    let prev = 0;
    for (let i = 0; i < list.length; i++) {
      const next = list.find((c) => c.order === prev && !out.includes(c)) ?? list.find((c) => !out.includes(c));
      if (!next) break;
      out.push(next);
      prev = next.cid;
    }
    return out;
  };

  const renderChannel = (ch: Channel, depth: number): React.ReactNode => {
    const people = data.clients.filter((c) => c.channelId === ch.cid);
    return (
      <div key={ch.cid}>
        <div className="ts-channel" style={{ paddingLeft: 12 + depth * 18 }}>
          <span className="ts-channel-icon" aria-hidden>#</span>
          <span className="ts-channel-name">{ch.name}</span>
          {ch.hasPassword && <span className="ts-tag">🔒</span>}
          {ch.isDefault && <span className="ts-tag">por defecto</span>}
          <span className="ts-channel-count">{people.length}{ch.maxClients > 0 ? `/${ch.maxClients}` : ""}</span>
          {canManage && !ch.isDefault && (
            <button className="ts-icon-btn" title="Borrar canal" onClick={() => delChannel(ch)}>✕</button>
          )}
        </div>
        {people.map((c) => (
          <div key={c.clid} className="ts-client" style={{ paddingLeft: 34 + depth * 18 }}>
            <span className={`ts-client-dot ${c.away ? "ts-client-dot--away" : ""}`} />
            <span className="ts-client-name">{c.nickname}</span>
            {c.muted && <span className="ts-tag" title="Micrófono o audio silenciado">silenciado</span>}
            {c.away && <span className="ts-tag">ausente</span>}
            {c.country && <span className="ts-tag">{c.country}</span>}
            <span className="ts-client-idle">inactivo {fmtDur(c.idleSec)}</span>
            {canOperate && (
              <span className="ts-client-actions">
                <button className="mc-btn mc-btn--ghost mc-btn--sm" onClick={() => kick(c)}>Expulsar</button>
                {canManage && <button className="mc-btn mc-btn--danger mc-btn--sm" onClick={() => ban(c)}>Banear</button>}
              </span>
            )}
          </div>
        ))}
        {sorted(ch.cid).map((sub) => renderChannel(sub, depth + 1))}
      </div>
    );
  };

  return (
    <div className="mcd-section">
      <div className="ts-live-head">
        <div className="ts-stat"><strong>{data.clients.length}</strong><span>/{server.max_clients} conectados</span></div>
        {data.info && <div className="ts-stat"><strong>{fmtDur(data.info.uptimeSec)}</strong><span>encendido</span></div>}
        {data.info && <div className="ts-stat"><strong>{(data.info.packetLoss * 100).toFixed(1)}%</strong><span>pérdida de paquetes</span></div>}
      </div>
      <div className="ts-tree">{sorted(0).map((ch) => renderChannel(ch, 0))}</div>
      {canManage && (
        <form className="ts-add-channel" onSubmit={addChannel}>
          <input className="input" value={newChannel} onChange={(e) => setNewChannel(e.target.value)} placeholder="Nombre del canal nuevo" maxLength={40} />
          <button className="mc-btn mc-btn--primary mc-btn--sm" disabled={busy || !newChannel.trim()}>+ Crear canal</button>
        </form>
      )}
    </div>
  );
}

// ── Registro (solo lectura) ──────────────────────────────

function Log({ server }: { server: Server }) {
  const [lines, setLines] = useState<Line[]>([]);
  const [connected, setConnected] = useState(false);
  const outRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let closed = false;
    let retry: ReturnType<typeof setTimeout>;
    let ws: WebSocket | null = null;
    const connect = async () => {
      const url = await wsUrl(`/api/teamspeak/${server.id}/console/ws`, WS);
      if (closed) return;
      ws = new WebSocket(url);
      ws.onopen = () => setConnected(true);
      ws.onclose = () => {
        setConnected(false);
        if (!closed) retry = setTimeout(connect, 3000);
      };
      ws.onmessage = (ev) => {
        const m = JSON.parse(ev.data);
        if (m.type === "history") setLines(m.lines);
        if (m.type === "console") setLines((p) => [...p, m.line].slice(-400));
      };
    };
    connect();
    return () => { closed = true; clearTimeout(retry); ws?.close(); };
  }, [server.id]);

  useEffect(() => {
    const el = outRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines]);

  const cls = (l: Line) =>
    l.text.startsWith("[Panel]") ? "console-line--system"
      : l.level === "ERROR" ? "console-line--error"
      : l.level === "WARN" ? "console-line--warn" : "";

  return (
    <div className="mc-console-panel tr-console">
      <div className="mc-console-header">
        <div className="mc-console-meta">
          <span className={`status-dot ${STATUS_DOT[server.status]}`} />
          <span className="mc-console-status">{STATUS_LABEL[server.status]}</span>
          <span className="mc-console-sep">·</span>
          <span className={`mc-console-ws ${connected ? "connected" : "disconnected"}`}>
            {connected ? "● Conectado" : "○ Desconectado"}
          </span>
        </div>
        <div className="mc-console-actions">
          <LogDownloadButton prefix="teamspeak" id={server.id} />
          <button className="mc-btn mc-btn--ghost mc-btn--sm" onClick={() => setLines([])}>Limpiar</button>
        </div>
      </div>
      <div className="mc-console-output" ref={outRef}>
        {lines.length === 0 && <div className="mc-console-empty">Sin mensajes todavía.</div>}
        {lines.map((l, i) => (
          <div key={i} className={`console-line ${cls(l)}`}>
            <span className="console-line-text">{l.text}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Ajustes ──────────────────────────────────────────────

function Settings({ server, limits, onSaved }: { server: Server; limits: Limits; onSaved: (s: Server) => void }) {
  const [f, setF] = useState({
    name: server.name, description: server.description ?? "", maxClients: server.max_clients,
    welcome: server.welcome ?? "", publicListed: server.public_listed, autoRestart: server.auto_restart,
  });
  const [password, setPassword] = useState("");
  const [removePass, setRemovePass] = useState(false);
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof f, v: string | number | boolean) => setF((p) => ({ ...p, [k]: v }));

  const save = async () => {
    setSaving(true);
    try {
      const body: Record<string, unknown> = { ...f };
      if (removePass) body.password = "";
      else if (password) body.password = password;
      const r = await api.put(`/api/teamspeak/${server.id}`, body);
      onSaved(r.data.server);
      setPassword("");
      setRemovePass(false);
      toast.success(r.data.message);
    } catch (err) {
      toast.error(getApiError(err, "No se pudo guardar"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mcd-section">
      <div className="mcd-config-grid">
        <div className="mcd-form-row"><label>Nombre</label><input value={f.name} maxLength={80} onChange={(e) => set("name", e.target.value)} /></div>
        <div className="mcd-form-row">
          <label>Slots <span className="mcd-optional">(máx. {limits.maxSlots})</span></label>
          <input type="number" min={1} max={limits.maxSlots} value={f.maxClients}
            onChange={(e) => set("maxClients", Math.min(limits.maxSlots, parseInt(e.target.value) || 1))} />
        </div>
        <div className="mcd-form-row mcd-form-row--full">
          <label>Descripción <span className="mcd-optional">(se ve en la página pública)</span></label>
          <input value={f.description} onChange={(e) => set("description", e.target.value)} />
        </div>
        <div className="mcd-form-row">
          <label>Contraseña {server.has_password && <span className="mcd-optional">(tiene una puesta)</span>}</label>
          <input value={password} onChange={(e) => setPassword(e.target.value)}
            placeholder={server.has_password ? "Escribe otra para cambiarla" : "Sin contraseña"} disabled={removePass} autoComplete="off" />
          {server.has_password && (
            <label className="tr-check">
              <input type="checkbox" checked={removePass} onChange={(e) => setRemovePass(e.target.checked)} /> Quitar contraseña
            </label>
          )}
        </div>
        <div className="mcd-form-row">
          <label>Mensaje de bienvenida</label>
          <input value={f.welcome} onChange={(e) => set("welcome", e.target.value)} placeholder="Se muestra al entrar" />
        </div>
      </div>
      <label className="tr-check" style={{ marginTop: 12 }}>
        <input type="checkbox" checked={f.publicListed} onChange={(e) => set("publicListed", e.target.checked)} /> Mostrar en la página pública
      </label>
      <label className="tr-check" style={{ marginTop: 8 }}>
        <input type="checkbox" checked={f.autoRestart} onChange={(e) => set("autoRestart", e.target.checked)} /> Encenderlo solo si se cae
      </label>
      <div className="tr-actions">
        <button className="mc-btn mc-btn--primary" onClick={save} disabled={saving}>{saving ? "Guardando..." : "Guardar"}</button>
      </div>
      <p className="tr-note">Con el servidor encendido los cambios se aplican al instante; si está apagado, al encenderlo.</p>
    </div>
  );
}

// ── Administración: llave de admin y baneos ──────────────

function Admin({ server }: { server: Server }) {
  const [token, setToken] = useState<string | null>(null);
  const [shown, setShown] = useState(false);
  const [bans, setBans] = useState<Ban[] | null>(null);
  const [busy, setBusy] = useState(false);
  const online = server.status === "online";

  const loadBans = useCallback(() => {
    if (!online) { setBans(null); return; }
    api.get(`/api/teamspeak/${server.id}/bans`).then((r) => setBans(r.data.bans)).catch(() => setBans([]));
  }, [server.id, online]);

  useEffect(() => { loadBans(); }, [loadBans]);

  const reveal = async () => {
    try {
      const r = await api.get(`/api/teamspeak/${server.id}/token`);
      setToken(r.data.token);
      setShown(true);
    } catch (err) {
      toast.error(getApiError(err));
    }
  };

  const regenerate = async () => {
    if (!window.confirm("¿Crear una llave nueva? La anterior sigue sirviendo hasta que alguien la use.")) return;
    setBusy(true);
    try {
      const r = await api.post(`/api/teamspeak/${server.id}/token`);
      setToken(r.data.token);
      setShown(true);
      toast.success("Llave nueva creada");
    } catch (err) {
      toast.error(getApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    if (!token) return;
    try {
      await navigator.clipboard.writeText(token);
      toast.success("Llave copiada");
    } catch {
      toast.error("No se pudo copiar: selecciónala a mano");
    }
  };

  const unban = async (b: Ban) => {
    try {
      await api.delete(`/api/teamspeak/${server.id}/bans/${b.id}`);
      loadBans();
    } catch (err) {
      toast.error(getApiError(err));
    }
  };

  return (
    <div className="mcd-section">
      <h2 className="mcd-section-title">Llave de administrador</h2>
      <p className="tr-note">
        Con esta llave te haces <strong>Server Admin</strong> desde el cliente de TeamSpeak: <em>Permisos → Usar llave de privilegio</em>.
        Cada llave sirve <strong>una sola vez</strong>; no la compartas.
      </p>
      <div className="ts-token">
        <code>{shown ? token ?? "Todavía no hay llave (enciende el servidor una vez)" : "••••••••••••••••••••••••••••••"}</code>
        <div className="ts-token-actions">
          {!shown && <button className="mc-btn mc-btn--ghost mc-btn--sm" onClick={reveal}>Mostrar</button>}
          {shown && token && <button className="mc-btn mc-btn--ghost mc-btn--sm" onClick={copy}>Copiar</button>}
          <button className="mc-btn mc-btn--primary mc-btn--sm" onClick={regenerate} disabled={busy || !online}
            title={online ? "" : "Enciende el servidor para crear una llave"}>
            {busy ? "Creando..." : "Crear llave nueva"}
          </button>
        </div>
      </div>

      <h3 className="tr-subtitle">Baneos</h3>
      {!online && <p className="tr-note">Enciende el servidor para ver y quitar baneos.</p>}
      {online && bans?.length === 0 && <p className="tr-note">No hay nadie baneado.</p>}
      {online && bans && bans.length > 0 && (
        <div className="ts-bans">
          {bans.map((b) => (
            <div key={b.id} className="ts-ban">
              <div>
                <strong>{b.name ?? b.ip ?? `Ban #${b.id}`}</strong>
                <div className="tr-world-meta">
                  {b.reason ? `${b.reason} · ` : ""}
                  {b.durationSec ? `por ${fmtDur(b.durationSec)}` : "permanente"} · desde {new Date(b.created * 1000).toLocaleString()}
                </div>
              </div>
              <button className="mc-btn mc-btn--ghost mc-btn--sm" onClick={() => unban(b)}>Quitar ban</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Dominio ──────────────────────────────────────────────

function Network({ server, onSaved, ports }: { server: Server; onSaved: (s: Server) => void; ports: { voice: number[]; files: number[] } }) {
  const [sub, setSub] = useState(server.subdomain ?? "");
  const [busy, setBusy] = useState(false);

  const save = async (value: string | null) => {
    setBusy(true);
    try {
      const r = await api.put(`/api/teamspeak/${server.id}/subdomain`, { subdomain: value });
      onSaved(r.data.server);
      setSub(r.data.server.subdomain ?? "");
      toast.success(value ? "Dominio publicado" : "Dominio quitado");
    } catch (err) {
      toast.error(getApiError(err, "No se pudo cambiar el dominio"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mcd-section">
      <h2 className="mcd-section-title">Red y dominio</h2>
      <p className="tr-note">
        En el router (o en el relay anti-DDoS) tienen que estar abiertos <strong>UDP {ports.voice[0]}–{ports.voice[1]}</strong> (voz) y{" "}
        <strong>TCP {ports.files[0]}–{ports.files[1]}</strong> (archivos e iconos). Este servidor usa UDP {server.voice_port} y TCP {server.file_port}.
      </p>
      <div className="mcd-config-grid">
        <div className="mcd-form-row mcd-form-row--full">
          <label>Subdominio</label>
          <div className="tr-inline">
            <input value={sub} onChange={(e) => setSub(e.target.value)} placeholder="voz" />
            <span className="tr-suffix">.quesitohosting.shop</span>
          </div>
        </div>
      </div>
      <div className="tr-actions">
        {server.dns_created && <button className="mc-btn mc-btn--ghost" onClick={() => save(null)} disabled={busy}>Quitar dominio</button>}
        <button className="mc-btn mc-btn--primary" onClick={() => save(sub)} disabled={busy || !sub.trim()}>
          {busy ? "Guardando..." : "Publicar dominio"}
        </button>
      </div>
    </div>
  );
}

type Tab = "live" | "log" | "settings" | "admin" | "backups" | "schedules" | "files" | "network";

function tabAllowed(tab: Tab, s: Server): boolean {
  if (tab === "network") return s.access === "admin";
  if (tab === "settings" || tab === "admin" || tab === "backups" || tab === "schedules") return can(s.access, "manage");
  if (tab === "files") return can(s.access, "files");
  return true;
}

// ── Página ───────────────────────────────────────────────

export default function TeamSpeakPage() {
  const admin = isAdmin();
  const [servers, setServers] = useState<Server[] | null>(null);
  const [limits, setLimits] = useState<Limits>({ maxSlots: 32, maxServers: 10, version: "3" });
  const [ports, setPorts] = useState({ voice: [9987, 9996], files: [30033, 30042] });
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [tab, setTab] = useState<Tab>("live");
  const [showCreate, setShowCreate] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    api.get("/api/teamspeak")
      .then((r) => {
        setServers(r.data.servers);
        setLimits(r.data.limits);
        setPorts(r.data.ports);
        setSelectedId((cur) => cur ?? r.data.servers[0]?.id ?? null);
      })
      .catch((err) => {
        setServers([]);
        toast.error(getApiError(err, "No se pudieron cargar los servidores"));
      });
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [load]);

  const selected = servers?.find((s) => s.id === selectedId) ?? null;
  const replace = (s: Server) =>
    setServers((prev) => prev?.map((x) => (x.id === s.id ? { ...s, access: x.access } : x)) ?? null);

  const act = async (s: Server, action: "start" | "stop" | "restart" | "reinstall") => {
    setBusy(`${s.id}-${action}`);
    try {
      await api.post(`/api/teamspeak/${s.id}/${action}`);
      setTimeout(load, 500);
    } catch (err) {
      toast.error(getApiError(err));
    } finally {
      setBusy(null);
    }
  };

  const remove = async (s: Server) => {
    if (!window.confirm(`¿Eliminar "${s.name}"? Se borran sus canales, permisos y archivos. No se puede deshacer.`)) return;
    try {
      await api.delete(`/api/teamspeak/${s.id}`);
      setServers((prev) => prev?.filter((x) => x.id !== s.id) ?? null);
      if (selectedId === s.id) setSelectedId(null);
      toast.success("Servidor eliminado");
    } catch (err) {
      toast.error(getApiError(err));
    }
  };

  const copyAddr = async (s: Server) => {
    try {
      await navigator.clipboard.writeText(s.address);
      toast.success("Dirección copiada");
    } catch { /* sin portapapeles */ }
  };

  return (
    <DashboardLayout>
      <div className="dashboard-content">
        <div className="page-header">
          <div>
            <h1 className="page-title">TeamSpeak</h1>
            <p className="page-subtitle">Servidores de voz para tu comunidad</p>
          </div>
          {admin && (
            <button className="mc-btn mc-btn--primary" onClick={() => setShowCreate(true)}>+ Nuevo servidor</button>
          )}
        </div>

        {servers === null && <p className="mcd-empty-text">Cargando...</p>}

        {servers?.length === 0 && (
          <div className="mc-empty-state">
            <h3>{admin ? "No hay servidores de TeamSpeak todavía" : "Todavía no tienes servidores"}</h3>
            <p>{admin ? "Crea uno: queda listo en segundos y te damos la llave de administrador." : "Pídele al admin que te dé acceso a un servidor de TeamSpeak."}</p>
            {admin && <button className="mc-btn mc-btn--primary" onClick={() => setShowCreate(true)}>+ Crear servidor</button>}
          </div>
        )}

        {servers && servers.length > 0 && (
          <div className="mc-layout">
            <div className="mc-instances-list">
              {servers.map((s) => (
                <div key={s.id} className={`mc-instance-card ${s.id === selectedId ? "mc-instance-card--selected" : ""}`} onClick={() => setSelectedId(s.id)}>
                  <div className="mc-instance-card-header">
                    <div className="mc-instance-info">
                      <span className={`status-dot ${STATUS_DOT[s.status]}`} />
                      <div>
                        <div className="mc-instance-name">{s.name}</div>
                        <div className="mc-instance-meta">TeamSpeak {s.version}</div>
                      </div>
                    </div>
                    <div className="mc-instance-badges">
                      {s.has_password && <span className="badge badge-software">🔒</span>}
                    </div>
                  </div>
                  <div className="mc-instance-connection" onClick={(e) => { e.stopPropagation(); void copyAddr(s); }} title="Copiar dirección">
                    <span className="mc-connection-label">IP:</span>
                    {s.dns_created && <span className="mc-connection-badge">Dominio</span>}
                    <code className="mc-connection-addr">{s.address}</code>
                  </div>
                  <div className="mc-instance-stats">
                    <span>{s.playerCount}/{s.max_clients} conectados</span>
                    <span>·</span>
                    <span className={`mc-status-text mc-status-text--${s.status}`}>{STATUS_LABEL[s.status]}</span>
                  </div>
                  {can(s.access, "operate") && (
                    <div className="mc-instance-actions" onClick={(e) => e.stopPropagation()}>
                      {s.status === "offline" && s.installed && (
                        <button className="mc-btn mc-btn--success mc-btn--sm" onClick={() => act(s, "start")} disabled={!!busy}>▶ Iniciar</button>
                      )}
                      {s.status === "offline" && !s.installed && can(s.access, "files") && (
                        <button className="mc-btn mc-btn--warning mc-btn--sm" onClick={() => act(s, "reinstall")} disabled={!!busy}>Reinstalar</button>
                      )}
                      {s.status === "online" && (
                        <>
                          <a className="mc-btn mc-btn--ghost mc-btn--sm" href={tsLink(s)}>Conectarme</a>
                          <button className="mc-btn mc-btn--warning mc-btn--sm" onClick={() => act(s, "restart")} disabled={!!busy}>↺ Reiniciar</button>
                          <button className="mc-btn mc-btn--danger mc-btn--sm" onClick={() => act(s, "stop")} disabled={!!busy}>■ Detener</button>
                        </>
                      )}
                      {s.status === "starting" && (
                        <button className="mc-btn mc-btn--danger mc-btn--sm" onClick={() => act(s, "stop")} disabled={!!busy}>■ Detener</button>
                      )}
                      {s.status === "offline" && s.access === "admin" && (
                        <button className="mc-btn mc-btn--ghost mc-btn--sm" onClick={() => remove(s)}>Eliminar</button>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>

            <div className="mc-console-wrapper">
              {selected ? (
                <>
                  <div className="mcd-tabs">
                    {([
                      ["live", "Canales"],
                      ["log", "Registro"],
                      ...(can(selected.access, "manage") ? [["settings", "Ajustes"], ["admin", "Administración"], ["backups", "Backups"], ["schedules", "Tareas"]] : []),
                      ...(can(selected.access, "files") ? [["files", "Archivos"]] : []),
                      ...(selected.access === "admin" ? [["network", "Dominio"]] : []),
                    ] as [Tab, string][]).map(([id, label]) => (
                      <button key={id} className={`mcd-tab ${tab === id ? "mcd-tab--active" : ""}`} onClick={() => setTab(id)}>{label}</button>
                    ))}
                  </div>
                  {(tab === "live" || !tabAllowed(tab, selected)) && <Live key={selected.id} server={selected} />}
                  {tab === "log" && <Log key={selected.id} server={selected} />}
                  {tab === "settings" && tabAllowed(tab, selected) && <Settings key={selected.id} server={selected} limits={limits} onSaved={replace} />}
                  {tab === "admin" && tabAllowed(tab, selected) && <Admin key={selected.id} server={selected} />}
                  {tab === "backups" && tabAllowed(tab, selected) && (
                    <BackupsTab key={selected.id} instanceId={selected.id} status={selected.status} game="teamspeak" />
                  )}
                  {tab === "schedules" && tabAllowed(tab, selected) && (
                    <SchedulesTab key={selected.id} instanceId={selected.id} game="teamspeak" />
                  )}
                  {tab === "files" && tabAllowed(tab, selected) && (
                    <div className="mcd-section">
                      <FileManager key={selected.id} apiBase={`/api/teamspeak/${selected.id}`} rootLabel={selected.name}
                        hint="Aquí están la base de datos (ts3server.sqlitedb), los registros y los archivos subidos. Descarga la carpeta entera como respaldo." />
                    </div>
                  )}
                  {tab === "network" && tabAllowed(tab, selected) && <Network key={selected.id} server={selected} onSaved={replace} ports={ports} />}
                </>
              ) : (
                <div className="mc-console-placeholder"><p>Elige un servidor</p></div>
              )}
            </div>
          </div>
        )}
      </div>

      {showCreate && (
        <CreateModal
          limits={limits}
          onClose={() => setShowCreate(false)}
          onCreated={(s) => {
            setServers((prev) => [...(prev ?? []), s]);
            setSelectedId(s.id);
            setTab("log");
            toast.success(`Servidor "${s.name}" creado: instalando...`);
          }}
        />
      )}
    </DashboardLayout>
  );
}
