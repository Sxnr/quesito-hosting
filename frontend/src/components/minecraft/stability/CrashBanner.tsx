// Aviso arriba del detalle cuando el servidor se cayó y nadie lo ha visto
import { useEffect, useState } from "react";
import { api } from "../../../services/api";

interface Crash { id: number; title: string; culprit: string | null; created_at: string; seen: boolean }

export default function CrashBanner({ instanceId, status, hidden, onOpen }: {
  instanceId: number; status: string; hidden: boolean; onOpen: () => void;
}) {
  const [crash, setCrash] = useState<Crash | null>(null);
  useEffect(() => {
    let alive = true;
    api.get<{ crashes: Crash[] }>(`/api/minecraft/${instanceId}/stability`)
      .then((r) => { if (alive) setCrash(r.data.crashes.find((c) => !c.seen) ?? null); })
      .catch(() => {});
    return () => { alive = false; };
  }, [instanceId, status, hidden]);

  if (!crash || hidden) return null;
  return (
    <div className="mcd-crash-banner" role="alert">
      <span aria-hidden>💥</span>
      <span>
        <b>{crash.title}</b>
        <small>{new Date(crash.created_at).toLocaleString("es-CL", { dateStyle: "short", timeStyle: "short" })}{crash.culprit ? ` · sospechoso: ${crash.culprit}` : ""}</small>
      </span>
      <button className="btn btn-primary btn-sm" onClick={onOpen}>Ver qué pasó</button>
    </div>
  );
}
