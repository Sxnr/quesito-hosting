// =========================================================
// PESTAÑA TAREAS — Backups automáticos, reinicios con aviso
// en el chat, encendido/apagado y comandos programados.
// =========================================================

import { useCallback, useEffect, useState } from "react";
import { api, getApiError } from "../../services/api";
import { toast } from "../Toast";

type Action = "backup" | "restart" | "stop" | "start" | "command";

interface Schedule {
  id: number;
  name: string;
  cron: string;
  action: Action;
  command: string | null;
  scope: "world" | "full";
  keep: number;
  warn_minutes: number;
  only_if_online: boolean;
  enabled: boolean;
  last_run_at: string | null;
  last_status: "ok" | "error" | "skipped" | null;
  last_message: string | null;
  next_run: string | null;
}

const ACTION_LABEL: Record<Action, string> = {
  backup: "Backup",
  restart: "Reiniciar",
  stop: "Apagar",
  start: "Encender",
  command: "Comando",
};

const DAYS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

// Frecuencias simples → cron. "custom" deja escribir el cron a mano.
type Freq = "daily" | "weekly" | "hours" | "hourly" | "custom";

function buildCron(freq: Freq, time: string, day: number, hours: number, custom: string) {
  const [h, m] = time.split(":").map((x) => parseInt(x) || 0);
  switch (freq) {
    case "daily":
      return `${m} ${h} * * *`;
    case "weekly":
      return `${m} ${h} * * ${day}`;
    case "hours":
      return `${m} */${hours} * * *`;
    case "hourly":
      return `${m} * * * *`;
    default:
      return custom.trim();
  }
}

// Descripción legible de un cron (para los casos comunes)
function describeCron(cron: string) {
  const p = cron.trim().split(/\s+/);
  if (p.length !== 5) return cron;
  const [mi, ho, dom, mon, dow] = p;
  const pad = (x: string) => x.padStart(2, "0");
  if (/^\d+$/.test(mi) && /^\d+$/.test(ho) && dom === "*" && mon === "*") {
    if (dow === "*") return `Todos los días a las ${pad(ho)}:${pad(mi)}`;
    if (/^\d$/.test(dow)) return `Cada ${DAYS[Number(dow) % 7]} a las ${pad(ho)}:${pad(mi)}`;
  }
  if (/^\d+$/.test(mi) && /^\*\/\d+$/.test(ho) && dom === "*" && mon === "*" && dow === "*")
    return `Cada ${ho.slice(2)} horas (minuto ${mi})`;
  if (/^\d+$/.test(mi) && ho === "*" && dom === "*" && mon === "*" && dow === "*")
    return `Cada hora (minuto ${mi})`;
  return cron;
}

