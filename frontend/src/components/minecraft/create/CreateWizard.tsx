// =========================================================
// ASISTENTE para crear un servidor de Minecraft
// Paso a paso y explicado: qué tipo de servidor, qué versión,
// cómo se juega, cuánta memoria y si es temporal.
// =========================================================

import { useEffect, useMemo, useState } from "react";
import { api, getApiError } from "../../../services/api";
import { SOFTWARE_LABEL } from "../detail/types";

type Gamemode = "survival" | "creative" | "adventure";
type Difficulty = "peaceful" | "easy" | "normal" | "hard";
type LevelType = "normal" | "flat" | "large_biomes" | "amplified";

interface Form {
  preset: string;
  name: string;
  description: string;
  software: string;
  version: string;
  gamemode: Gamemode;
  difficulty: Difficulty;
  maxPlayers: number;
  pvp: boolean;
  whitelist: boolean;
  onlineMode: boolean;
  hardcore: boolean;
  levelType: LevelType;
  seed: string;
  motd: string;
  commandBlocks: boolean;
  ramMb: number;
  temporary: boolean;
  hours: number;
}

const BASE: Form = {
  preset: "survival", name: "", description: "", software: "paper", version: "",
  gamemode: "survival", difficulty: "normal", maxPlayers: 10, pvp: true, whitelist: true, onlineMode: true,
  hardcore: false, levelType: "normal", seed: "", motd: "", commandBlocks: false, ramMb: 3072, temporary: false, hours: 6,
};

const PRESETS: { id: string; emoji: string; title: string; text: string; patch: Partial<Form> }[] = [
  { id: "survival", emoji: "⛏️", title: "Supervivencia con amigos", text: "Lo clásico: recolectar, construir y sobrevivir juntos. Con whitelist para que solo entren tus amigos.", patch: {} },
  { id: "creative", emoji: "🏗️", title: "Creativo para construir", text: "Bloques infinitos, sin monstruos y se puede volar.", patch: { gamemode: "creative", difficulty: "peaceful", pvp: false, commandBlocks: true } },
  { id: "hardcore", emoji: "💀", title: "Extremo", text: "Una sola vida. Si mueres, quedas como espectador.", patch: { hardcore: true, difficulty: "hard" } },
  { id: "mods", emoji: "🧩", title: "Con mods", text: "Fabric: la opción más liviana para agregar mods. Después los eliges en la pestaña Mods.", patch: { software: "fabric", ramMb: 4096 } },
  { id: "test", emoji: "🧪", title: "Probar un plugin", text: "Un servidor de usar y tirar: mundo plano, creativo, y se borra solo.", patch: { gamemode: "creative", difficulty: "peaceful", levelType: "flat", whitelist: false, maxPlayers: 5, temporary: true, hours: 6, ramMb: 2048, commandBlocks: true } },
  { id: "vanilla", emoji: "🍃", title: "Vanilla puro", text: "Exactamente como Minecraft oficial, sin plugins ni mods.", patch: { software: "vanilla", ramMb: 2048 } },
  { id: "proxy", emoji: "🔀", title: "Red de servidores (proxy)", text: "Una sola dirección para varios servidores (lobby, survival, minijuegos…). Se pasa de uno a otro con /server.", patch: { software: "velocity", ramMb: 1024, whitelist: false } },
];

const SOFTWARES: { id: string; kind: string; text: string; tag?: string }[] = [
  { id: "paper", kind: "Plugins", text: "Rápido y estable. Lo mejor para la mayoría.", tag: "Recomendado" },
  { id: "purpur", kind: "Plugins", text: "Como Paper, con muchas más opciones para ajustar." },
  { id: "folia", kind: "Plugins", text: "Usa varios núcleos a la vez: para eventos de 50+ jugadores repartidos por el mapa. Solo funcionan plugins hechos para Folia.", tag: "Avanzado" },
  { id: "fabric", kind: "Mods", text: "Liviano y al día con las versiones nuevas." },
  { id: "neoforge", kind: "Mods", text: "Para modpacks grandes de versiones nuevas." },
  { id: "forge", kind: "Mods", text: "El clásico de los mods (sobre todo versiones antiguas)." },
  { id: "vanilla", kind: "Oficial", text: "Sin plugins ni mods." },
];

