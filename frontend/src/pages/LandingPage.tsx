// =========================================================
// LANDING — Página pública de Quesito Hosting
// Muestra en vivo los servidores que el admin marcó como
// públicos, qué se puede hospedar y cómo unirse.
// "Entrar al panel" lleva a /panel (pide iniciar sesión).
// =========================================================

import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { motion, useReducedMotion } from "framer-motion";
import { useThemeStore } from "../stores/themeStore";
import CatArt from "../components/cat/CatArt";
import {
  IconBot, IconCheck, IconCopy, IconDatabase, IconGlobe, IconMinecraft, IconTeamSpeak, IconTerraria, IconUsers,
} from "../components/icons";
import "../styles/landing.css";

type Game = "minecraft" | "terraria" | "teamspeak";

interface PublicServer {
  game: Game;
  name: string;
  description: string | null;
  version: string | null;
  address: string | null;
  online: boolean;
  players: number;
  maxPlayers: number | null;
}

const API = import.meta.env.VITE_API_URL ?? "http://localhost:3001";
const EASE = [0.23, 1, 0.32, 1] as const;

const GAME = {
  minecraft: { label: "Minecraft", Icon: IconMinecraft, join: "Multijugador → Agregar servidor" },
  terraria:  { label: "Terraria",  Icon: IconTerraria,  join: "Multijugador → Unirse por IP" },
  teamspeak: { label: "TeamSpeak", Icon: IconTeamSpeak, join: "Conexiones → Conectar" },
} as const;

const SERVICES = [
  { key: "minecraft", title: "Minecraft", Icon: IconMinecraft, big: true,
    text: "Vanilla, Paper, Purpur, Fabric, Forge y NeoForge. Modpacks en un clic, backups automáticos, consola en vivo y un dominio propio para cada servidor." },
  { key: "terraria", title: "Terraria", Icon: IconTerraria,
    text: "Vanilla o TShock con mundo propio, contraseña y respaldos." },
  { key: "teamspeak", title: "TeamSpeak", Icon: IconTeamSpeak,
    text: "Voz para tu grupo con canales, permisos y llaves de admin." },
  { key: "bots", title: "Bots de Discord", Icon: IconBot, big: true,
    text: "Node.js o Python, desde GitHub o con una plantilla lista. Se reinician solos si se caen y se actualizan con cada push." },
  { key: "web", title: "Páginas web", Icon: IconGlobe,
    text: "Sitios estáticos o PHP con HTTPS gratis y subdominio propio." },
  { key: "database", title: "Bases de datos", Icon: IconDatabase,
    text: "PostgreSQL, MariaDB y MySQL listas para tus proyectos." },
] as const;

function useServers() {
  const [servers, setServers] = useState<PublicServer[] | null>(null);
  useEffect(() => {
    const load = () =>
      fetch(`${API}/api/public/servers`)
        .then((r) => (r.ok ? r.json() : { servers: [] }))
        .then((d) => setServers(d.servers ?? []))
        .catch(() => setServers([]));
    load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, []);
  return servers;
}

function CopyAddress({ address }: { address: string | null }) {
  const [copied, setCopied] = useState(false);
  if (!address) return <span className="lp-addr is-empty">Pide la dirección a quien te invitó</span>;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* el navegador no deja copiar */ }
  };
  return (
    <button className={`lp-addr${copied ? " is-done" : ""}`} onClick={copy} aria-label={`Copiar ${address}`}>
      <code>{address}</code>
      <span className="lp-addr-icon">{copied ? <IconCheck size={14} /> : <IconCopy size={14} />}</span>
      <span className="lp-addr-tip" aria-live="polite">{copied ? "¡Copiado!" : "Copiar"}</span>
    </button>
  );
}

function ServerRow({ s }: { s: PublicServer }) {
  const g = GAME[s.game];
  return (
    <article className={`lp-srv lp-g-${s.game}`}>
      <span className="lp-srv-icon"><g.Icon size={18} /></span>
      <div className="lp-srv-main">
        <div className="lp-srv-name">
          {s.name}
          <span className={`lp-state${s.online ? " is-on" : ""}`}>{s.online ? "En línea" : "Apagado"}</span>
        </div>
        <div className="lp-srv-meta">
          {g.label}{s.version ? ` ${s.version}` : ""}
          {s.online && (
            <span><IconUsers size={12} /> {s.players}{s.maxPlayers ? `/${s.maxPlayers}` : ""}</span>
          )}
        </div>
        {s.description && <p className="lp-srv-desc">{s.description}</p>}
      </div>
      <CopyAddress address={s.address} />
    </article>
  );
}

