// =========================================================
// TERRARIA — Servidores de Terraria (Vanilla oficial o TShock)
// Lista a la izquierda y, del servidor elegido: consola en
// vivo, ajustes, mundos y dominio.
// =========================================================

import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import DashboardLayout from "../layouts/DashboardLayout";
import { api, getApiError } from "../services/api";
import { can, isAdmin, type Access } from "../utils/access";
import AddressRow from "../components/AddressRow";
import ServerIdentity, { StatePill } from "../components/ServerIdentity";
import { IconPlay, IconRestart, IconStop, IconTrash, IconUsers } from "../components/icons";
import { toast } from "../components/Toast";
import BackupsTab from "../components/minecraft/BackupsTab";
import SchedulesTab from "../components/minecraft/SchedulesTab";
import FileManager from "../components/files/FileManager";
import { uploadChunked } from "../services/upload";
import { wsUrl } from "../services/wsTicket";
import LogDownloadButton from "../components/LogDownloadButton";
import TShockPlugins from "../components/terraria/TShockPlugins";

type Status = "offline" | "installing" | "starting" | "online" | "stopping";

interface Server {
  id: number;
  name: string;
  description: string | null;
  flavor: "vanilla" | "tshock";
  version: string;
  port: number;
  max_players: number;
  has_password: boolean;
  world_name: string;
  world_size: number;
  difficulty: number;
  seed: string | null;
  motd: string | null;
  subdomain: string | null;
  dns_created: boolean;
  public_listed: boolean;
  auto_restart?: boolean;
  installed: boolean;
  status: Status;
  players: string[];
  playerCount: number;
  fqdn: string | null;
  address: string;
  access?: Access;
}

interface Version { id: string; label: string; terraria: string }
interface World { file: string; size: number; modified: string; active: boolean }
interface Line { timestamp: string; level: string; text: string }

const WS = import.meta.env.VITE_WS_URL ?? "ws://localhost:3001";

const STATUS_LABEL: Record<Status, string> = {
  offline: "Apagado", installing: "Instalando...", starting: "Iniciando...", online: "En línea", stopping: "Apagando...",
};
const STATUS_DOT: Record<Status, string> = {
  offline: "status-dot--offline", installing: "status-dot--starting", starting: "status-dot--starting",
  online: "status-dot--online", stopping: "status-dot--stopping",
};
const SIZES = ["", "Pequeño", "Mediano", "Grande"];
const DIFFICULTIES = ["Clásico", "Experto", "Maestro", "Viaje"];
const versionLabel = (s: Pick<Server, "flavor" | "version">) =>
  s.flavor === "tshock" ? `TShock ${s.version.replace(/^v/, "")}` : `Terraria ${s.version.split("").join(".")}`;

// ── Crear servidor ───────────────────────────────────────

