// =========================================================
// PROBAR CONEXIÓN — Revisa paso a paso si un jugador de afuera
// puede entrar: encendido, puerto, DNS y prueba desde internet.
// =========================================================

import { useState } from "react";
import { api, getApiError } from "../../services/api";

type StepState = "ok" | "bad" | "warn" | "skip";
interface Step { id: string; title: string; state: StepState; detail: string; fix?: string }

const ICON: Record<StepState, string> = { ok: "✓", bad: "✕", warn: "!", skip: "–" };

export default function ConnectionTest({ instanceId }: { instanceId: number }) {
  const [steps, setSteps] = useState<Step[] | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setRunning(true);
    setError(null);
    try {
      const { data } = await api.post<{ steps: Step[] }>(`/api/minecraft/${instanceId}/test-connection`);
      setSteps(data.steps);
    } catch (err) {
      setError(getApiError(err, "No se pudo hacer la prueba"));
    } finally {
      setRunning(false);
    }
  };

  const allOk = steps && steps.every((s) => s.state === "ok" || s.state === "skip") && steps.some((s) => s.state === "ok");

  return (
    <div className="mcd-section">
      <div className="mcd-section-header">
        <h2 className="mcd-section-title">¿Pueden entrar desde afuera?</h2>
        <button className="mc-btn mc-btn--sm mc-btn--ghost" onClick={run} disabled={running}>
          {running ? "Probando…" : steps ? "Probar de nuevo" : "Probar conexión"}
        </button>
      </div>
      {!steps && !error && (
        <p className="conn-hint">
          Revisa que el servidor esté encendido, que el puerto esté abierto, que el dominio apunte bien y
          que se pueda entrar desde internet. Tarda unos segundos.
        </p>
      )}
      {error && <p className="conn-error">{error}</p>}
      {steps && (
        <>
          {allOk && <p className="conn-allok">Todo bien: los jugadores de afuera pueden entrar.</p>}
          <ul className="conn-steps">
            {steps.map((s) => (
              <li key={s.id} className={`conn-step conn-step--${s.state}`}>
                <span className="conn-step-icon" aria-hidden>{ICON[s.state]}</span>
                <div className="conn-step-body">
                  <span className="conn-step-title">{s.title}</span>
                  <span className="conn-step-detail">{s.detail}</span>
                  {s.fix && s.state !== "ok" && <span className="conn-step-fix">{s.fix}</span>}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