const fmtDate = (s: string) =>
  new Date(s).toLocaleString("es-CL", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

const EMPTY = {
  name: "",
  action: "backup" as Action,
  freq: "daily" as Freq,
  time: "04:00",
  day: 1,
  hours: 6,
  custom: "0 4 * * *",
  command: "",
  scope: "world" as "world" | "full",
  keep: 7,
  warn_minutes: 5,
  only_if_online: false,
};

type Game = "minecraft" | "terraria" | "teamspeak" | "bots";

function ScheduleForm({
  instanceId,
  game,
  onSaved,
  onCancel,
}: {
  instanceId: number;
  game: Game;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [f, setF] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const set = <K extends keyof typeof EMPTY>(k: K, v: (typeof EMPTY)[K]) => setF((p) => ({ ...p, [k]: v }));
  const cron = buildCron(f.freq, f.time, f.day, f.hours, f.custom);

  const save = async () => {
    setSaving(true);
    try {
      await api.post(`/api/${game}/${instanceId}/schedules`, {
        name: f.name.trim() || `${ACTION_LABEL[f.action]} — ${describeCron(cron)}`,
        cron,
        action: f.action,
        command: f.command,
        scope: f.scope,
        keep: f.keep,
        warn_minutes: game === "bots" ? 0 : f.warn_minutes,
        only_if_online: f.only_if_online,
      });
      toast.success("Tarea creada");
      onSaved();
    } catch (err) {
      toast.error(getApiError(err, "No se pudo crear la tarea"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mcd-section">
      <h2 className="mcd-section-title">Nueva tarea</h2>
      <div className="mcd-config-grid">
        <div className="mcd-form-row">
          <label>Qué hacer</label>
          <select value={f.action} onChange={(e) => set("action", e.target.value as Action)}>
            <option value="backup">Hacer un backup</option>
            <option value="restart">{game === "bots" ? "Reiniciar" : `Reiniciar (con aviso${game === "teamspeak" ? " a los conectados" : " en el chat"})`}</option>
            <option value="stop">{game === "bots" ? "Apagar" : "Apagar (con aviso en el chat)"}</option>
            <option value="start">Encender</option>
            {game !== "teamspeak" && game !== "bots" && <option value="command">Enviar un comando</option>}
          </select>
        </div>
        <div className="mcd-form-row">
          <label>Cada cuánto</label>
          <select value={f.freq} onChange={(e) => set("freq", e.target.value as Freq)}>
            <option value="daily">Todos los días</option>
            <option value="weekly">Una vez por semana</option>
            <option value="hours">Cada N horas</option>
            <option value="hourly">Cada hora</option>
            <option value="custom">Personalizado (cron)</option>
          </select>
        </div>

        {(f.freq === "daily" || f.freq === "weekly") && (
          <div className="mcd-form-row">
            <label>Hora</label>
            <input type="time" value={f.time} onChange={(e) => set("time", e.target.value)} />
          </div>
        )}
        {f.freq === "weekly" && (
          <div className="mcd-form-row">
            <label>Día</label>
            <select value={f.day} onChange={(e) => set("day", parseInt(e.target.value))}>
              {DAYS.map((d, i) => (
                <option key={d} value={i}>
                  {d}
                </option>
              ))}
            </select>
          </div>
        )}
        {f.freq === "hours" && (
          <div className="mcd-form-row">
            <label>Cada</label>
            <select value={f.hours} onChange={(e) => set("hours", parseInt(e.target.value))}>
              {[2, 3, 4, 6, 8, 12].map((h) => (
                <option key={h} value={h}>
                  {h} horas
                </option>
              ))}
            </select>
          </div>
        )}
        {f.freq === "custom" && (
          <div className="mcd-form-row">
            <label>Cron (min hora díaMes mes díaSemana)</label>
            <input
              className="mcd-mono-input"
              value={f.custom}
              onChange={(e) => set("custom", e.target.value)}
              spellCheck={false}
            />
          </div>
        )}

        {f.action === "backup" && (
          <>
            <div className="mcd-form-row">
              <label>Qué guardar</label>
              <select value={f.scope} onChange={(e) => set("scope", e.target.value as "world" | "full")}>
                <option value="world">{game === "bots" ? "Archivos del bot y .env" : game === "teamspeak" ? "Datos (canales, permisos)" : game === "terraria" ? "Solo los mundos" : "Solo el mundo"}</option>
                <option value="full">{game === "bots" ? "Completo (+ historial de git)" : game === "teamspeak" ? "Completo (+ archivos subidos)" : "Servidor completo"}</option>
              </select>
            </div>
            <div className="mcd-form-row">
              <label>Conservar los últimos</label>
              <select value={f.keep} onChange={(e) => set("keep", parseInt(e.target.value))}>
                {[3, 5, 7, 14, 30].map((n) => (
                  <option key={n} value={n}>
                    {n} backups
                  </option>
                ))}
              </select>
            </div>
          </>
        )}

        {game !== "bots" && (f.action === "restart" || f.action === "stop") && (
          <div className="mcd-form-row">
            <label>Avisar en el chat antes</label>
            <select value={f.warn_minutes} onChange={(e) => set("warn_minutes", parseInt(e.target.value))}>
              <option value={0}>Sin aviso</option>
              {[1, 5, 10, 15].map((n) => (
                <option key={n} value={n}>
                  {n} minuto{n === 1 ? "" : "s"}
                </option>
              ))}
            </select>
          </div>
        )}

        {f.action === "command" && (
          <div className="mcd-form-row mcd-form-row--full">
            <label>Comando (sin /)</label>
            <input
              className="mcd-mono-input"
              value={f.command}
              onChange={(e) => set("command", e.target.value)}
              placeholder="say ¡Recuerden votar por el servidor!"
              spellCheck={false}
            />
          </div>
        )}

        <div className="mcd-form-row mcd-form-row--full">
          <label>
            Nombre <span className="mcd-optional">(opcional)</span>
          </label>
          <input
            value={f.name}
            onChange={(e) => set("name", e.target.value)}
            placeholder={`${ACTION_LABEL[f.action]} — ${describeCron(cron)}`}
          />
        </div>
      </div>

      {f.action === "backup" && (
        <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, marginTop: 8 }}>
          <input
            type="checkbox"
            checked={f.only_if_online}
            onChange={(e) => set("only_if_online", e.target.checked)}
          />
          {game === "bots" ? "Solo si el bot está encendido" : "Solo si el servidor está encendido (si está apagado, el mundo no cambió)"}
        </label>
      )}

      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 12 }}>
        <button className="mc-btn mc-btn--ghost" onClick={onCancel}>
          Cancelar
        </button>
        <button className="mc-btn mc-btn--primary" onClick={save} disabled={saving || !cron}>
          {saving ? "Guardando..." : "Crear tarea"}
        </button>
      </div>
    </div>
  );
}

export default function SchedulesTab({
  instanceId,
  game = "minecraft",
}: {
  instanceId: number;
  game?: Game;
}) {
  const [list, setList] = useState<Schedule[] | null>(null);
  const [tz, setTz] = useState("");
  const [adding, setAdding] = useState(false);

  const load = useCallback(() => {
    api
      .get(`/api/${game}/${instanceId}/schedules`)
      .then((r) => {
        setList(r.data.schedules);
        setTz(r.data.timezone);
      })
      .catch((err) => {
        setList([]);
        toast.error(getApiError(err, "No se pudieron cargar las tareas"));
      });
  }, [instanceId, game]);

  useEffect(load, [load]);

  const toggle = async (s: Schedule) => {
    try {
      await api.put(`/api/${game}/schedules/${s.id}`, { enabled: !s.enabled });
      load();
    } catch (err) {
      toast.error(getApiError(err));
    }
  };

  const run = async (s: Schedule) => {
    if (
      (s.action === "restart" || s.action === "stop") &&
      !window.confirm(`¿Ejecutar "${s.name}" ahora? El servidor se ${s.action === "restart" ? "reiniciará" : "apagará"}.`)
    )
      return;
    try {
      await api.post(`/api/${game}/schedules/${s.id}/run`);
      toast.info("Tarea en ejecución");
      setTimeout(load, 3000);
    } catch (err) {
      toast.error(getApiError(err));
    }
  };

  const remove = async (s: Schedule) => {
    if (!window.confirm(`¿Borrar la tarea "${s.name}"?`)) return;
    try {
      await api.delete(`/api/${game}/schedules/${s.id}`);
      load();
    } catch (err) {
      toast.error(getApiError(err));
    }
  };

  return (
    <div className="mcd-tab-content">
      {adding ? (
        <ScheduleForm
          instanceId={instanceId}
          game={game}
          onCancel={() => setAdding(false)}
          onSaved={() => {
            setAdding(false);
            load();
          }}
        />
      ) : null}

      <div className="mcd-section">
        <div className="mcd-section-header">
          <h2 className="mcd-section-title">Tareas programadas</h2>
          {!adding && (
            <button className="mc-btn mc-btn--primary" onClick={() => setAdding(true)}>
              + Nueva tarea
            </button>
          )}
        </div>
        <p className="mcd-empty-text" style={{ marginTop: 0 }}>
          Horarios en la zona {tz || "del servidor"}. Recomendado: un backup diario de madrugada
          {game === "bots" ? ". Los bots se reinician sin aviso (no tienen chat)." : game === "teamspeak" ? ". Los avisos de reinicio llegan como mensaje a todos los conectados." : game === "terraria" ? "." : " y un reinicio diario para liberar memoria (sobre todo con modpacks)."}
        </p>

        {list === null && <p className="mcd-empty-text">Cargando...</p>}
        {list?.length === 0 && !adding && <p className="mcd-empty-text">No hay tareas todavía.</p>}

        {list && list.length > 0 && (
          <div className="mcd-files-list">
            {list.map((s) => (
              <div
                key={s.id}
                className="mcd-file-row"
                style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", opacity: s.enabled ? 1 : 0.55 }}
              >
                <div style={{ flex: "1 1 240px", minWidth: 0 }}>
                  <div style={{ fontWeight: 600 }}>
                    {s.name} <span style={{ fontSize: 12, opacity: 0.6 }}>· {ACTION_LABEL[s.action]}</span>
                  </div>
                  <div style={{ fontSize: 12, opacity: 0.75 }}>
                    {describeCron(s.cron)}
                    {s.action === "backup" && ` · conserva ${s.keep}`}
                    {(s.action === "restart" || s.action === "stop") && s.warn_minutes > 0 && ` · aviso ${s.warn_minutes} min`}
                    {s.enabled && s.next_run && ` · próxima: ${fmtDate(s.next_run)}`}
                  </div>
                  {s.last_run_at && (
                    <div
                      style={{
                        fontSize: 12,
                        color: s.last_status === "error" ? "#ef4444" : s.last_status === "ok" ? "#22c55e" : undefined,
                        opacity: s.last_status === "skipped" ? 0.6 : 1,
                      }}
                    >
                      Última: {fmtDate(s.last_run_at)} — {s.last_message}
                    </div>
                  )}
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  <button className="mc-btn mc-btn--ghost mc-btn--sm" onClick={() => toggle(s)}>
                    {s.enabled ? "Pausar" : "Activar"}
                  </button>
                  <button className="mc-btn mc-btn--ghost mc-btn--sm" onClick={() => run(s)}>
                    Ejecutar ahora
                  </button>
                  <button className="mc-btn mc-btn--danger mc-btn--sm" onClick={() => remove(s)}>
                    Borrar
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
