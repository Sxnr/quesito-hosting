// =========================================================
// Panel lateral de un jugador: skin, estadísticas, datos y
// todas las acciones (modo de juego, tp, curar, ítems,
// moderación…) sin escribir comandos.
// =========================================================

import { useEffect, useState, type ReactNode } from "react";
import { api, getApiError } from "../../../services/api";
import { toast } from "../../Toast";
import { Skin } from "./skin";
import {
  DIMENSIONS, DIM_LABEL, EFFECTS, GAMEMODES, GAMEMODE_LABEL, ITEMS, ago, hours, pingClass,
  type Detail, type PlayerRow,
} from "./data";

interface Props {
  base: string;                 // /api/minecraft/:id/players
  player: PlayerRow;
  others: PlayerRow[];          // otros conectados (para tp)
  online: boolean;              // servidor encendido
  ping: number | undefined;
  groups: string[];
  canOperate: boolean;
  canManage: boolean;
  admin: boolean;
  onClose: () => void;
  onChanged: () => void;
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="pl-sec">
      <h4 className="pl-sec-title">{title}{hint && <span className="pl-sec-hint">{hint}</span>}</h4>
      {children}
    </section>
  );
}

export default function PlayerDrawer(p: Props) {
  const { player } = p;
  const [detail, setDetail] = useState<Detail | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [tab, setTab] = useState<"acciones" | "estadisticas" | "moderacion">("acciones");

  // Formularios
  const [tpTarget, setTpTarget] = useState("");
  const [coords, setCoords] = useState({ x: "", y: "", z: "", dimension: "minecraft:overworld" });
  const [effect, setEffect] = useState({ effect: "speed", seconds: 60, amplifier: 0 });
  const [item, setItem] = useState({ item: "diamond", count: 1 });
  const [xp, setXp] = useState(5);
  const [msg, setMsg] = useState("");
  const [reason, setReason] = useState("");
  const [group, setGroup] = useState(player.group ?? "");

  useEffect(() => {
    if (!player.uuid) { setDetail(null); return; }
    let alive = true;
    api.get<Detail>(`${p.base}/detail/${player.uuid}`).then((r) => alive && setDetail(r.data)).catch(() => alive && setDetail(null));
    return () => { alive = false; };
  }, [p.base, player.uuid, player.online]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") p.onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [p]);

  const act = async (key: string, body: Record<string, unknown>, confirmText?: string) => {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(key);
    try {
      const r = await api.post(`${p.base}/${encodeURIComponent(player.name)}/action`, body);
      toast.success(r.data.message ?? "Listo");
      p.onChanged();
    } catch (e) { toast.error(getApiError(e)); }
    finally { setBusy(null); }
  };

  const list = async (key: string, action: string, extra: Record<string, unknown> = {}, confirmText?: string) => {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(key);
    try {
      const r = await api.post(`${p.base}/list`, { action, name: player.name, ...extra });
      toast.success(r.data.message ?? "Listo");
      p.onChanged();
    } catch (e) { toast.error(getApiError(e)); }
    finally { setBusy(null); }
  };

  const live = p.online && player.online && p.canOperate;
  const offlineNote = !p.online ? "El servidor está apagado" : !player.online ? `${player.name} no está conectado` : null;
  const d = detail?.data;
  const s = detail?.stats;

  return (
    <div className="pl-drawer-wrap" onClick={p.onClose}>
      <aside className="pl-drawer" role="dialog" aria-label={`Jugador ${player.name}`} onClick={(e) => e.stopPropagation()}>
        <button className="pl-close" onClick={p.onClose} aria-label="Cerrar">✕</button>

        <header className="pl-hero">
          <Skin name={player.name} kind="body" size={72} className="pl-hero-skin" />
          <div className="pl-hero-info">
            <h3>{player.name}</h3>
            <div className="pl-badges">
              {player.online ? <span className="pl-badge pl-badge--on">● Conectado {player.since ? ago(player.since).replace("hace ", "hace ") : ""}</span>
                : <span className="pl-badge">Visto {ago(player.lastSeen)}</span>}
              {p.ping !== undefined && <span className={`pl-ping pl-ping--${pingClass(p.ping)}`}>{p.ping} ms</span>}
              {player.op && <span className="pl-badge pl-badge--op">OP nivel {player.op}</span>}
              {player.group && <span className="pl-badge pl-badge--group">{player.group}</span>}
              {player.whitelisted && <span className="pl-badge pl-badge--wl">En whitelist</span>}
              {player.banned && <span className="pl-badge pl-badge--ban">Baneado</span>}
              {player.bedrock && <span className="pl-badge">Bedrock</span>}
            </div>
            {player.uuid && <code className="pl-uuid" title="UUID">{player.uuid}</code>}
            {p.admin && player.ip && <code className="pl-uuid" title="IP (solo la ven los admin)">IP {player.ip}</code>}
          </div>
        </header>

        {d && (
          <div className="pl-vitals">
            <div><span>Modo</span><b>{d.gamemode ? GAMEMODE_LABEL[d.gamemode] ?? d.gamemode : "—"}</b></div>
            <div><span>Vida</span><b>{d.health !== null ? `❤ ${d.health}/20` : "—"}</b></div>
            <div><span>Hambre</span><b>{d.food !== null ? `🍗 ${d.food}/20` : "—"}</b></div>
            <div><span>Nivel</span><b>{d.xpLevel ?? "—"}</b></div>
            <div className="pl-vitals-wide"><span>Posición</span><b>{d.pos ? `${d.pos.join(", ")} · ${DIM_LABEL[d.dimension ?? ""] ?? d.dimension ?? ""}` : "—"}</b></div>
            <p className="pl-vitals-note">Datos del último guardado del mundo ({ago(d.savedAt)}).</p>
          </div>
        )}

        <div className="pl-tabs" role="tablist">
          {(["acciones", "estadisticas", "moderacion"] as const).map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} className={`pl-tab ${tab === t ? "pl-tab--on" : ""}`} onClick={() => setTab(t)}>
              {t === "acciones" ? "Acciones" : t === "estadisticas" ? "Estadísticas" : "Moderación"}
            </button>
          ))}
        </div>

        {tab === "acciones" && (
          <div className="pl-body">
            {offlineNote && <p className="pl-note">{offlineNote}: las acciones en el juego se activan cuando esté dentro.</p>}
            {!p.canOperate && <p className="pl-note">Tu acceso es solo de lectura en este servidor.</p>}

            <Section title="Modo de juego">
              <div className="pl-modes">
                {GAMEMODES.map((g) => (
                  <button key={g.id} className={`pl-mode ${d?.gamemode === g.id ? "pl-mode--on" : ""}`} disabled={!live || !!busy}
                    title={g.help} onClick={() => act(`gm-${g.id}`, { action: "gamemode", mode: g.id })}>
                    <span className="pl-mode-icon" aria-hidden>{g.icon}</span>{g.label}
                  </button>
                ))}
              </div>
            </Section>

            <Section title="Salud">
              <div className="pl-row">
                <button className="btn btn-ghost btn-sm" disabled={!live || !!busy} onClick={() => act("heal", { action: "heal" })}>❤ Curar</button>
                <button className="btn btn-ghost btn-sm" disabled={!live || !!busy} onClick={() => act("feed", { action: "feed" })}>🍗 Quitar el hambre</button>
                <button className="btn btn-ghost btn-sm" disabled={!live || !!busy} onClick={() => act("effclear", { action: "effect-clear" })}>🧪 Quitar efectos</button>
              </div>
              <div className="pl-form">
                <label>Efecto
                  <select className="input" value={effect.effect} onChange={(e) => setEffect({ ...effect, effect: e.target.value })}>
                    {EFFECTS.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
                  </select>
                </label>
                <label>Segundos<input className="input" type="number" min={1} max={100000} value={effect.seconds} onChange={(e) => setEffect({ ...effect, seconds: Number(e.target.value) })} /></label>
                <label>Nivel<input className="input" type="number" min={1} max={10} value={effect.amplifier + 1} onChange={(e) => setEffect({ ...effect, amplifier: Math.max(0, Number(e.target.value) - 1) })} /></label>
                <button className="btn btn-primary btn-sm" disabled={!live || !!busy} onClick={() => act("effect", { action: "effect", ...effect })}>Dar efecto</button>
              </div>
            </Section>

            <Section title="Teletransporte">
              <div className="pl-row">
                <button className="btn btn-ghost btn-sm" disabled={!live || !!busy} onClick={() => act("tpspawn", { action: "tp-spawn" })}>🏠 Llevar al spawn</button>
              </div>
              {p.others.length > 0 && (
                <div className="pl-form">
                  <label>Jugador
                    <select className="input" value={tpTarget} onChange={(e) => setTpTarget(e.target.value)}>
                      <option value="">Elige…</option>
                      {p.others.map((o) => <option key={o.name} value={o.name}>{o.name}</option>)}
                    </select>
                  </label>
                  <button className="btn btn-ghost btn-sm" disabled={!live || !tpTarget || !!busy} onClick={() => act("tpp", { action: "tp-player", target: tpTarget })}>Ir donde él</button>
                  <button className="btn btn-ghost btn-sm" disabled={!live || !tpTarget || !!busy} onClick={() => act("tph", { action: "tp-here", target: tpTarget })}>Traerlo aquí</button>
                </div>
              )}
              <div className="pl-form">
                {(["x", "y", "z"] as const).map((k) => (
                  <label key={k} className="pl-coord">{k.toUpperCase()}
                    <input className="input" inputMode="decimal" value={coords[k]} placeholder={d?.pos ? String(d.pos["xyz".indexOf(k)]) : "0"}
                      onChange={(e) => setCoords({ ...coords, [k]: e.target.value })} />
                  </label>
                ))}
                <label>Dimensión
                  <select className="input" value={coords.dimension} onChange={(e) => setCoords({ ...coords, dimension: e.target.value })}>
                    {DIMENSIONS.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
                  </select>
                </label>
                <button className="btn btn-primary btn-sm" disabled={!live || !!busy || [coords.x, coords.y, coords.z].some((v) => v.trim() === "" || isNaN(Number(v)))}
                  onClick={() => act("tpc", { action: "tp-coords", ...coords })}>Teletransportar</button>
              </div>
            </Section>

            <Section title="Ítems y experiencia">
              <div className="pl-form">
                <label className="pl-grow">Ítem
                  <input className="input" list="pl-items" value={item.item} onChange={(e) => setItem({ ...item, item: e.target.value })} />
                  <datalist id="pl-items">{ITEMS.map((i) => <option key={i} value={i} />)}</datalist>
                </label>
                <label>Cantidad<input className="input" type="number" min={1} max={6400} value={item.count} onChange={(e) => setItem({ ...item, count: Number(e.target.value) })} /></label>
                <button className="btn btn-primary btn-sm" disabled={!live || !!busy || !item.item.trim()} onClick={() => act("give", { action: "give", ...item })}>Dar</button>
              </div>
              <div className="pl-form">
                <label>Niveles<input className="input" type="number" min={-1000} max={1000} value={xp} onChange={(e) => setXp(Number(e.target.value))} /></label>
                <button className="btn btn-ghost btn-sm" disabled={!live || !!busy || !xp} onClick={() => act("xp", { action: "xp", amount: xp, unit: "levels" })}>✨ {xp >= 0 ? "Dar" : "Quitar"} experiencia</button>
              </div>
              <div className="pl-row pl-row--danger">
                <button className="btn btn-ghost btn-sm" disabled={!live || !!busy} onClick={() => act("clear", { action: "clear" }, `¿Vaciar TODO el inventario de ${player.name}? No se puede deshacer.`)}>🗑️ Vaciar inventario</button>
                <button className="btn btn-ghost btn-sm" disabled={!live || !!busy} onClick={() => act("kill", { action: "kill" }, `¿Matar a ${player.name}? Soltará sus ítems.`)}>💀 Matar</button>
              </div>
            </Section>

            <Section title="Mensajes">
              <div className="pl-form">
                <label className="pl-grow">Texto<input className="input" value={msg} maxLength={256} placeholder="Hola 👋" onChange={(e) => setMsg(e.target.value)} /></label>
                <button className="btn btn-ghost btn-sm" disabled={!live || !!busy || !msg.trim()} onClick={() => act("msg", { action: "msg", text: msg }).then(() => setMsg(""))}>Mensaje privado</button>
                <button className="btn btn-ghost btn-sm" disabled={!live || !!busy || !msg.trim()} onClick={() => act("title", { action: "title", text: msg.slice(0, 60) })}>Título en pantalla</button>
              </div>
            </Section>

            {p.groups.length > 0 && (
              <Section title="Rango" hint="LuckPerms">
                <div className="pl-form">
                  <label className="pl-grow">Grupo
                    <select className="input" value={group} onChange={(e) => setGroup(e.target.value)}>
                      <option value="">Elige…</option>
                      {p.groups.map((g) => <option key={g} value={g}>{g}</option>)}
                    </select>
                  </label>
                  <button className="btn btn-primary btn-sm" disabled={!p.online || !p.canManage || !group || group === player.group || !!busy}
                    onClick={() => act("group", { action: "group", group })}>Cambiar rango</button>
                </div>
              </Section>
            )}
          </div>
        )}

        {tab === "estadisticas" && (
          <div className="pl-body">
            {!s ? <p className="pl-note">Sin estadísticas todavía (se guardan cuando el jugador sale o el mundo se guarda).</p> : (
              <div className="pl-stats">
                {[
                  ["⏱️", "Tiempo jugado", hours(s.playTimeTicks)],
                  ["💀", "Muertes", s.deaths],
                  ["⚔️", "Mobs eliminados", s.mobKills],
                  ["🗡️", "Jugadores eliminados", s.playerKills],
                  ["⛏️", "Bloques picados", s.blocksMined.toLocaleString("es-CL")],
                  ["🛠️", "Ítems fabricados", s.itemsCrafted.toLocaleString("es-CL")],
                  ["👣", "Distancia recorrida", `${(s.distanceCm / 100000).toFixed(1)} km`],
                  ["🦘", "Saltos", s.jumps.toLocaleString("es-CL")],
                  ["💥", "Daño causado", Math.round(s.damageDealt)],
                  ["🩹", "Daño recibido", Math.round(s.damageTaken)],
                  ["🛏️", "Veces que durmió", s.sleptTimes],
                  ["🎣", "Peces pescados", s.fishCaught],
                  ["🤝", "Tratos con aldeanos", s.tradedWithVillager],
                  ["❤️", "Sin morir", s.timeSinceDeathTicks !== null ? hours(s.timeSinceDeathTicks) : "—"],
                ].map(([icon, label, value]) => (
                  <div key={label as string} className="pl-stat"><span className="pl-stat-icon" aria-hidden>{icon}</span><b>{value}</b><span>{label}</span></div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === "moderacion" && (
          <div className="pl-body">
            {!p.canManage && <p className="pl-note">Las listas (OP, whitelist y baneos) requieren el nivel Gestionar.</p>}
            {!p.online && <p className="pl-note">Con el servidor apagado los cambios se guardan y se aplican al encenderlo.</p>}
            <Section title="Permisos">
              <div className="pl-row">
                {player.op
                  ? <button className="btn btn-ghost btn-sm" disabled={!p.canManage || !!busy} onClick={() => list("deop", "deop")}>Quitar OP</button>
                  : <button className="btn btn-ghost btn-sm" disabled={!p.canManage || !!busy} onClick={() => list("op", "op", {}, `¿Hacer OP a ${player.name}? Podrá usar todos los comandos.`)}>👑 Hacer OP</button>}
                {player.whitelisted
                  ? <button className="btn btn-ghost btn-sm" disabled={!p.canManage || !!busy} onClick={() => list("wl", "whitelist-remove")}>Sacar de la whitelist</button>
                  : <button className="btn btn-ghost btn-sm" disabled={!p.canManage || !!busy} onClick={() => list("wl", "whitelist-add")}>✅ Agregar a la whitelist</button>}
              </div>
            </Section>
            <Section title="Sanciones">
              <div className="pl-form">
                <label className="pl-grow">Motivo (opcional)<input className="input" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} placeholder="Ej: grief en el spawn" /></label>
              </div>
              <div className="pl-row pl-row--danger">
                <button className="btn btn-ghost btn-sm" disabled={!live || !!busy} onClick={() => act("kick", { action: "kick", reason })}>👢 Expulsar</button>
                {player.banned
                  ? <button className="btn btn-ghost btn-sm" disabled={!p.canManage || !!busy} onClick={() => list("ban", "pardon")}>Quitar baneo</button>
                  : <button className="btn btn-ghost btn-sm" disabled={!p.canManage || !!busy} onClick={() => list("ban", "ban", { reason }, `¿Banear a ${player.name}?`)}>🚫 Banear</button>}
                {p.admin && p.online && player.online && (
                  <button className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => list("banip", "ban-ip", { reason }, `¿Banear la IP de ${player.name}? Nadie más podrá entrar desde esa conexión.`)}>🌐 Banear IP</button>
                )}
              </div>
              {player.banned && (
                <p className="pl-note">Baneado {player.banned.created ? `el ${player.banned.created.slice(0, 10)}` : ""}{player.banned.reason ? ` · “${player.banned.reason}”` : ""}{player.banned.source ? ` · por ${player.banned.source}` : ""}</p>
              )}
            </Section>
          </div>
        )}
      </aside>
    </div>
  );
}