function CreateModal({ onClose, onCreated }: { onClose: () => void; onCreated: (s: Server) => void }) {
  const [flavor, setFlavor] = useState<"vanilla" | "tshock">("vanilla");
  const [versions, setVersions] = useState<Version[] | null>(null);
  const [f, setF] = useState({
    name: "", version: "", maxPlayers: 8, password: "", worldName: "", worldSize: 2, difficulty: 0, seed: "", motd: "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f, v: string | number) => setF((p) => ({ ...p, [k]: v }));

  useEffect(() => {
    let off = false;
    api
      .get(`/api/terraria/versions?flavor=${flavor}`)
      .then((r) => {
        if (off) return;
        setVersions(r.data.versions);
        setF((p) => ({ ...p, version: r.data.versions[0]?.id ?? "" }));
      })
      .catch(() => !off && setVersions([]));
    return () => { off = true; };
  }, [flavor]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api.post("/api/terraria", { ...f, flavor, worldName: f.worldName || f.name });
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
          <h2 className="mc-modal-title">Nuevo servidor de Terraria</h2>
          <button className="mc-modal-close" onClick={onClose}>✕</button>
        </div>
        <form className="mc-modal-form" onSubmit={submit}>
          <div className="mc-form-row">
            <label>Nombre *</label>
            <input value={f.name} onChange={(e) => set("name", e.target.value)} placeholder="Terraria con amigos" required />
          </div>
          <div className="mc-form-grid">
            <div className="mc-form-row">
              <label>Tipo</label>
              <select value={flavor} onChange={(e) => { setVersions(null); setFlavor(e.target.value as "vanilla" | "tshock"); }}>
                <option value="vanilla">Vanilla (oficial)</option>
                <option value="tshock">TShock (plugins y comandos)</option>
              </select>
            </div>
            <div className="mc-form-row">
              <label>Versión</label>
              <select value={f.version} onChange={(e) => set("version", e.target.value)} disabled={!versions?.length}>
                {versions === null && <option>Cargando...</option>}
                {versions?.length === 0 && <option>No disponible</option>}
                {versions?.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
              </select>
            </div>
            <div className="mc-form-row">
              <label>Tamaño del mundo</label>
              <select value={f.worldSize} onChange={(e) => set("worldSize", parseInt(e.target.value))}>
                <option value={1}>Pequeño</option><option value={2}>Mediano</option><option value={3}>Grande</option>
              </select>
            </div>
            <div className="mc-form-row">
              <label>Dificultad</label>
              <select value={f.difficulty} onChange={(e) => set("difficulty", parseInt(e.target.value))}>
                {DIFFICULTIES.map((d, i) => <option key={d} value={i}>{d}</option>)}
              </select>
            </div>
            <div className="mc-form-row">
              <label>Máx. jugadores</label>
              <input type="number" min={1} max={255} value={f.maxPlayers} onChange={(e) => set("maxPlayers", parseInt(e.target.value) || 8)} />
            </div>
            <div className="mc-form-row">
              <label>Contraseña <span className="mcd-optional">(opcional)</span></label>
              <input value={f.password} onChange={(e) => set("password", e.target.value)} autoComplete="off" />
            </div>
          </div>
          <div className="mc-form-row">
            <label>Nombre del mundo <span className="mcd-optional">(por defecto, el del servidor)</span></label>
            <input value={f.worldName} onChange={(e) => set("worldName", e.target.value)} placeholder={f.name || "Mundo"} />
          </div>
          <div className="mc-form-row">
            <label>Semilla <span className="mcd-optional">(opcional)</span></label>
            <input value={f.seed} onChange={(e) => set("seed", e.target.value)} placeholder="Ej. for the worthy" />
          </div>
          {flavor === "tshock" && versions?.[0] && (
            <p className="tr-note">
              TShock va un poco atrás de Terraria: los jugadores necesitan la versión <strong>{versions.find((v) => v.id === f.version)?.terraria}</strong> del juego.
            </p>
          )}
          {error && <div className="mc-modal-error">{error}</div>}
          <div className="mc-modal-footer">
            <button type="button" className="mc-btn mc-btn--ghost" onClick={onClose}>Cancelar</button>
            <button type="submit" className="mc-btn mc-btn--primary" disabled={busy || !f.version}>
              {busy ? "Creando..." : "Crear servidor"}
            </button>
          </div>
          <p className="tr-note">Se descarga el servidor (~60 MB) y el mundo se genera al primer arranque (1–3 min).</p>
        </form>
      </div>
    </div>
  );
}

// ── Consola ──────────────────────────────────────────────

function Console({ server, canCommand }: { server: Server; canCommand: boolean }) {
  const [lines, setLines] = useState<Line[]>([]);
  const [connected, setConnected] = useState(false);
  const [input, setInput] = useState("");
  const wsRef = useRef<WebSocket | null>(null);
  const outRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let closed = false;
    let retry: ReturnType<typeof setTimeout>;
    const connect = async () => {
      const url = await wsUrl(`/api/terraria/${server.id}/console/ws`, WS);
      if (closed) return;
      const ws = new WebSocket(url);
      wsRef.current = ws;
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
    return () => { closed = true; clearTimeout(retry); wsRef.current?.close(); };
  }, [server.id]);

  useEffect(() => {
    const el = outRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines]);

  const send = () => {
    const cmd = input.trim();
    if (!cmd) return;
    wsRef.current?.send(JSON.stringify({ type: "command", command: cmd }));
    setInput("");
  };

  const cls = (l: Line) =>
    l.text.startsWith("[Panel]") ? "console-line--system"
      : l.level === "ERROR" ? "console-line--error"
      : l.level === "WARN" ? "console-line--warn"
      : / has joined/.test(l.text) ? "console-line--join"
      : / has left/.test(l.text) ? "console-line--leave" : "";

  return (
    <div className="mc-console-panel tr-console">
      <div className="mc-console-header">
        <div className="mc-console-meta">
          <span className={`status-dot ${STATUS_DOT[server.status]}`} />
          <span className="mc-console-status">{STATUS_LABEL[server.status]}</span>
          <span className="mc-console-sep">·</span>
          <span className="mc-console-players">
            {server.playerCount} jugador{server.playerCount !== 1 ? "es" : ""}
            {server.players.length > 0 && `: ${server.players.join(", ")}`}
          </span>
          <span className="mc-console-sep">·</span>
          <span className={`mc-console-ws ${connected ? "connected" : "disconnected"}`}>
            {connected ? "● Conectado" : "○ Desconectado"}
          </span>
        </div>
        <div className="mc-console-actions">
          <LogDownloadButton prefix="terraria" id={server.id} />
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
      {canCommand && (
        <div className="mc-console-input-row">
          <span className="mc-console-prompt">&gt;</span>
          <input
            className="mc-console-input"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && send()}
            placeholder={server.status === "online" ? "Comando (say, save, kick, playing...)" : "El servidor no está corriendo"}
            disabled={server.status !== "online"}
            spellCheck={false}
            autoComplete="off"
          />
          <button className="mc-btn mc-btn--primary mc-btn--sm" onClick={send} disabled={server.status !== "online" || !input.trim()}>
            Enviar
          </button>
        </div>
      )}
    </div>
  );
}

// ── Ajustes ──────────────────────────────────────────────

function Settings({ server, onSaved }: { server: Server; onSaved: (s: Server) => void }) {
  const [f, setF] = useState({
    name: server.name, description: server.description ?? "", maxPlayers: server.max_players,
    worldName: server.world_name, worldSize: server.world_size, difficulty: server.difficulty,
    seed: server.seed ?? "", motd: server.motd ?? "", publicListed: server.public_listed,
    autoRestart: !!server.auto_restart,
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
      const r = await api.put(`/api/terraria/${server.id}`, body);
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
        <div className="mcd-form-row"><label>Nombre</label><input value={f.name} onChange={(e) => set("name", e.target.value)} /></div>
        <div className="mcd-form-row">
          <label>Máx. jugadores</label>
          <input type="number" min={1} max={255} value={f.maxPlayers} onChange={(e) => set("maxPlayers", parseInt(e.target.value) || 1)} />
        </div>
        <div className="mcd-form-row mcd-form-row--full">
          <label>Descripción <span className="mcd-optional">(se ve en la página pública)</span></label>
          <input value={f.description} onChange={(e) => set("description", e.target.value)} />
        </div>
        <div className="mcd-form-row">
          <label>Contraseña {server.has_password && <span className="mcd-optional">(tiene una puesta)</span>}</label>
          <input
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={server.has_password ? "Escribe otra para cambiarla" : "Sin contraseña"}
            disabled={removePass}
            autoComplete="off"
          />
          {server.has_password && (
            <label className="tr-check">
              <input type="checkbox" checked={removePass} onChange={(e) => setRemovePass(e.target.checked)} /> Quitar contraseña
            </label>
          )}
        </div>
        <div className="mcd-form-row">
          <label>Mensaje de bienvenida (MOTD)</label>
          <input value={f.motd} onChange={(e) => set("motd", e.target.value)} />
        </div>
      </div>

      <h3 className="tr-subtitle">Mundo</h3>
      <p className="tr-note">
        El tamaño, la dificultad y la semilla solo se usan al <strong>crear</strong> un mundo nuevo. Si cambias el nombre del
        mundo, se crea uno nuevo con ese nombre (el anterior queda guardado en la pestaña Mundos).
      </p>
      <div className="mcd-config-grid">
        <div className="mcd-form-row"><label>Nombre del mundo</label><input value={f.worldName} onChange={(e) => set("worldName", e.target.value)} /></div>
        <div className="mcd-form-row">
          <label>Tamaño</label>
          <select value={f.worldSize} onChange={(e) => set("worldSize", parseInt(e.target.value))}>
            <option value={1}>Pequeño</option><option value={2}>Mediano</option><option value={3}>Grande</option>
          </select>
        </div>
        <div className="mcd-form-row">
          <label>Dificultad</label>
          <select value={f.difficulty} onChange={(e) => set("difficulty", parseInt(e.target.value))}>
            {DIFFICULTIES.map((d, i) => <option key={d} value={i}>{d}</option>)}
          </select>
        </div>
        <div className="mcd-form-row"><label>Semilla</label><input value={f.seed} onChange={(e) => set("seed", e.target.value)} /></div>
      </div>

      <label className="tr-check" style={{ marginTop: 12 }}>
        <input type="checkbox" checked={f.publicListed} onChange={(e) => set("publicListed", e.target.checked)} />
        Mostrar este servidor en la página pública (nombre, dirección y jugadores conectados)
      </label>
      <label className="tr-check" style={{ marginTop: 8 }}>
        <input type="checkbox" checked={f.autoRestart} onChange={(e) => set("autoRestart", e.target.checked)} />
        Encenderlo solo si se cae (hasta 3 intentos en 10 minutos)
      </label>

      <div className="tr-actions">
        <button className="mc-btn mc-btn--primary" onClick={save} disabled={saving}>{saving ? "Guardando..." : "Guardar"}</button>
      </div>
    </div>
  );
}

// ── Mundos ───────────────────────────────────────────────

function Worlds({ server }: { server: Server }) {
  const [worlds, setWorlds] = useState<World[] | null>(null);
  const [uploading, setUploading] = useState<number | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(() => {
    api.get(`/api/terraria/${server.id}`).then((r) => setWorlds(r.data.worlds)).catch(() => setWorlds([]));
  }, [server.id]);
  useEffect(load, [load]);

  const download = async (w: World) => {
    // Los mundos pesan pocos MB: se bajan con el token normal
    try {
      const r = await api.get(`/api/terraria/${server.id}/world/download`, { params: { file: w.file }, responseType: "blob" });
      const url = URL.createObjectURL(r.data);
      const a = document.createElement("a");
      a.href = url;
      a.download = w.file;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error(getApiError(err, "No se pudo descargar"));
    }
  };

  const upload = async (file: File) => {
    setUploading(0);
    try {
      const up = await uploadChunked<{ staged?: string }>(`/api/terraria/${server.id}/world/upload`, file, {
        onProgress: (sent, total) => setUploading(total ? Math.floor((sent / total) * 100) : 100),
      });
      const r = await api.post<{ message: string }>(`/api/terraria/${server.id}/world/import`, { upload: up.staged, fileName: file.name }, { timeout: 0 });
      toast.success(r.data.message);
      load();
    } catch (err) {
      toast.error(getApiError(err, "No se pudo subir"));
    } finally {
      setUploading(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  return (
    <div className="mcd-section">
      <div className="mcd-section-header">
        <h2 className="mcd-section-title">Mundos</h2>
        <div>
          <input ref={fileRef} type="file" accept=".wld,.zip,.rar,.7z,.tar.gz" hidden onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
          <button
            className="mc-btn mc-btn--ghost"
            onClick={() => fileRef.current?.click()}
            disabled={uploading !== null || server.status !== "offline"}
            title={server.status !== "offline" ? "Apaga el servidor para subir un mundo" : ""}
          >
            {uploading !== null ? (uploading < 100 ? `Subiendo... ${uploading}%` : "Cargando mundo...") : "Subir mundo (.wld o .zip)"}
          </button>
        </div>
      </div>
      <p className="tr-note">
        ¿Tienes un mundo de un solo jugador? En Windows está en <code>Documentos\My Games\Terraria\Worlds</code>. Al subirlo pasa a
        ser el mundo activo.
      </p>
      {worlds === null && <p className="mcd-empty-text">Cargando...</p>}
      {worlds?.length === 0 && <p className="mcd-empty-text">Todavía no hay mundo: se crea al encender el servidor por primera vez.</p>}
      {worlds && worlds.length > 0 && (
        <div className="mcd-files-list">
          {worlds.map((w) => (
            <div key={w.file} className="mcd-file-row tr-world">
              <div>
                <strong>{w.file}</strong> {w.active && <span className="tr-badge">Activo</span>}
                <div className="tr-world-meta">
                  {(w.size / 1024 / 1024).toFixed(1)} MB · {new Date(w.modified).toLocaleString("es-CL")}
                </div>
              </div>
              <button className="mc-btn mc-btn--ghost mc-btn--sm" onClick={() => download(w)}>Descargar</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Dominio ──────────────────────────────────────────────

function Network({ server, onSaved, range }: { server: Server; onSaved: (s: Server) => void; range: [number, number] }) {
  const [sub, setSub] = useState(server.subdomain ?? "");
  const [busy, setBusy] = useState(false);

  const save = async (value: string | null) => {
    setBusy(true);
    try {
      const r = await api.put(`/api/terraria/${server.id}/subdomain`, { subdomain: value });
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
      <h2 className="mcd-section-title">Cómo entran tus amigos</h2>
      <div className="tr-address">
        <span>En Terraria: Multijugador → Unirse por IP</span>
        <code>{server.fqdn ?? "IP pública del servidor"}</code>
        <span>Puerto: <strong>{server.port}</strong></span>
      </div>
      <p className="tr-note">
        Terraria no lee el puerto del dominio (no usa registros SRV como Minecraft): siempre hay que escribir el puerto. En el router
        tiene que estar abierto el rango TCP <strong>{range[0]}–{range[1]}</strong> hacia el servidor.
      </p>
      <div className="mcd-config-grid">
        <div className="mcd-form-row mcd-form-row--full">
          <label>Subdominio</label>
          <div className="tr-inline">
            <input value={sub} onChange={(e) => setSub(e.target.value)} placeholder="mi-terraria" />
            <span className="tr-suffix">.quesitohosting.shop</span>
          </div>
        </div>
      </div>
      <div className="tr-actions">
        {server.dns_created && (
          <button className="mc-btn mc-btn--ghost" onClick={() => save(null)} disabled={busy}>Quitar dominio</button>
        )}
        <button className="mc-btn mc-btn--primary" onClick={() => save(sub)} disabled={busy || !sub.trim()}>
          {busy ? "Guardando..." : "Publicar dominio"}
        </button>
      </div>
    </div>
  );
}

// Qué pestañas puede abrir cada nivel
function tabAllowed(tab: string, s: Server): boolean {
  if (tab === "network") return can(s.access, "owner");
  if (tab === "settings" || tab === "worlds" || tab === "backups" || tab === "schedules") return can(s.access, "manage");
  if (tab === "files") return can(s.access, "files");
  if (tab === "plugins") return can(s.access, "files") && s.flavor === "tshock";
  return true;
}

// ── Página ───────────────────────────────────────────────

export default function TerrariaPage() {
  const admin = isAdmin();
  const [servers, setServers] = useState<Server[] | null>(null);
  const [range, setRange] = useState<[number, number]>([7777, 7786]);
  const [params] = useSearchParams();
  // ?id= abre directo ese servidor (desde Ctrl+K o el dashboard)
  const [selectedId, setSelectedId] = useState<number | null>(() => Number(params.get("id")) || null);
  const [tab, setTab] = useState<"console" | "settings" | "worlds" | "plugins" | "files" | "backups" | "schedules" | "network">("console");
  const [showCreate, setShowCreate] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    api
      .get("/api/terraria")
      .then((r) => {
        setServers(r.data.servers);
        setRange(r.data.portRange);
        setSelectedId((cur) => (cur && r.data.servers.some((s: { id: number }) => s.id === cur) ? cur : r.data.servers[0]?.id ?? null));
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
  // Las respuestas de guardar no traen `access`: se conserva el que había
  const replace = (s: Server) =>
    setServers((prev) => prev?.map((x) => (x.id === s.id ? { ...s, access: x.access } : x)) ?? null);

  const act = async (s: Server, action: "start" | "stop" | "restart" | "reinstall") => {
    setBusy(`${s.id}-${action}`);
    try {
      await api.post(`/api/terraria/${s.id}/${action}`);
      setTimeout(load, 500);
    } catch (err) {
      toast.error(getApiError(err));
    } finally {
      setBusy(null);
    }
  };

  const remove = async (s: Server) => {
    if (!window.confirm(`¿Eliminar "${s.name}"? Se borran el servidor y sus mundos. No se puede deshacer.`)) return;
    try {
      await api.delete(`/api/terraria/${s.id}`);
      setServers((prev) => prev?.filter((x) => x.id !== s.id) ?? null);
      if (selectedId === s.id) setSelectedId(null);
      toast.success("Servidor eliminado");
    } catch (err) {
      toast.error(getApiError(err));
    }
  };

  return (
    <DashboardLayout>
      <div className="dashboard-content game-terraria">
        <div className="page-header">
          <div>
            <h1 className="page-title">Terraria</h1>
            <p className="page-subtitle">Servidores Vanilla o TShock</p>
          </div>
          {admin && (
            <button className="mc-btn mc-btn--primary" onClick={() => setShowCreate(true)}>+ Nuevo servidor</button>
          )}
        </div>

        {servers === null && <p className="mcd-empty-text">Cargando...</p>}

        {servers?.length === 0 && (
          <div className="mc-empty-state">
            <h3>{admin ? "No hay servidores de Terraria todavía" : "Todavía no tienes servidores"}</h3>
            <p>{admin ? "Crea uno: el panel descarga el servidor oficial y genera el mundo." : "Pídele al admin que te dé acceso a un servidor de Terraria."}</p>
            {admin && <button className="mc-btn mc-btn--primary" onClick={() => setShowCreate(true)}>+ Crear servidor</button>}
          </div>
        )}

        {servers && servers.length > 0 && (
          <div className="mc-layout">
            <div className="mc-instances-list">
              {servers.map((s) => (
                <div
                  key={s.id}
                  className={`mc-instance-card ${s.id === selectedId ? "mc-instance-card--selected" : ""}`}
                  onClick={() => setSelectedId(s.id)}
                  role="button"
                  tabIndex={0}
                  aria-pressed={s.id === selectedId}
                  onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); setSelectedId(s.id); } }}
                >
                  <div className="mc-instance-card-header">
                    <ServerIdentity game="terraria" state={s.status} name={s.name} meta={versionLabel(s)} />
                    <StatePill state={s.status} />
                  </div>
                  <AddressRow address={s.address} domain={s.dns_created} />
                  <div className="mc-instance-stats">
                    <span>Mundo {SIZES[s.world_size].toLowerCase()} · {DIFFICULTIES[s.difficulty]}</span>
                    <span><IconUsers size={13} />{s.playerCount}/{s.max_players}</span>
                  </div>
                  {can(s.access, "operate") && (
                    <div className="mc-instance-actions" onClick={(e) => e.stopPropagation()}>
                      {s.status === "offline" && s.installed && (
                        <button className="mc-btn mc-btn--success mc-btn--sm" onClick={() => act(s, "start")} disabled={!!busy}><IconPlay size={12} />Iniciar</button>
                      )}
                      {s.status === "offline" && !s.installed && can(s.access, "files") && (
                        <button className="mc-btn mc-btn--warning mc-btn--sm" onClick={() => act(s, "reinstall")} disabled={!!busy}>Reinstalar</button>
                      )}
                      {s.status === "online" && (
                        <>
                          <button className="mc-btn mc-btn--warning mc-btn--sm" onClick={() => act(s, "restart")} disabled={!!busy}><IconRestart size={13} />Reiniciar</button>
                          <button className="mc-btn mc-btn--danger mc-btn--sm" onClick={() => act(s, "stop")} disabled={!!busy}><IconStop size={11} />Detener</button>
                        </>
                      )}
                      {s.status === "starting" && (
                        <button className="mc-btn mc-btn--danger mc-btn--sm" onClick={() => act(s, "stop")} disabled={!!busy}><IconStop size={11} />Detener</button>
                      )}
                      {s.status === "offline" && can(s.access, "owner") && (
                        <button className="mc-btn mc-btn--ghost mc-btn--sm mc-btn--icon" onClick={() => remove(s)} title="Eliminar servidor" aria-label="Eliminar servidor"><IconTrash size={14} /></button>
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
                      ["console", "Consola"],
                      ...(can(selected.access, "manage") ? [["settings", "Ajustes"], ["worlds", "Mundos"], ["backups", "Backups"], ["schedules", "Tareas"]] : []),
                      ...(can(selected.access, "files") && selected.flavor === "tshock" ? [["plugins", "Plugins"]] : []),
                      ...(can(selected.access, "files") ? [["files", "Archivos"]] : []),
                      ...(can(selected.access, "owner") ? [["network", "Dominio"]] : []),
                    ] as [typeof tab, string][]).map(([id, label]) => (
                      <button key={id} className={`mcd-tab ${tab === id ? "mcd-tab--active" : ""}`} onClick={() => setTab(id)}>
                        {label}
                      </button>
                    ))}
                  </div>
                  {(tab === "console" || !tabAllowed(tab, selected)) && (
                    <Console key={selected.id} server={selected} canCommand={can(selected.access, "operate")} />
                  )}
                  {tab === "settings" && tabAllowed(tab, selected) && <Settings key={selected.id} server={selected} onSaved={replace} />}
                  {tab === "worlds" && tabAllowed(tab, selected) && <Worlds key={selected.id} server={selected} />}
                  {tab === "plugins" && tabAllowed(tab, selected) && (
                    <TShockPlugins key={selected.id} serverId={selected.id} running={selected.status !== "offline"} />
                  )}
                  {tab === "files" && tabAllowed(tab, selected) && (
                    <div className="mcd-section">
                      <FileManager key={selected.id} apiBase={`/api/terraria/${selected.id}`} rootLabel={selected.name} />
                    </div>
                  )}
                  {tab === "backups" && tabAllowed(tab, selected) && (
                    <BackupsTab key={selected.id} instanceId={selected.id} status={selected.status} game="terraria" />
                  )}
                  {tab === "schedules" && tabAllowed(tab, selected) && (
                    <SchedulesTab key={selected.id} instanceId={selected.id} game="terraria" />
                  )}
                  {tab === "network" && tabAllowed(tab, selected) && <Network key={selected.id} server={selected} onSaved={replace} range={range} />}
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
          onClose={() => setShowCreate(false)}
          onCreated={(s) => {
            setServers((prev) => [...(prev ?? []), s]);
            setSelectedId(s.id);
            setTab("console");
            toast.success(`Servidor "${s.name}" creado: instalando...`);
          }}
        />
      )}
    </DashboardLayout>
  );
}
