// =========================================================
// Minecraft · detalle de instancia — pestaña Info
// =========================================================

import { can } from "../../../utils/access";
import ConnectionTest from "../ConnectionTest";
import ServerStats from "../ServerStats";
import { type McInstance, STATUS_CLASS, STATUS_LABEL, formatDate } from "./types";

export default function InfoTab({
  instance,
  onAction,
  actionLoading,
}: {
  instance: McInstance;
  onAction: (act: "start" | "stop" | "restart") => void;
  actionLoading: string | null;
}) {
  const busy = actionLoading !== null;

  return (
    <div className="mcd-tab-content">
      <div className="mcd-section">
        <h2 className="mcd-section-title">Estado del servidor</h2>
        <div className="mcd-status-row">
          <div className="mcd-status-badge">
            <span
              className={`status-dot ${STATUS_CLASS[instance.status] ?? "status-dot--offline"}`}
            />
            <span className="mcd-status-label">
              {STATUS_LABEL[instance.status] ?? instance.status}
            </span>
          </div>
          <div className="mcd-status-players">
            {instance.playerCount} jugador
            {instance.playerCount !== 1 ? "es" : ""}
            {instance.players.length > 0 && (
              <span className="mcd-players-list">
                {" "}
                — {instance.players.join(", ")}
              </span>
            )}
          </div>
        </div>

        <div className="mcd-actions">
          {can(instance.access, "operate") && instance.status === "offline" && (
            <button
              className="mc-btn mc-btn--success"
              onClick={() => onAction("start")}
              disabled={busy}
            >
              {actionLoading === "start" ? "Iniciando..." : "▶ Iniciar servidor"}
            </button>
          )}
          {can(instance.access, "operate") && instance.status === "online" && (
            <>
              <button
                className="mc-btn mc-btn--warning"
                onClick={() => onAction("restart")}
                disabled={busy}
              >
                {actionLoading === "restart" ? "Reiniciando..." : "↺ Reiniciar"}
              </button>
              <button
                className="mc-btn mc-btn--danger"
                onClick={() => onAction("stop")}
                disabled={busy}
              >
                {actionLoading === "stop" ? "Deteniendo..." : "■ Detener"}
              </button>
            </>
          )}
          {(instance.status === "starting" ||
            instance.status === "stopping") && (
            <span className="mcd-busy-label">
              {STATUS_LABEL[instance.status]}
            </span>
          )}
        </div>
      </div>

      <ServerStats instanceId={instance.id} online={instance.status === "online"} />
      <ConnectionTest instanceId={instance.id} />

      <div className="mcd-section">
        <h2 className="mcd-section-title">Información general</h2>
        <div className="mcd-info-grid">
          <div className="mcd-info-item">
            <span className="mcd-info-label">Nombre</span>
            <span className="mcd-info-value">{instance.name}</span>
          </div>
          {instance.description && (
            <div className="mcd-info-item mcd-info-item--full">
              <span className="mcd-info-label">Descripción</span>
              <span className="mcd-info-value">{instance.description}</span>
            </div>
          )}
          <div className="mcd-info-item">
            <span className="mcd-info-label">Software</span>
            <span className="mcd-info-value mcd-capitalize">
              {instance.software}
            </span>
          </div>
          <div className="mcd-info-item">
            <span className="mcd-info-label">Versión</span>
            <span className="mcd-info-value">{instance.version}</span>
          </div>
          <div className="mcd-info-item">
            <span className="mcd-info-label">Edición</span>
            <span className="mcd-info-value mcd-capitalize">
              {instance.edition}
            </span>
          </div>
          <div className="mcd-info-item">
            <span className="mcd-info-label">Puerto</span>
            <span className="mcd-info-value">{instance.port}</span>
          </div>
          <div className="mcd-info-item">
            <span className="mcd-info-label">RAM asignada</span>
            <span className="mcd-info-value">{instance.ram_mb} MB</span>
          </div>
          <div className="mcd-info-item">
            <span className="mcd-info-label">Carpeta</span>
            <span className="mcd-info-value mcd-mono">
              {instance.folder_name}
            </span>
          </div>
          <div className="mcd-info-item">
            <span className="mcd-info-label">Creado</span>
            <span className="mcd-info-value">
              {formatDate(instance.created_at)}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
