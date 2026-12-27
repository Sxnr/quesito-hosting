// =========================================================
// Minecraft · detalle de instancia — tipos y ayudas
// =========================================================

import type { Access } from "../../../utils/access";

export type Tab = "info" | "players" | "world" | "manage" | "config" | "files" | "addons" | "network" | "backups" | "schedules" | "proxy" | "stability";

export interface McInstance {
  id: number;
  name: string;
  description?: string;
  software: string;
  version: string;
  edition: string;
  port: number;
  allocated_port: number | null;
  subdomain: string | null;
  ram_mb: number;
  java_flags: string | null;
  java_path?: string | null;
  public_listed?: boolean;
  auto_restart?: boolean;
  access?: Access;
  launch_type?: string | null;
  loader_version?: string | null;
  source?: string;
  properties: Record<string, string> | null;
  status: string;
  playerCount: number;
  players: string[];
  folder_name: string;
  created_at: string;
  expires_at?: string | null;
  cloned_from?: number | null;
  backup_before_changes?: boolean;
}

// ── Helpers ───────────────────────────────────────────────

export const STATUS_CLASS: Record<string, string> = {
  online: "status-dot--online",
  offline: "status-dot--offline",
  starting: "status-dot--starting",
  stopping: "status-dot--stopping",
};

export const STATUS_LABEL: Record<string, string> = {
  online: "En línea",
  offline: "Apagado",
  starting: "Encendiendo…",
  stopping: "Apagando…",
};

export const formatDate = (iso: string) =>
  new Date(iso).toLocaleString("es-CL", {
    dateStyle: "medium",
    timeStyle: "short",
  });

/** Nombre bonito del software del servidor */
export const SOFTWARE_LABEL: Record<string, string> = {
  vanilla: "Vanilla", paper: "Paper", purpur: "Purpur", folia: "Folia", spigot: "Spigot", fabric: "Fabric",
  forge: "Forge", neoforge: "NeoForge", quilt: "Quilt", arclight: "Arclight", bedrock: "Bedrock", velocity: "Velocity",
};
