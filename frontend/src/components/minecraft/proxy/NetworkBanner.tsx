// Aviso en un servidor que está detrás de un proxy Velocity
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../../services/api";

export default function NetworkBanner({ instanceId }: { instanceId: number }) {
  const [net, setNet] = useState<{ proxy_id: number; server_key: string; name: string } | null>(null);
  useEffect(() => {
    let alive = true;
    api.get(`/api/minecraft/${instanceId}/proxy`)
      .then((r) => alive && setNet(r.data.role === "server" ? r.data.proxy : null))
      .catch(() => alive && setNet(null));
    return () => { alive = false; };
  }, [instanceId]);
  if (!net) return null;
  return (
    <div className="mcd-net-banner">
      🔀 En la red <Link to={`/minecraft/${net.proxy_id}`}>{net.name}</Link> como <code>/server {net.server_key}</code>: tus amigos entran por el proxy, no directo a este servidor.
    </div>
  );
}
