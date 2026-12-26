// =========================================================
// MINECRAFT DETAIL PAGE — Detalle de instancia
// Las pestañas viven en components/minecraft/detail/
// =========================================================

import { can, type Level } from "../utils/access";
import { useState, useEffect, useCallback } from "react";
import { useParams, useNavigate, useSearchParams } from "react-router-dom";
import DashboardLayout from "../layouts/DashboardLayout";
import { api } from "../services/api";
import { DownloadJarModal } from "../components/DownloadJarModal";
import MinecraftNetworkTab from "../components/MinecraftNetworkTab";
import BackupsTab from "../components/minecraft/BackupsTab";
import AddonsTab from "../components/minecraft/AddonsTab";
import FriendsPack from "../components/minecraft/FriendsPack";
import { ADDON_KIND } from "../components/minecraft/addonKind";
import SchedulesTab from "../components/minecraft/SchedulesTab";
import EventsPanel from "../components/minecraft/EventsPanel";
import ProxyTab from "../components/minecraft/proxy/ProxyTab";
import StabilityTab from "../components/minecraft/stability/StabilityTab";
import CrashBanner from "../components/minecraft/stability/CrashBanner";
import NetworkBanner from "../components/minecraft/proxy/NetworkBanner";
import { toast } from "../components/Toast";
import ServerIdentity, { StatePill } from "../components/ServerIdentity";
import { type McInstance, type Tab, SOFTWARE_LABEL } from "../components/minecraft/detail/types";
import InfoTab from "../components/minecraft/detail/InfoTab";
import ConfigTab from "../components/minecraft/detail/ConfigTab";
import FilesTab from "../components/minecraft/detail/FilesTab";
import PlayersTab from "../components/minecraft/players/PlayersTab";
import WorldTab from "../components/minecraft/world/WorldTab";
import ManageTab from "../components/minecraft/manage/ManageTab";

// =========================================================
// PÁGINA PRINCIPAL
// =========================================================