const GAMEMODES: { id: Gamemode; label: string; text: string }[] = [
  { id: "survival", label: "Supervivencia", text: "Recolectar, craftear y sobrevivir." },
  { id: "creative", label: "Creativo", text: "Bloques infinitos y volar." },
  { id: "adventure", label: "Aventura", text: "No se pueden romper bloques: para mapas y minijuegos." },
];
const DIFFS: { id: Difficulty; label: string }[] = [
  { id: "peaceful", label: "Pacífico" }, { id: "easy", label: "Fácil" }, { id: "normal", label: "Normal" }, { id: "hard", label: "Difícil" },
];
const LEVELS: { id: LevelType; label: string; text: string }[] = [
  { id: "normal", label: "Normal", text: "El de siempre." },
  { id: "flat", label: "Plano", text: "Todo plano: ideal para construir o probar." },
  { id: "large_biomes", label: "Biomas grandes", text: "Cada bioma es 4 veces más grande." },
  { id: "amplified", label: "Amplificado", text: "Montañas gigantes (pide más CPU)." },
];
const RAMS = [1024, 2048, 3072, 4096, 6144, 8192, 12288];
const PROXY_RAMS = [512, 1024, 2048];
const HOURS = [{ h: 2, label: "2 horas" }, { h: 6, label: "6 horas" }, { h: 24, label: "1 día" }, { h: 72, label: "3 días" }, { h: 168, label: "1 semana" }];
const STEPS = ["Tipo", "Versión", "Cómo se juega", "Recursos", "Listo"];

const isMods = (sw: string) => ["fabric", "forge", "neoforge"].includes(sw);
const isProxy = (sw: string) => sw === "velocity";
// Velocity 4.x necesita Java 25; 3.4/3.5 funcionan con Java 21
const proxyJava = (v: string) => (parseInt(v, 10) >= 4 ? 25 : 21);

// Memoria sugerida según el software y la cantidad de jugadores
function suggestRam(sw: string, players: number): number {
  if (isProxy(sw)) return 1024;
  const base = isMods(sw) ? 4096 : 2048;
  const extra = Math.max(0, Math.ceil((players - 5) / 5)) * 512;
  return Math.min(12288, base + extra);
}
const gb = (mb: number) => `${(mb / 1024).toLocaleString("es", { maximumFractionDigits: 1 })} GB`;

