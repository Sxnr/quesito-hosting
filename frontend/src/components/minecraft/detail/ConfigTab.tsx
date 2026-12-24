// =========================================================
// Minecraft · detalle de instancia — pestaña Configuración
// =========================================================

import { can } from "../../../utils/access";
import { useState, useEffect } from "react";
import { api } from "../../../services/api";
import WorldImportButton from "../WorldImportButton";
import { type McInstance } from "./types";
import { PROP_SCHEMA, GROUP_ORDER } from "./propSchema";

function PropRow({
  propKey,
  value,
  onChange,
}: {
  propKey: string;
  value: string;
  onChange: (v: string) => void;
}) {
  const schema = PROP_SCHEMA[propKey];

  if (!schema) {
    const isBool = value === "true" || value === "false";
    const isNum = !isBool && !isNaN(Number(value)) && value !== "";
    return (
      <div className="mcd-prop-row mcd-prop-row--unknown">
        <div className="mcd-prop-header">
          <label className="mcd-prop-key">{propKey}</label>
        </div>
        {isBool ? (
          <div className="mcd-prop-toggle">
            <button
              className={`mcd-toggle ${value === "true" ? "mcd-toggle--on" : ""}`}
              onClick={() => onChange(value === "true" ? "false" : "true")}
            >
              <span className="mcd-toggle-thumb" />
            </button>
            <span className="mcd-toggle-label">
              {value === "true" ? "true" : "false"}
            </span>
          </div>
        ) : isNum ? (
          <input
            type="number"
            className="mcd-prop-input"
            value={value}
            onChange={(e) => onChange(e.target.value)}
          />
        ) : (
          <input
            type="text"
            className="mcd-prop-input mcd-prop-input--wide"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            spellCheck={false}
          />
        )}
      </div>
    );
  }

  return (
    <div className="mcd-prop-row mcd-prop-row--known">
      <div className="mcd-prop-header">
        <label className="mcd-prop-label">{schema.label}</label>
        <span className="mcd-prop-key-small">{propKey}</span>
      </div>
      <p className="mcd-prop-desc">{schema.description}</p>
      <div className="mcd-prop-control">
        {schema.type === "boolean" && (
          <div className="mcd-prop-toggle">
            <button
              className={`mcd-toggle ${value === "true" ? "mcd-toggle--on" : ""}`}
              onClick={() => onChange(value === "true" ? "false" : "true")}
            >
              <span className="mcd-toggle-thumb" />
            </button>
            <span
              className={`mcd-toggle-label-lg ${value === "true" ? "mcd-toggle-label--on" : ""}`}
            >
              {value === "true" ? "Activado" : "Desactivado"}
            </span>
          </div>
        )}

        {schema.type === "select" && (
          <select
            className="mcd-prop-select"
            value={value}
            onChange={(e) => onChange(e.target.value)}
          >
            {schema.options!.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        )}

        {schema.type === "number" && (
          <input
            type="number"
            className="mcd-prop-input"
            value={value}
            min={schema.min}
            max={schema.max}
            onChange={(e) => onChange(e.target.value)}
          />
        )}

        {schema.type === "text" && (
          <input
            type="text"
            className="mcd-prop-input mcd-prop-input--wide"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            spellCheck={false}
          />
        )}

        {schema.type === "url" && (
          <input
            type="url"
            className="mcd-prop-input mcd-prop-input--wide"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder="https://ejemplo.com/pack.zip"
            spellCheck={false}
          />
        )}
      </div>
    </div>
  );
}

// =========================================================
// TAB: CONFIGURACIÓN
// =========================================================

export default function ConfigTab({
  instance,
  onSaved,
}: {
  instance: McInstance;
  onSaved: () => void;
}) {
  const [props, setProps] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      Object.entries(instance.properties ?? {}).map(([k, v]) => [
        k,
        v == null ? "" : String(v),
      ]),
    ),
  );
  const [ramMb, setRamMb] = useState(instance.ram_mb);
  const [javaFlags, setJavaFlags] = useState(instance.java_flags ?? "");
  const [javaPath, setJavaPath] = useState(instance.java_path ?? "");
  const [publicListed, setPublicListed] = useState(!!instance.public_listed);
  const [autoRestart, setAutoRestart] = useState(!!instance.auto_restart);
  const hostAdmin = instance.access === undefined || can(instance.access, "owner");
  const [runtimes, setRuntimes] = useState<{ major: number; path: string; label: string }[]>([]);

  useEffect(() => {
    api
      .get("/api/minecraft/java")
      .then((r) => setRuntimes(r.data.runtimes ?? []))
      .catch(() => setRuntimes([]));
  }, []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [search, setSearch] = useState("");

  const setProp = (k: string, v: string) =>
    setProps((prev) => ({ ...prev, [k]: v }));

  const allKeys = Object.keys(props);

  const filtered = search
    ? allKeys.filter(
        (k) =>
          k.toLowerCase().includes(search.toLowerCase()) ||
          String(props[k]).toLowerCase().includes(search.toLowerCase()) ||
          (PROP_SCHEMA[k]?.label ?? "")
            .toLowerCase()
            .includes(search.toLowerCase()),
      )
    : allKeys;

  const groups: Record<string, string[]> = {};
  const unknown: string[] = [];

  for (const k of filtered) {
    const g = PROP_SCHEMA[k]?.group;
    if (g) {
      if (!groups[g]) groups[g] = [];
      groups[g].push(k);
    } else {
      unknown.push(k);
    }
  }

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      await api.put(`/api/minecraft/${instance.id}/config`, {
        properties: props,
        ramMb,
        javaFlags: javaFlags || null,
        javaPath,
        publicListed,
        autoRestart,
      });
      setSaved(true);
      onSaved();
      setTimeout(() => setSaved(false), 3000);
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { message?: string } } })?.response?.data
          ?.message ?? "Error al guardar";
      setError(msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mcd-tab-content">
      <div className="mcd-section">
        <h2 className="mcd-section-title">Recursos del servidor</h2>
        {!hostAdmin && (
          <p className="tr-note">La RAM, el Java y los puertos los cambia solo el admin, porque afectan a todo el servidor.</p>
        )}
        <div className="mcd-config-grid">
          <div className="mcd-form-row">
            <label>RAM asignada</label>
            <select
              value={ramMb}
              onChange={(e) => setRamMb(parseInt(e.target.value))}
              disabled={!hostAdmin}
            >
              {[...new Set([512, 1024, 2048, 4096, 6144, 8192, 10240, 12288, 16384, ramMb])]
                .sort((a, b) => a - b)
                .map((mb) => (
                  <option key={mb} value={mb}>
                    {mb >= 1024 ? `${mb / 1024} GB` : `${mb} MB`}
                  </option>
                ))}
            </select>
          </div>
          <div className="mcd-form-row">
            <label>Java</label>
            <select value={javaPath} onChange={(e) => setJavaPath(e.target.value)} disabled={!hostAdmin}>
              <option value="">Automático (según la versión)</option>
              {runtimes.map((r) => (
                <option key={r.path} value={r.path}>
                  {r.label} — {r.path}
                </option>
              ))}
            </select>
          </div>
          <div className="mcd-form-row mcd-form-row--full">
            <label>
              Java flags adicionales{" "}
              <span className="mcd-optional">(opcional)</span>
            </label>
            <input
              className="mcd-mono-input"
              value={javaFlags}
              onChange={(e) => setJavaFlags(e.target.value)}
              disabled={!hostAdmin}
              placeholder="-XX:+UseG1GC -XX:MaxGCPauseMillis=50"
              spellCheck={false}
            />
          </div>
          <div className="mcd-form-row mcd-form-row--full">
            <label className="tr-check">
              <input type="checkbox" checked={publicListed} onChange={(e) => setPublicListed(e.target.checked)} />
              Mostrar este servidor en la página pública (nombre, dirección y jugadores conectados)
            </label>
          </div>
          <div className="mcd-form-row mcd-form-row--full">
            <label className="tr-check">
              <input type="checkbox" checked={autoRestart} onChange={(e) => setAutoRestart(e.target.checked)} />
              Encenderlo solo si se cae (hasta 3 intentos en 10 minutos; después avisa y lo deja apagado)
            </label>
          </div>
        </div>
      </div>

      <div className="mcd-section">
        <div className="mcd-section-header">
          <h2 className="mcd-section-title">Mundo</h2>
          <WorldImportButton
            instanceId={instance.id}
            running={instance.status !== "offline"}
            currentWorld={instance.properties?.["level-name"]}
            onDone={onSaved}
          />
        </div>
        <p className="mcd-empty-text" style={{ margin: 0 }}>
          Mundo activo: <b>{instance.properties?.["level-name"] || "world"}</b>. Puedes reemplazarlo por uno tuyo (.zip,
          .tar.gz o .rar); antes se guarda un backup del actual.
        </p>
      </div>

      <div className="mcd-section">
        <div className="mcd-section-header">
          <h2 className="mcd-section-title">server.properties</h2>
          <input
            className="mcd-search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar propiedad..."
          />
        </div>

        {allKeys.length === 0 && (
          <p className="mcd-empty-text">
            No hay propiedades cargadas. El archivo server.properties se genera
            al iniciar el servidor por primera vez.
          </p>
        )}

        {GROUP_ORDER.filter((g) => groups[g]?.length > 0).map((groupName) => (
          <div key={groupName} className="mcd-prop-group">
            <div className="mcd-prop-group-title">{groupName}</div>
            <div className="mcd-props-cards">
              {groups[groupName].map((k) => (
                <PropRow
                  key={k}
                  propKey={k}
                  value={props[k] ?? ""}
                  onChange={(v) => setProp(k, v)}
                />
              ))}
            </div>
          </div>
        ))}

        {unknown.length > 0 && (
          <div className="mcd-prop-group">
            <div className="mcd-prop-group-title">Otras propiedades</div>
            <div className="mcd-props-cards mcd-props-cards--compact">
              {unknown.map((k) => (
                <PropRow
                  key={k}
                  propKey={k}
                  value={props[k] ?? ""}
                  onChange={(v) => setProp(k, v)}
                />
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="mcd-save-bar">
        {error && <span className="mcd-save-error">{error}</span>}
        {saved && (
          <span className="mcd-save-ok">
            ✓ Guardado. Reinicia el servidor para aplicar.
          </span>
        )}
        <button
          className="mc-btn mc-btn--primary"
          onClick={handleSave}
          disabled={saving}
        >
          {saving ? "Guardando..." : "Guardar cambios"}
        </button>
      </div>
    </div>
  );
}
