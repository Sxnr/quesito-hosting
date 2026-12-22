// =========================================================
// PESTAÑA BACKUPS — Crear, descargar, restaurar y borrar
// copias del mundo (o del servidor completo).
// =========================================================

import { useCallback, useEffect, useRef, useState } from "react";
import { api, getApiError } from "../../services/api";
import { toast } from "../Toast";

interface Backup {
  id: number;
  file_name: string;
  size_bytes: string;
  scope: "world" | "full" | "addons";
  kind: "manual" | "scheduled" | "pre-restore" | "pre-change";
  note: string | null;
  created_at: string;
  verified_at?: string | null;
  verify_ok?: boolean | null;
  verify_msg?: string | null;
  offsite_at?: string | null;
}

const KIND_LABEL: Record<Backup["kind"], string> = {
  manual: "Manual",
  scheduled: "Programado",
  "pre-restore": "Antes de restaurar",
  "pre-change": "Antes de un cambio",
};

function fmtBytes(n: number) {
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1)} GB`;
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

type Game = "minecraft" | "terraria" | "teamspeak" | "bots";

// Textos de cada juego: [solo datos, completo, etiqueta corta de "solo datos", explicación]
const TEXTS: Record<Game, { world: string; full: string; short: string; help: string }> = {
  minecraft: {
    world: "Solo el mundo",
    full: "Servidor completo (mods, config, mundo)",
    short: "Mundo",
    help: "Si el servidor está encendido, el backup se hace en caliente (se pausa el guardado unos segundos, los jugadores no se desconectan).",
  },
  terraria: {
    world: "Solo los mundos",
    full: "Servidor completo (mundos, ajustes, TShock)",
    short: "Mundo",
    help: "Si el servidor está encendido, primero se guarda el mundo y luego se copia (los jugadores no se desconectan).",
  },
  teamspeak: {
    world: "Datos (canales, grupos, permisos)",
    full: "Completo (datos + archivos subidos)",
    short: "Datos",
    help: "Guarda canales, grupos, permisos, usuarios registrados y baneos. Se puede hacer con el servidor encendido (nadie se desconecta); para restaurar hay que apagarlo.",
  },
  bots: {
    world: "Archivos del bot y .env",
    full: "Completo (+ historial de git)",
    short: "Archivos",
    help: "Guarda el código, los datos y el .env del bot (sin node_modules ni .venv: se reinstalan solos). Se puede hacer con el bot encendido; para restaurar hay que apagarlo.",
  },
};

interface Mirror {
  dir: string;
  ok: boolean;
  sameDisk: boolean | null;
  freeBytes: number | null;
  last: { at: string; ok: boolean; message: string } | null;
}

const fmtDate = (s: string) =>
  new Date(s).toLocaleString("es-CL", { dateStyle: "medium", timeStyle: "short" });

export default function BackupsTab({
  instanceId,
  status,
  game = "minecraft",
}: {
  instanceId: number;
  status: string;
  game?: Game;
}) {
  const t = TEXTS[game];
  const [backups, setBackups] = useState<Backup[] | null>(null);
  const [disk, setDisk] = useState<{ freeBytes: number; totalBytes: number; mirror?: Mirror | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [scope, setScope] = useState<"world" | "full">("world");
  const [working, setWorking] = useState<string | null>(null);

  const wasBusy = useRef(false);

  const load = useCallback(() => {
    api
      .get(`/api/${game}/${instanceId}/backups`)
      .then((r) => {
        setBackups(r.data.backups);
        setDisk(r.data.disk);
        setBusy(r.data.busy);
        // Terminó una operación en segundo plano: avisa el resultado
        if (wasBusy.current && !r.data.busy && r.data.last) {
          if (r.data.last.ok) toast.success(r.data.last.message);
          else toast.error(r.data.last.message);
          setWorking(null);
        }
        wasBusy.current = r.data.busy;
      })
      .catch((err) => {
        setBackups([]);
        toast.error(getApiError(err, "No se pudieron cargar los backups"));
      });
  }, [instanceId, game]);

  useEffect(load, [load]);

  // Mientras hay un backup/restauración en curso, refresca cada 3 s
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [busy, load]);

  const create = async () => {
    setWorking("create");
    try {
      await api.post(`/api/${game}/${instanceId}/backups`, { scope });
      wasBusy.current = true;
      setBusy(true);
      toast.info("Creando backup... puede tardar si el mundo es grande");
    } catch (err) {
      toast.error(getApiError(err, "No se pudo iniciar el backup"));
      setWorking(null);
    }
  };

  const download = async (b: Backup) => {
    try {
      const r = await api.post(`/api/${game}/backups/${b.id}/download-link`);
      const base = import.meta.env.VITE_API_URL ?? "http://localhost:3001";
      window.location.assign(`${base}${r.data.url}`);
    } catch (err) {
      toast.error(getApiError(err, "No se pudo descargar"));
    }
  };

  const restore = async (b: Backup) => {
    if (status !== "offline") {
      toast.error(game === "bots" ? "Apaga el bot antes de restaurar" : "Apaga el servidor antes de restaurar");
      return;
    }
    const ok = window.confirm(
      `¿Restaurar el backup del ${fmtDate(b.created_at)}?\n\n` +
        (game === "bots"
          ? "Se reemplazarán los archivos y el .env del bot por los del backup (las dependencias se conservan). "
          : `Se reemplazará ${b.scope === "world" ? "el mundo actual" : b.scope === "addons" ? "los mods y plugins actuales" : "todo el servidor"} por el del backup. `) +
        `Antes se guardará una copia de lo actual ("Antes de restaurar").`,
    );
    if (!ok) return;
    setWorking(`restore-${b.id}`);
    try {
      await api.post(`/api/${game}/backups/${b.id}/restore`, {});
      wasBusy.current = true;
      setBusy(true);
      toast.info("Restaurando backup...");
    } catch (err) {
      toast.error(getApiError(err, "No se pudo restaurar"));
      setWorking(null);
    }
  };

  const verify = async (b: Backup) => {
    setWorking(`verify-${b.id}`);
    try {
      const r = await api.post<{ ok: boolean; message: string }>(`/api/${game}/backups/${b.id}/verify`, {}, { timeout: 0 });
      if (r.data.ok) toast.success(`Backup sano: ${r.data.message}`);
      else toast.error(`Problema: ${r.data.message}`);
      setBackups((prev) => prev?.map((x) => x.id === b.id
        ? { ...x, verify_ok: r.data.ok, verify_msg: r.data.message, verified_at: new Date().toISOString() } : x) ?? null);
    } catch (err) {
      toast.error(getApiError(err, "No se pudo verificar"));
    } finally {
      setWorking(null);
    }
  };

  const remove = async (b: Backup) => {
    if (!window.confirm(`¿Borrar el backup del ${fmtDate(b.created_at)}? No se puede deshacer.`)) return;
    try {
      await api.delete(`/api/${game}/backups/${b.id}`);
      setBackups((prev) => prev?.filter((x) => x.id !== b.id) ?? null);
    } catch (err) {
      toast.error(getApiError(err, "No se pudo borrar"));
    }
  };

  const total = backups?.reduce((acc, b) => acc + Number(b.size_bytes), 0) ?? 0;

  return (
    <div className="mcd-tab-content">
      <div className="mcd-section">
        <div className="mcd-section-header">
          <h2 className="mcd-section-title">Backups</h2>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <select
              className="mcd-search"
              style={{ width: "auto" }}
              value={scope}
              onChange={(e) => setScope(e.target.value as "world" | "full")}
            >
              <option value="world">{t.world}</option>
              <option value="full">{t.full}</option>
            </select>
            <button
              className="mc-btn mc-btn--primary"
              onClick={create}
              disabled={!!working || busy}
            >
              {busy ? (working?.startsWith("restore") ? "Restaurando..." : "Trabajando...") : "Crear backup ahora"}
            </button>
          </div>
        </div>

        <p className="mcd-empty-text" style={{ marginTop: 0 }}>
          {t.help}
          {disk && (
            <>
              {" "}
              Espacio libre en disco: <strong>{fmtBytes(disk.freeBytes)}</strong> de {fmtBytes(disk.totalBytes)}.
            </>
          )}
          {backups && backups.length > 0 && <> Estos backups ocupan {fmtBytes(total)}.</>}
        </p>

        {disk?.mirror && (
          <p className={`mcd-mirror ${disk.mirror.ok && disk.mirror.last?.ok !== false ? "" : "mcd-mirror--bad"}`}>
            💾 Copia en otro disco: <code>{disk.mirror.dir}</code>
            {!disk.mirror.ok
              ? " — no está disponible (¿el disco está montado?). Los backups se siguen haciendo, pero sin copia."
              : disk.mirror.freeBytes !== null && <> · libre {fmtBytes(disk.mirror.freeBytes)}</>}
            {disk.mirror.ok && disk.mirror.sameDisk && " · ⚠️ está en el mismo disco que los backups, no protege si el disco falla."}
            {disk.mirror.last && !disk.mirror.last.ok && <> · ⚠️ {disk.mirror.last.message}</>}
          </p>
        )}

        {backups === null && <p className="mcd-empty-text">Cargando...</p>}
        {backups?.length === 0 && (
          <p className="mcd-empty-text">
            Todavía no hay backups. Crea uno ahora o programa uno diario en la pestaña Tareas.
          </p>
        )}

        {backups && backups.length > 0 && (
          <div className="mcd-files-list">
            {backups.map((b) => (
              <div
                key={b.id}
                className="mcd-file-row"
                style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}
              >
                <div style={{ flex: "1 1 220px", minWidth: 0 }}>
                  <div style={{ fontWeight: 600 }}>{fmtDate(b.created_at)}</div>
                  <div style={{ fontSize: 12, opacity: 0.7 }}>
                    {KIND_LABEL[b.kind]} · {b.scope === "world" ? t.short : b.scope === "addons" ? "Mods y plugins" : "Completo"} ·{" "}
                    {fmtBytes(Number(b.size_bytes))}
                    {b.note ? ` · ${b.note}` : ""}
                  </div>
                  <div className="bk-tags">
                    {b.verify_ok === true && (
                      <span className="bk-tag bk-tag--ok" title={`${b.verify_msg ?? ""} · revisado ${b.verified_at ? fmtDate(b.verified_at) : ""}`}>✓ Verificado</span>
                    )}
                    {b.verify_ok === false && (
                      <span className="bk-tag bk-tag--bad" title={b.verify_msg ?? ""}>✗ Dañado: {b.verify_msg}</span>
                    )}
                    {b.offsite_at && <span className="bk-tag" title={`Subido ${fmtDate(b.offsite_at)}`}>☁ Fuera de casa</span>}
                  </div>
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <button className="mc-btn mc-btn--ghost mc-btn--sm" onClick={() => verify(b)} disabled={!!working}
                    title="Comprueba que el archivo se pueda leer entero y no haya cambiado">
                    {working === `verify-${b.id}` ? "Verificando..." : "Verificar"}
                  </button>
                  <button className="mc-btn mc-btn--ghost mc-btn--sm" onClick={() => download(b)}>
                    Descargar
                  </button>
                  <button
                    className="mc-btn mc-btn--warning mc-btn--sm"
                    onClick={() => restore(b)}
                    disabled={!!working}
                    title={status !== "offline" ? (game === "bots" ? "Apaga el bot para restaurar" : "Apaga el servidor para restaurar") : ""}
                  >
                    {working === `restore-${b.id}` ? "Restaurando..." : "Restaurar"}
                  </button>
                  <button className="mc-btn mc-btn--danger mc-btn--sm" onClick={() => remove(b)}>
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