export default function CreateWizard({ onClose, onCreated }: { onClose: () => void; onCreated: (inst: { id: number; name: string }) => void }) {
  const [step, setStep] = useState(0);
  const [f, setF] = useState<Form>(BASE);
  const [versions, setVersions] = useState<string[]>([]);
  const [loadingV, setLoadingV] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [javas, setJavas] = useState<number[] | null>(null);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));

  const software = f.software;
  useEffect(() => {
    let alive = true;
    setLoadingV(true);
    api.get<{ versions: string[] }>(`/api/minecraft/software/versions`, { params: { software } })
      .then((r) => {
        if (!alive) return;
        const list = (r.data.versions ?? []).filter((v) => /^\d+\.\d+(\.\d+)?$/.test(v));
        setVersions(list);
        setF((x) => ({ ...x, version: list.includes(x.version) ? x.version : list[0] ?? "" }));
        // Proxy: la más nueva que funcione con el Java instalado
        if (isProxy(software)) {
          api.get<{ runtimes: { major: number }[] }>("/api/minecraft/java")
            .then((j) => {
              if (!alive) return;
              const majors = j.data.runtimes.map((x) => x.major);
              setJavas(majors);
              const best = list.find((v) => majors.some((m) => m >= proxyJava(v)));
              if (best) setF((x) => ({ ...x, version: best }));
            })
            .catch(() => {});
        }
      })
      .catch(() => alive && setVersions([]))
      .finally(() => alive && setLoadingV(false));
    return () => { alive = false; };
  }, [software]);

  const pick = (id: string) => {
    const p = PRESETS.find((x) => x.id === id);
    // Se mantiene la versión elegida (si cambia el software se vuelve a elegir sola)
    setF((x) => ({ ...BASE, name: x.name, version: x.version, ...p?.patch, preset: id }));
  };

  const suggested = useMemo(() => suggestRam(f.software, f.maxPlayers), [f.software, f.maxPlayers]);
  const proxy = isProxy(f.software);
  const canNext = step !== 1 || (!!f.version && !loadingV);
  // El proxy no tiene "cómo se juega"
  const next = () => setStep(proxy && step === 1 ? 3 : step + 1);
  const back = () => setStep(proxy && step === 3 ? 1 : step - 1);
  const javaMissing = proxy && !!f.version && javas !== null && !javas.some((m) => m >= proxyJava(f.version));
  const ready = f.name.trim().length > 0 && !!f.version;

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<{ instance: { id: number; name: string } }>("/api/minecraft", {
        name: f.name.trim(),
        description: f.description.trim() || undefined,
        software: f.software,
        version: f.version,
        edition: "java",
        ramMb: f.ramMb,
        hours: f.temporary ? f.hours : null,
        download: true,
        settings: proxy ? undefined : {
          gamemode: f.gamemode, difficulty: f.hardcore ? "hard" : f.difficulty, maxPlayers: f.maxPlayers, pvp: f.pvp,
          whitelist: f.whitelist, onlineMode: f.onlineMode, hardcore: f.hardcore, levelType: f.levelType,
          seed: f.seed.trim() || undefined, motd: f.motd.trim() || undefined, commandBlocks: f.commandBlocks,
          allowFlight: f.gamemode === "creative" || isMods(f.software),
        },
      });
      onCreated(r.data.instance);
      onClose();
    } catch (e) { setError(getApiError(e)); }
    finally { setBusy(false); }
  };

  return (
    <div className="mc-modal-overlay" onClick={onClose}>
      <div className="mc-modal cw" role="dialog" aria-label="Crear servidor" onClick={(e) => e.stopPropagation()}>
        <div className="mc-modal-header">
          <h2 className="mc-modal-title">{proxy ? "Nueva red de servidores" : "Nuevo servidor de Minecraft"}</h2>
          <button className="mc-modal-close" onClick={onClose} aria-label="Cerrar">✕</button>
        </div>

        <ol className="cw-steps" aria-label="Pasos">
          {STEPS.map((s, i) => (
            <li key={s} className={`${i === step ? "cw-step--on" : ""} ${i < step ? "cw-step--done" : ""}`}>
              <button type="button" disabled={i > step || (proxy && i === 2)} onClick={() => setStep(i)}><span>{i < step ? "✓" : i + 1}</span>{proxy && i === 2 ? "—" : s}</button>
            </li>
          ))}
        </ol>

        <div className="cw-body">
          {step === 0 && (
            <>
              <p className="cw-lead">¿Qué tipo de servidor quieres? Elige uno y después puedes cambiar cualquier detalle.</p>
              <div className="cw-cards">
                {PRESETS.map((p) => (
                  <button key={p.id} type="button" className={`cw-card ${f.preset === p.id ? "cw-card--on" : ""}`} onClick={() => pick(p.id)} aria-pressed={f.preset === p.id}>
                    <span className="cw-card-emoji" aria-hidden>{p.emoji}</span>
                    <b>{p.title}</b>
                    <small>{p.text}</small>
                  </button>
                ))}
              </div>
            </>
          )}

          {step === 1 && proxy && (
            <>
              <p className="cw-lead">
                <b>Velocity</b> es la puerta de entrada de la red: tus amigos se conectan solo a él y pasan entre servidores sin desconectarse.
                Después, en su pestaña <b>Red</b>, eliges qué servidores (Paper o Purpur) van detrás.
              </p>
              <label className="cw-field">
                <span>Versión de Velocity <small>(sirve para todas las versiones de Minecraft)</small></span>
                <select className="input" value={f.version} disabled={loadingV} onChange={(e) => set("version", e.target.value)}>
                  {loadingV ? <option>Cargando…</option> : versions.map((v, i) => <option key={v} value={v}>{v}{i === 0 ? " (la más nueva)" : ""} · Java {proxyJava(v)}</option>)}
                </select>
              </label>
              {javaMissing && <p className="cw-warn">Velocity {f.version} necesita Java {proxyJava(f.version)} y este servidor no lo tiene instalado: elige una 3.x o instala Temurin {proxyJava(f.version)}.</p>}
            </>
          )}

          {step === 1 && !proxy && (
            <>
              <p className="cw-lead">¿Con qué funciona? <b>Plugins</b> y <b>mods</b> no se mezclan: los plugins no se instalan en el juego de cada uno; los mods sí (todos necesitan los mismos).</p>
              <div className="cw-cards cw-cards--sm">
                {SOFTWARES.map((s) => (
                  <button key={s.id} type="button" className={`cw-card ${f.software === s.id ? "cw-card--on" : ""}`} onClick={() => set("software", s.id)} aria-pressed={f.software === s.id}>
                    <b>{SOFTWARE_LABEL[s.id] ?? s.id} {s.tag && <em className="cw-tag">{s.tag}</em>}</b>
                    <span className="cw-kind">{s.kind}</span>
                    <small>{s.text}</small>
                  </button>
                ))}
              </div>
              <label className="cw-field">
                <span>Versión de Minecraft <small>(la que usan tus amigos en el juego)</small></span>
                <select className="input" value={f.version} disabled={loadingV} onChange={(e) => set("version", e.target.value)}>
                  {loadingV ? <option>Cargando…</option> : versions.map((v, i) => <option key={v} value={v}>{v}{i === 0 ? " (la más nueva)" : ""}</option>)}
                </select>
              </label>
              {!loadingV && versions.length === 0 && <p className="cw-warn">No se pudo cargar la lista de versiones. Revisa la conexión del servidor.</p>}
            </>
          )}

          {step === 2 && (
            <>
              <div className="cw-group">
                <span className="cw-label">Modo de juego</span>
                <div className="cw-chips">
                  {GAMEMODES.map((g) => (
                    <button key={g.id} type="button" className={`cw-chip ${f.gamemode === g.id ? "cw-chip--on" : ""}`} title={g.text} onClick={() => set("gamemode", g.id)}>{g.label}</button>
                  ))}
                </div>
                <small className="cw-help">{GAMEMODES.find((g) => g.id === f.gamemode)?.text}</small>
              </div>
              <div className="cw-group">
                <span className="cw-label">Dificultad</span>
                <div className="cw-chips">
                  {DIFFS.map((d) => (
                    <button key={d.id} type="button" disabled={f.hardcore} className={`cw-chip ${(f.hardcore ? "hard" : f.difficulty) === d.id ? "cw-chip--on" : ""}`} onClick={() => set("difficulty", d.id)}>{d.label}</button>
                  ))}
                </div>
              </div>
              <div className="cw-group">
                <span className="cw-label">Tipo de mundo</span>
                <div className="cw-chips">
                  {LEVELS.map((l) => (
                    <button key={l.id} type="button" title={l.text} className={`cw-chip ${f.levelType === l.id ? "cw-chip--on" : ""}`} onClick={() => set("levelType", l.id)}>{l.label}</button>
                  ))}
                </div>
                <small className="cw-help">{LEVELS.find((l) => l.id === f.levelType)?.text}</small>
              </div>

              <label className="cw-field">
                <span>Jugadores a la vez: <b>{f.maxPlayers}</b></span>
                <input type="range" min={1} max={50} value={f.maxPlayers} onChange={(e) => set("maxPlayers", Number(e.target.value))} />
              </label>

              <div className="cw-toggles">
                <Toggle on={f.whitelist} set={(v) => set("whitelist", v)} title="Solo mis amigos (whitelist)" text="Solo entran los que agregues en la pestaña Jugadores. Muy recomendado." />
                <Toggle on={f.pvp} set={(v) => set("pvp", v)} title="Pelear entre jugadores (PvP)" text="Si está apagado nadie puede hacerle daño a otro jugador." />
                <Toggle on={f.onlineMode} set={(v) => set("onlineMode", v)} title="Solo cuentas originales (premium)" text="Apágalo solo si tus amigos juegan sin cuenta comprada; en ese caso usa la whitelist sí o sí." />
                <Toggle on={f.hardcore} set={(v) => set("hardcore", v)} title="Modo extremo" text="Una sola vida y dificultad Difícil." />
                <Toggle on={f.commandBlocks} set={(v) => set("commandBlocks", v)} title="Bloques de comandos" text="Para mapas y mecanismos avanzados." />
              </div>

              <details className="cw-more">
                <summary>Más opciones (semilla y MOTD)</summary>
                <label className="cw-field">
                  <span>Semilla <small>(vacío = al azar; sirve para repetir un mundo que viste)</small></span>
                  <input className="input" maxLength={64} value={f.seed} onChange={(e) => set("seed", e.target.value)} placeholder="Ej.: gatitos" />
                </label>
                <label className="cw-field">
                  <span>MOTD <small>(texto en la lista de servidores; colores con &amp;, ej. &amp;6dorado)</small></span>
                  <input className="input" maxLength={120} value={f.motd} onChange={(e) => set("motd", e.target.value)} placeholder="&6¡Bienvenidos!" />
                </label>
              </details>
            </>
          )}

          {step === 3 && (
            <>
              <div className="cw-group">
                <span className="cw-label">Memoria RAM</span>
                <div className="cw-chips">
                  {(proxy ? PROXY_RAMS : RAMS).map((mb) => (
                    <button key={mb} type="button" className={`cw-chip ${f.ramMb === mb ? "cw-chip--on" : ""}`} onClick={() => set("ramMb", mb)}>
                      {gb(mb)}{mb === suggested ? " ★" : ""}
                    </button>
                  ))}
                </div>
                <small className="cw-help">
                  ★ Sugerido {proxy ? "para un proxy" : `para ${f.maxPlayers} jugadores`} con {SOFTWARE_LABEL[f.software] ?? f.software}: <b>{gb(suggested)}</b>.
                  {f.ramMb < suggested && " Con menos puede haber lag."}
                  {f.ramMb > suggested * 2 && " Es más de lo necesario: deja RAM libre para lo demás."}
                </small>
              </div>

              <div className="cw-toggles">
                <Toggle on={f.temporary} set={(v) => set("temporary", v)} title="Servidor temporal" text="Se borra solo al terminar el tiempo (avisa en el chat 5 minutos antes). Ideal para pruebas." />
              </div>
              {f.temporary && (
                <div className="cw-chips">
                  {HOURS.map((h) => (
                    <button key={h.h} type="button" className={`cw-chip ${f.hours === h.h ? "cw-chip--on" : ""}`} onClick={() => set("hours", h.h)}>{h.label}</button>
                  ))}
                </div>
              )}
            </>
          )}

          {step === 4 && (
            <>
              <label className="cw-field">
                <span>Nombre del servidor *</span>
                <input className="input" autoFocus maxLength={60} value={f.name} onChange={(e) => set("name", e.target.value)} placeholder="Ej.: Survival de los gatitos" />
              </label>
              <label className="cw-field">
                <span>Descripción <small>(opcional)</small></span>
                <input className="input" maxLength={200} value={f.description} onChange={(e) => set("description", e.target.value)} />
              </label>
              <dl className="cw-summary">
                <div><dt>Tipo</dt><dd>{PRESETS.find((p) => p.id === f.preset)?.title}</dd></div>
                <div><dt>Software</dt><dd>{SOFTWARE_LABEL[f.software] ?? f.software} {f.version}</dd></div>
                {!proxy && <div><dt>Juego</dt><dd>{GAMEMODES.find((g) => g.id === f.gamemode)?.label} · {f.hardcore ? "Extremo" : DIFFS.find((d) => d.id === f.difficulty)?.label} · mundo {LEVELS.find((l) => l.id === f.levelType)?.label.toLowerCase()}</dd></div>}
                {!proxy && <div><dt>Jugadores</dt><dd>hasta {f.maxPlayers}{f.whitelist ? " · solo amigos" : " · abierto"}{f.pvp ? " · con PvP" : " · sin PvP"}{f.onlineMode ? "" : " · sin cuenta premium"}</dd></div>}
                <div><dt>Memoria</dt><dd>{gb(f.ramMb)}</dd></div>
                <div><dt>Duración</dt><dd>{f.temporary ? `Temporal: se borra en ${HOURS.find((h) => h.h === f.hours)?.label}` : "Permanente"}</dd></div>
              </dl>
              <p className="cw-help">
                Al crear se empieza a descargar {SOFTWARE_LABEL[f.software] ?? f.software} {f.version} de una vez, para que puedas encenderlo enseguida.
                {proxy ? " Después ve a su pestaña Red para conectar los servidores." : ' Los jugadores de celular o consola (Bedrock) pueden entrar activando Bedrock en la pestaña Plugins (o Mods).'}
              </p>
            </>
          )}

          {error && <div className="mc-modal-error">{error}</div>}
        </div>

        <div className="mc-modal-footer">
          <button type="button" className="mc-btn mc-btn--ghost" onClick={step === 0 ? onClose : back}>{step === 0 ? "Cancelar" : "← Atrás"}</button>
          {step < STEPS.length - 1 ? (
            <button type="button" className="mc-btn mc-btn--primary" disabled={!canNext} onClick={next}>Siguiente →</button>
          ) : (
            <button type="button" className="mc-btn mc-btn--primary" disabled={!ready || busy} onClick={create}>{busy ? "Creando…" : proxy ? "Crear red" : "Crear servidor"}</button>
          )}
        </div>
      </div>
    </div>
  );
}

function Toggle({ on, set, title, text }: { on: boolean; set: (v: boolean) => void; title: string; text: string }) {
  return (
    <label className="cw-toggle">
      <span className="pl-switch">
        <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} />
        <span className="pl-switch-track" aria-hidden><span /></span>
      </span>
      <span><b>{title}</b><small>{text}</small></span>
    </label>
  );
}