export default function LandingPage() {
  const navigate = useNavigate();
  const reduce = useReducedMotion();
  const theme = useThemeStore((s) => s.theme);
  const toggleTheme = useThemeStore((s) => s.toggle);
  const servers = useServers();

  const loggedIn = !!sessionStorage.getItem("token");
  const online = servers?.filter((s) => s.online) ?? [];
  const players = online.reduce((n, s) => n + (s.players || 0), 0);

  const rise = (i: number) => reduce ? {} : {
    initial: { opacity: 0, y: 10 },
    animate: { opacity: 1, y: 0 },
    transition: { duration: 0.5, ease: EASE, delay: 0.06 * i },
  };

  return (
    <div className="lp">
      <header className="lp-nav">
        <a className="lp-brand" href="#">
          <span className="lp-logo"><CatArt size={34} /></span>
          Quesito Hosting
        </a>
        <nav className="lp-links" aria-label="Secciones">
          <a href="#servidores">Servidores</a>
          <a href="#hospedamos">Qué hospedamos</a>
          <a href="#unirse">Cómo unirse</a>
        </nav>
        <div className="lp-nav-actions">
          <button className="lp-icon-btn" onClick={toggleTheme} aria-label={theme === "dark" ? "Usar tema claro" : "Usar tema oscuro"}>
            {theme === "dark" ? (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>
            ) : (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" /></svg>
            )}
          </button>
          <button className="lp-btn lp-btn--ghost" onClick={() => navigate("/panel")}>
            {loggedIn ? "Ir al panel" : "Iniciar sesión"}
          </button>
        </div>
      </header>

      <main>
        {/* ── Portada ── */}
        <section className="lp-hero">
          <div className="lp-hero-copy">
            <motion.p className="lp-eyebrow" {...rise(0)}>
              <span className={`lp-live${online.length ? " is-on" : ""}`} />
              {servers === null ? "Conectando…" : online.length
                ? `${online.length} ${online.length === 1 ? "servidor en línea" : "servidores en línea"}${players ? ` · ${players} jugando` : ""}`
                : "Servidor casero · Chile"}
            </motion.p>
            <motion.h1 className="lp-title" {...rise(1)}>
              Tus servidores de juego, <span>hechos en casa.</span>
            </motion.h1>
            <motion.p className="lp-lead" {...rise(2)}>
              Minecraft, Terraria, TeamSpeak, bots de Discord y páginas web corriendo en nuestro propio servidor.
              Copia la dirección, entra y juega.
            </motion.p>
            <motion.div className="lp-cta" {...rise(3)}>
              <a className="lp-btn lp-btn--primary" href="#servidores">Ver servidores</a>
              <button className="lp-btn lp-btn--ghost" onClick={() => navigate("/panel")}>Entrar al panel</button>
            </motion.div>
          </div>

          {/* Tablero en vivo con el gato */}
          <motion.div className="lp-board" {...rise(2)}>
            <div className="lp-board-head">
              <span className="lp-board-dots" aria-hidden="true"><i /><i /><i /></span>
              <span>estado en vivo</span>
            </div>
            <div className="lp-board-body">
              {servers === null ? (
                <div className="lp-board-skel" />
              ) : servers.length === 0 ? (
                <p className="lp-board-empty">Todavía no hay servidores públicos.</p>
              ) : (
                servers.slice(0, 4).map((s) => {
                  const g = GAME[s.game];
                  return (
                    <div key={`${s.game}-${s.name}`} className={`lp-board-row lp-g-${s.game}`}>
                      <span className="lp-srv-icon is-sm"><g.Icon size={14} /></span>
                      <span className="lp-board-name">{s.name}</span>
                      <span className={`lp-state${s.online ? " is-on" : ""}`}>
                        {s.online ? `${s.players} ${s.players === 1 ? "jugador" : "jugadores"}` : "Apagado"}
                      </span>
                    </div>
                  );
                })
              )}
            </div>
            <div className="lp-board-cat">
              <CatArt size={104} mood={servers === null ? "calm" : online.length ? "happy" : "sleepy"} />
              <span className="lp-board-say">
                {online.length ? "¡Hay servidores prendidos, entra!" : "Todo tranquilo… Quesito está durmiendo."}
              </span>
            </div>
          </motion.div>
        </section>

        {/* ── Servidores ── */}
        <section className="lp-section" id="servidores">
          <div className="lp-section-head">
            <h2 className="lp-h2">Servidores</h2>
            <p className="lp-muted">Toca la dirección para copiarla. Se actualiza solo cada 30 segundos.</p>
          </div>
          {servers === null ? (
            <div className="lp-srv lp-srv--skel" />
          ) : servers.length === 0 ? (
            <p className="lp-empty">Por ahora no hay servidores públicos. Pídele la dirección a quien te invitó.</p>
          ) : (
            <div className="lp-srv-list">
              {servers.map((s) => <ServerRow key={`${s.game}-${s.name}-${s.address}`} s={s} />)}
            </div>
          )}
        </section>

        {/* ── Qué hospedamos ── */}
        <section className="lp-section" id="hospedamos">
          <div className="lp-section-head">
            <h2 className="lp-h2">Qué hospedamos</h2>
            <p className="lp-muted">Todo se administra desde un mismo panel, en español.</p>
          </div>
          <div className="lp-bento">
            {SERVICES.map((s) => (
              <div key={s.key} className={`lp-tile lp-g-${s.key}${"big" in s && s.big ? " is-big" : ""}`}>
                <span className="lp-srv-icon"><s.Icon size={18} /></span>
                <h3>{s.title}</h3>
                <p>{s.text}</p>
              </div>
            ))}
          </div>
        </section>

        {/* ── Cómo unirse ── */}
        <section className="lp-section" id="unirse">
          <div className="lp-section-head">
            <h2 className="lp-h2">Cómo unirse</h2>
          </div>
          <ol className="lp-steps">
            <li>
              <span className="lp-step-n">1</span>
              <h3>Copia la dirección</h3>
              <p>Busca el servidor arriba y toca su dirección.</p>
            </li>
            <li>
              <span className="lp-step-n">2</span>
              <h3>Pégala en el juego</h3>
              <p>
                {Object.values(GAME).map((g) => (
                  <span key={g.label} className="lp-step-line"><strong>{g.label}:</strong> {g.join}</span>
                ))}
              </p>
            </li>
            <li>
              <span className="lp-step-n">3</span>
              <h3>A jugar</h3>
              <p>Si un servidor está apagado, avísale al admin y lo prende.</p>
            </li>
          </ol>
        </section>
      </main>

      <footer className="lp-footer">
        <span>© {new Date().getFullYear()} Quesito Hosting · hecho en casa</span>
        <button className="lp-link" onClick={() => navigate("/panel")}>Panel de administración</button>
      </footer>
    </div>
  );
}
