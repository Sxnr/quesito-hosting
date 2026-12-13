// =========================================================
// FILA DE DIRECCIÓN — "IP: [Dominio] direccion [copiar]" de las
// tarjetas de servidores. Si la dirección no cabe se corta con "…"
// (el texto completo queda en el tooltip) y el botón nunca se sale.
// =========================================================

import { toast } from "./Toast";

export default function AddressRow({ address, domain }: { address: string; domain?: boolean }) {
  const copy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(address);
      toast.success("Dirección copiada");
    } catch {
      toast.error("No se pudo copiar: selecciónala y cópiala a mano");
    }
  };
  return (
    <div className="mc-instance-connection">
      <span className="mc-connection-label">IP:</span>
      {domain && <span className="mc-connection-badge">Dominio</span>}
      <span className="mc-connection-value">
        <code className="mc-connection-addr" title={address} onClick={(e) => e.stopPropagation()}>{address}</code>
        <button type="button" className="mc-connection-copy" onClick={copy} title="Copiar dirección" aria-label="Copiar dirección">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <rect x="9" y="9" width="11" height="11" rx="2" />
          <path d="M5 15V6a2 2 0 0 1 2-2h9" />
          </svg>
        </button>
      </span>
    </div>
  );
}