export default function MinecraftDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const instanceId = parseInt(id ?? "0");

  const [instance, setInstance] = useState<McInstance | null>(null);
  const [loading, setLoading] = useState(true);
  // ?tab=stability (p. ej. desde un aviso de lag) abre esa pestaña
  const [params] = useSearchParams();
  const [activeTab, setActiveTab] = useState<Tab>(() => (params.get("tab") as Tab | null) ?? "info");
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [downloadModal, setDownloadModal] = useState<{
    instanceId: number;
    software: string;
    version: string;
  } | null>(null);

  const notify = (msg: string, type: "ok" | "err" = "ok") => {
    if (type === "err") toast.error(msg)
    else toast.success(msg)
  };

  const loadInstance = useCallback(async () => {
    try {
      const res = await api.get<McInstance>(`/api/minecraft/${instanceId}`);
      setInstance(res.data);
    } catch {
      navigate("/minecraft");
    } finally {
      setLoading(false);
    }
  }, [instanceId, navigate]);

  useEffect(() => {
    loadInstance();
  }, [loadInstance]);

  useEffect(() => {
    const interval = setInterval(async () => {
      try {
        const res = await api.get<McInstance>(`/api/minecraft/${instanceId}`);
        setInstance((prev) =>
          prev
            ? {
                ...prev,
                status: res.data.status,
                playerCount: res.data.playerCount,
                players: res.data.players,
              }
            : null,
        );
      } catch {
        // silencioso
      }
    }, 5_000);
    return () => clearInterval(interval);
  }, [instanceId]);

  const handleAction = async (act: "start" | "stop" | "restart") => {
    if (!instance) return;
    setActionLoading(act);
    try {
      const res = await api.post(`/api/minecraft/${instance.id}/${act}`);
      notify(res.data.message ?? "OK");
      loadInstance();
    } catch (err: unknown) {
      const data = (err as { response?: { data?: { message?: string } } })
        ?.response?.data;

      if (
        data?.message?.includes("JAR_DOWNLOADING") ||
        data?.message?.includes("Descargando")
      ) {
        setDownloadModal({
          instanceId: instance.id,
          software: instance.software,
          version: instance.version,
        });
        return;
      }

      notify(data?.message ?? "Error", "err");
    } finally {
      setActionLoading(null);
    }
  };

  if (loading) {
    return (
      <DashboardLayout>
        <div className="dashboard-content game-minecraft">
          <div className="mcd-skeleton-header">
            <div className="skeleton" style={{ width: 120, height: 16 }} />
            <div
              className="skeleton skeleton-heading"
              style={{ width: 240 }}
            />
          </div>
          <div
            className="skeleton"
            style={{ height: 44, borderRadius: 8, marginBottom: 24 }}
          />
          <div className="card" style={{ minHeight: 300 }}>
            <div
              className="skeleton skeleton-heading"
              style={{ width: "30%" }}
            />
            <div className="skeleton skeleton-text" />
            <div className="skeleton skeleton-text" style={{ width: "70%" }} />
          </div>
        </div>
      </DashboardLayout>
    );
  }

  if (!instance) return null;

  // Cada pestaña exige un nivel de acceso (los admin ven todas)
  const isProxy = instance.software === "velocity";
  const ALL_TABS: { id: Tab; label: string; need: Level | "admin" }[] = isProxy ? [
    { id: "info", label: "Información", need: "view" },
    { id: "proxy", label: "Red", need: "view" },
    { id: "network", label: "Dominio", need: "admin" },
    { id: "files", label: "Archivos", need: "files" },
    { id: "backups", label: "Backups", need: "manage" },
    { id: "schedules", label: "Tareas", need: "manage" },
    { id: "stability", label: "Estabilidad", need: "view" },
    { id: "manage", label: "Administrar", need: "manage" },
  ] : [
    { id: "info", label: "Información", need: "view" },
    { id: "players", label: "Jugadores", need: "view" },
    { id: "world", label: "Mundo", need: "view" },
    { id: "config", label: "Configuración", need: "manage" },
    { id: "network", label: "Red y Dominio", need: "admin" },
    { id: "files", label: "Archivos", need: "files" },
    ...(ADDON_KIND[instance.software]
      ? [{ id: "addons" as Tab, label: ADDON_KIND[instance.software] === "mod" ? "Mods" : "Plugins", need: "files" as const }]
      : []),
    { id: "backups", label: "Backups", need: "manage" },
    { id: "schedules", label: "Tareas y eventos", need: "manage" },
    { id: "stability", label: "Estabilidad", need: "view" },
    { id: "manage", label: "Administrar", need: "manage" },
  ];
  const TABS = ALL_TABS.filter((t) =>
    t.need === "admin" ? can(instance.access, "owner") : can(instance.access, t.need),
  );
  const tabOk = TABS.some((t) => t.id === activeTab);

  return (
    <DashboardLayout>
      <div className="dashboard-content">
        <button className="mcd-back-btn" onClick={() => navigate("/minecraft")}>
          ← Minecraft
        </button>
        <div className="page-header mcd-head">
          <div className="mcd-head-id">
            <ServerIdentity game="minecraft" state={instance.status} name={instance.name}
              meta={`${SOFTWARE_LABEL[instance.software] ?? instance.software} ${instance.version} · Puerto ${instance.port}`} />
          </div>
          <StatePill state={instance.status} />
        </div>

        {!isProxy && <NetworkBanner instanceId={instance.id} />}
        <CrashBanner instanceId={instance.id} status={instance.status} hidden={activeTab === "stability"}
          onOpen={() => setActiveTab("stability")} />
        <div className="mcd-tabs">
          {TABS.map((tab) => (
            <button
              key={tab.id}
              className={`mcd-tab ${activeTab === tab.id ? "mcd-tab--active" : ""}`}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {tabOk && activeTab === "info" && (
          <InfoTab
            instance={instance}
            onAction={handleAction}
            actionLoading={actionLoading}
          />
        )}
        {tabOk && activeTab === "players" && <PlayersTab instanceId={instance.id} access={instance.access} />}
        {tabOk && activeTab === "manage" && <ManageTab instance={instance} reload={loadInstance} />}
        {tabOk && activeTab === "world" && <WorldTab instanceId={instance.id} access={instance.access} software={instance.software} version={instance.version} />}
        {tabOk && activeTab === "config" && (
          <ConfigTab instance={instance} onSaved={loadInstance} />
        )}
        {tabOk && activeTab === "network" && (
          <MinecraftNetworkTab
            instanceId={instance.id}
            allocatedPort={instance.allocated_port ?? instance.port}
          />
        )}
        {tabOk && activeTab === "files" && <FilesTab instance={instance} onChanged={loadInstance} />}
        {tabOk && activeTab === "addons" && (
          <>
            {ADDON_KIND[instance.software] === "mod" && <FriendsPack instanceId={instance.id} access={instance.access} />}
            <AddonsTab instanceId={instance.id} running={instance.status !== "offline"} />
          </>
        )}
        {tabOk && activeTab === "backups" && <BackupsTab instanceId={instance.id} status={instance.status} />}
        {tabOk && activeTab === "stability" && <StabilityTab instanceId={instance.id} access={instance.access} status={instance.status} />}
        {tabOk && activeTab === "proxy" && <ProxyTab instanceId={instance.id} proxyOnline={instance.status === "online"} />}
        {tabOk && activeTab === "schedules" && (
          <>
            {instance.edition !== "bedrock" && !isProxy && <EventsPanel instanceId={instance.id} />}
            <SchedulesTab instanceId={instance.id} />
          </>
        )}
      </div>

      {downloadModal && (
        <DownloadJarModal
          instanceId={downloadModal.instanceId}
          software={downloadModal.software}
          version={downloadModal.version}
          onDone={() => {
            setDownloadModal(null);
            handleAction("start");
          }}
          onClose={() => setDownloadModal(null)}
        />
      )}
    </DashboardLayout>
  );
}