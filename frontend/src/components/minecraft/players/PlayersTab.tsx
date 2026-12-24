// =========================================================
// PESTAÑA JUGADORES — Quién está conectado, su skin, rango y
// ping; whitelist, OPs y baneos; y un panel por jugador con
// todas las acciones para no escribir comandos.
// =========================================================

import { useCallback, useEffect, useMemo, useState } from "react";
import { api, getApiError } from "../../../services/api";
import { toast } from "../../Toast";
import { can, type Access } from "../../../utils/access";
import { Skin } from "./skin";
import PlayerDrawer from "./PlayerDrawer";
import { ago, pingClass, type PlayerRow, type Snapshot } from "./data";

type Filter = "todos" | "conectados" | "op" | "whitelist" | "baneados";

const FILTERS: { id: Filter; label: string }[] = [
  { id: "todos", label: "Todos" },
  { id: "conectados", label: "Conectados" },
  { id: "op", label: "OP" },
  { id: "whitelist", label: "Whitelist" },
  { id: "baneados", label: "Baneados" },
];

export default function PlayersTab({ instanceId, access }: { instanceId: number; access?: Access }) {
  const base = `/api/minecraft/${instanceId}/players`;
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pings, setPings] = useState<Record<string, number>>({});
  const [groups, setGroups] = useState<string[]>([]);
  const [filter, setFilter] = useState<Filter>("todos");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [say, setSay] = useState("");
  const [add, setAdd] = useState({ name: "", action: "whitelist-add" });
  const [busy, setBusy] = useState<string | null>(null);

  const canOperate = can(access, "operate");
  const canManage = can(access, "manage");
  const canFiles = can(access, "files");
  const admin = can(access, "owner");

  const load = useCallback(async () => {
    try {
      const r = await api.get<Snapshot>(base);
      setSnap(r.data);
      setError(null);
    } catch (e) { setError(getApiError(e)); }
  }, [base]);

  useEffect(() => {
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [load]);

  // Ping cada 15 s (con spark y el servidor encendido)
  const online = snap?.online ?? false;
  const spark = snap?.spark ?? false;
  const anyOnline = snap?.players.some((p) => p.online) ?? false;
  useEffect(() => {
    if (!online || !spark || !anyOnline) { setPings({}); return; }
    let alive = true;
    const tick = () => api.get<{ pings: Record<string, number> }>(`${base}/ping`).then((r) => alive && setPings(r.data.pings)).catch(() => undefined);
    tick();
    const t = setInterval(tick, 15000);
    return () => { alive = false; clearInterval(t); };
  }, [base, online, spark, anyOnline]);

  const luckperms = snap?.luckperms ?? false;
  useEffect(() => {
    if (!online || !luckperms) { setGroups([]); return; }
    api.get<{ groups: string[] }>(`${base}/groups`).then((r) => setGroups(r.data.groups)).catch(() => setGroups([]));
  }, [base, online, luckperms]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (snap?.players ?? []).filter((p) =>
      (!q || p.name.toLowerCase().includes(q) || (p.group ?? "").includes(q)) &&
      (filter === "todos" || (filter === "conectados" && p.online) || (filter === "op" && p.op) ||
        (filter === "whitelist" && p.whitelisted) || (filter === "baneados" && p.banned)));
  }, [snap, filter, query]);

  const count = (f: Filter) => (snap?.players ?? []).filter((p) =>
    f === "todos" || (f === "conectados" && p.online) || (f === "op" && p.op) || (f === "whitelist" && p.whitelisted) || (f === "baneados" && p.banned)).length;

  const run = async (key: string, fn: () => Promise<{ data: { message?: string } }>) => {
    setBusy(key);
    try { const r = await fn(); toast.success(r.data.message ?? "Listo"); await load(); }
    catch (e) { toast.error(getApiError(e)); }
    finally { setBusy(null); }
  };

  if (error && !snap) return <div className="mcd-section"><p className="pl-note">{error}</p></div>;
  if (!snap) return <div className="mcd-section"><div className="skeleton" style={{ height: 160, borderRadius: 12 }} /></div>;

  const onlineCount = snap.players.filter((p) => p.online).length;
  const selected = open ? snap.players.find((p) => p.name === open) ?? null : null;

  return (
    <div className="pl">
      {/* ── Resumen ── */}
      <div className="pl-top">
        <div className="pl-count">
          <span className={`pl-count-dot ${online ? "pl-count-dot--on" : ""}`} aria-hidden />
          <b>{onlineCount}</b><span>/ {snap.maxPlayers} conectados</span>
          {!online && <span className="pl-muted">· servidor apagado</span>}
        </div>
        <label className={`pl-switch ${!canManage ? "pl-switch--off" : ""}`} title="Si está activa, solo entran los jugadores de la lista">
          <input type="checkbox" checked={snap.whitelistEnabled} disabled={!canManage || !!busy}
            onChange={(e) => run("wl", () => api.put(`${base}/whitelist`, { enabled: e.target.checked }))} />
          <span className="pl-switch-track" aria-hidden><span /></span>
          Whitelist {snap.whitelistEnabled ? "activa" : "apagada"}
        </label>
        {snap.gravesSupported && (
          <label className={`pl-switch ${!canFiles ? "pl-switch--off" : ""}`} title="Al morir, los ítems quedan guardados en una tumba en vez de caer al suelo">
            <input type="checkbox" checked={snap.graves} disabled={!canFiles || !!busy}
              onChange={(e) => run("graves", () => api.put(`${base}/graves`, { enabled: e.target.checked }))} />
            <span className="pl-switch-track" aria-hidden><span /></span>
            {busy === "graves" ? "Instalando…" : "Recuperar ítems al morir"}
          </label>
        )}
      </div>

      {!snap.onlineMode && (
        <p className="pl-hint">🔓 Modo sin cuenta premium (online-mode=false): cualquiera puede entrar con cualquier nombre. Usa la whitelist para cuidar el servidor.</p>
      )}
      {online && !snap.spark && anyOnline && (
        <p className="pl-hint">📶 Para ver el ping de cada jugador instala <b>spark</b> desde la pestaña Mods/Plugins (Paper y Purpur 1.21+ ya lo traen).</p>
      )}

      {/* ── Mensaje a todos ── */}
      {canOperate && (
        <form className="pl-say" onSubmit={(e) => { e.preventDefault(); if (say.trim()) run("say", () => api.post(`${base}/say`, { text: say })).then(() => setSay("")); }}>
          <input className="input" value={say} maxLength={256} placeholder={online ? "Mensaje para todos en el chat…" : "Enciende el servidor para mandar mensajes"} disabled={!online} onChange={(e) => setSay(e.target.value)} />
          <button className="btn btn-primary btn-sm" disabled={!online || !say.trim() || !!busy}>📣 Enviar</button>
        </form>
      )}

      {/* ── Filtros ── */}
      <div className="pl-bar">
        <div className="pl-chips" role="tablist">
          {FILTERS.map((f) => (
            <button key={f.id} role="tab" aria-selected={filter === f.id} className={`pl-chip ${filter === f.id ? "pl-chip--on" : ""}`} onClick={() => setFilter(f.id)}>
              {f.label}<span>{count(f.id)}</span>
            </button>
          ))}
        </div>
        <input className="input pl-search" type="search" placeholder="Buscar jugador…" value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>

      {/* ── Lista ── */}
      {shown.length === 0 ? (
        <div className="pl-empty">
          {snap.players.length === 0 ? "Todavía no ha entrado nadie. Cuando alguien se conecte aparecerá aquí con su skin." : "Nadie coincide con el filtro."}
        </div>
      ) : (
        <div className="pl-grid">
          {shown.map((p: PlayerRow) => (
            <button key={p.name} className={`pl-card ${p.online ? "pl-card--on" : ""} ${p.banned ? "pl-card--ban" : ""}`} onClick={() => setOpen(p.name)}>
              <Skin name={p.name} size={44} />
              <span className="pl-card-main">
                <span className="pl-card-name">{p.name}</span>
                <span className="pl-card-sub">{p.online ? `Conectado ${ago(p.since)}` : `Visto ${ago(p.lastSeen)}`}</span>
                <span className="pl-badges">
                  {p.op && <span className="pl-badge pl-badge--op">OP {p.op}</span>}
                  {p.group && <span className="pl-badge pl-badge--group">{p.group}</span>}
                  {p.whitelisted && <span className="pl-badge pl-badge--wl">WL</span>}
                  {p.banned && <span className="pl-badge pl-badge--ban">Baneado</span>}
                  {p.bedrock && <span className="pl-badge">Bedrock</span>}
                </span>
              </span>
              {pings[p.name] !== undefined && <span className={`pl-ping pl-ping--${pingClass(pings[p.name])}`}>{pings[p.name]} ms</span>}
            </button>
          ))}
        </div>
      )}

      {/* ── Agregar a una lista ── */}
      {canManage && (
        <form className="pl-add" onSubmit={(e) => {
          e.preventDefault();
          if (!add.name.trim()) return;
          run("add", () => api.post(`${base}/list`, { action: add.action, name: add.name.trim() })).then(() => setAdd({ ...add, name: "" }));
        }}>
          <span className="pl-add-title">Agregar a alguien que aún no ha entrado</span>
          <input className="input" value={add.name} maxLength={17} placeholder="Nombre de Minecraft" onChange={(e) => setAdd({ ...add, name: e.target.value })} />
          <select className="input" value={add.action} onChange={(e) => setAdd({ ...add, action: e.target.value })}>
            <option value="whitelist-add">a la whitelist</option>
            <option value="op">como OP</option>
            <option value="ban">a los baneados</option>
          </select>
          <button className="btn btn-primary btn-sm" disabled={!add.name.trim() || !!busy}>Agregar</button>
        </form>
      )}

      {/* ── IPs baneadas (solo admin) ── */}
      {admin && snap.ipBans.length > 0 && (
        <div className="pl-ipbans">
          <h4>IPs baneadas</h4>
          {snap.ipBans.map((b) => (
            <div key={b.ip} className="pl-ipban">
              <code>{b.ip}</code><span>{b.reason}</span>
              <button className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => run(`pip-${b.ip}`, () => api.post(`${base}/list`, { action: "pardon-ip", name: b.ip }))}>Quitar</button>
            </div>
          ))}
        </div>
      )}

      {selected && (
        <PlayerDrawer
          base={base}
          player={selected}
          others={snap.players.filter((o) => o.online && o.name !== selected.name)}
          online={online}
          ping={pings[selected.name]}
          groups={groups}
          canOperate={canOperate}
          canManage={canManage}
          admin={admin}
          onClose={() => setOpen(null)}
          onChanged={load}
        />
      )}
    </div>
  );
}
