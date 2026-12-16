// =========================================================
// Minecraft · detalle de instancia — pestaña Archivos
// =========================================================

import FileManager from "../../files/FileManager";
import WorldImportButton from "../WorldImportButton";
import { type McInstance } from "./types";

export default function FilesTab({ instance, onChanged }: { instance: McInstance; onChanged: () => void }) {
  const running = instance.status !== "offline";
  return (
    <div className="mcd-tab-content">
      <div className="mcd-section">
        <FileManager
          apiBase={`/api/minecraft/${instance.id}`}
          rootLabel={instance.name}
          hint={running ? "El servidor está encendido: algunos cambios (mods, plugins, mundo) solo se aplican al reiniciar." : undefined}
          extraActions={
            <WorldImportButton
              instanceId={instance.id}
              running={running}
              currentWorld={instance.properties?.["level-name"]}
              onDone={onChanged}
            />
          }
        />
      </div>
    </div>
  );
}
