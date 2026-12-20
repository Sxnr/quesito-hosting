// ¿Este servidor guarda un backup antes de cada cambio? (ajuste de la
// pestaña Estabilidad). Lo usan los interruptores de "hacer backup antes"
// como valor inicial; mientras no llega la respuesta, se asume que no.
import { useEffect, useState } from "react";
import { api } from "../../../services/api";

export function useBackupDefault(instanceId: number): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let alive = true;
    api.get<{ backup_before_changes?: boolean }>(`/api/minecraft/${instanceId}`)
      .then((r) => { if (alive) setOn(!!r.data.backup_before_changes); })
      .catch(() => {});
    return () => { alive = false; };
  }, [instanceId]);
  return on;
}
