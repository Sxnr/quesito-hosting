// =========================================================
// Folia: qué es y si los plugins de este servidor funcionan en él
// =========================================================

import { useEffect, useState } from "react";
import { api } from "../../../services/api";

interface Plugin { file: string; name: string; version: string | null; folia: boolean; error?: string }
interface Check { supported: boolean; software?: string; plugins?: Plugin[]; ok?: number; bad?: number }

export default function FoliaCard({ instanceId }: { instanceId: number }) {
  const [c, setC] = useState<Check | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    api.get<Check>(`/api/minecraft/${instanceId}/folia-check`).then((r) => setC(r.data)).catch(() => {});
  }, [instanceId]);

  if (!c?.supported || !c.plugins) return null;
  const isFolia = c.software === "folia";
  const total = c.plugins.length;
  const allOk = total > 0 && c.bad === 0;

  return (
    <section className="mg-card">
      <h3>🧵 Folia {isFolia ? "(este servidor ya lo usa)" : "(varios núcleos)"}</h3>
      <p>
        Paper corre casi todo el mundo en <b>un solo núcleo</b>. Folia lo reparte en regiones que corren en
        <b> varios núcleos a la vez</b>: con muchos jugadores repartidos por el mapa (eventos de 50–100 personas)
        aguanta mucho más. El problema: <b>solo funcionan plugins hechos para Folia</b>.
      </p>
      {total === 0 ? (
        <p>Este servidor no tiene plugins: {isFolia ? "todo bien." : "podría pasar a Folia sin problemas."}</p>
      ) : (
        <p className={allOk ? "fl-ok" : "mg-warn"}>
          {allOk
            ? `Los ${total} plugins dicen funcionar en Folia.`
            : `${c.ok} de ${total} plugins funcionan en Folia; ${c.bad} no${isFolia ? " (no van a cargar)" : ""}.`}
        </p>
      )}
      {!isFolia && (
        <p>Para pasarlo a Folia usa <b>Cambiar versión</b> (aquí abajo) y elige Folia. Haz un backup antes; puedes volver a Paper igual.</p>
      )}
      {total > 0 && (
        <>
          <button className="btn btn-ghost btn-sm ev-toggle" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
            {open ? "Ocultar plugins" : "Ver plugins"}
          </button>
          {open && (
            <ul className="ev-list">
              {c.plugins.map((p) => (
                <li key={p.file} className={p.folia ? "ev-ok" : ""}>
                  <span>{p.folia ? "✅" : "❌"} {p.name}{p.version ? ` ${p.version}` : ""}</span>
                  <small>{p.error ?? (p.folia ? "funciona en Folia" : "no dice funcionar en Folia: busca una versión que sí, o una alternativa")}</small>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
