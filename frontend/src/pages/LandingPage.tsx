// =========================================================
// LANDING — Página pública de presentación de Quesito Hosting
// Muestra qué se hospeda y los servidores que el admin marcó
// como públicos. El botón "Entrar al panel" lleva a /panel,
// que exige iniciar sesión.
// =========================================================

import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useThemeStore } from "../stores/themeStore";
import "../styles/landing.css";

interface PublicServer {
  game: "minecraft" | "terraria" | "teamspeak";
  name: string;
  description: string | null;
  version: string | null;
  address: string | null;
  online: boolean;
  players: number;
  maxPlayers: number | null;
}

const API = import.meta.env.VITE_API_URL ?? "http://localhost:3001";

const SERVICES = [
  {
    title: "Minecraft",
    text: "Vanilla, Paper, Fabric, Forge y NeoForge. Modpacks, backups automáticos y dominio propio para cada servidor.",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
        <polyline points="3.27 6.96 12 12.01 20.73 6.96" /><line x1="12" y1="22.08" x2="12" y2="12" />
      </svg>
    ),
  },
  {
    title: "Terraria",
    text: "Servidores Vanilla o TShock con mundo propio, contraseña y consola en vivo.",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M14.5 2.5l7 7-11 11-7-7z" /><path d="M3.5 13.5l7 7" /><path d="M17 7l-6 6" />
      </svg>
    ),
  },
  {
    title: "Bots de Discord",
    text: "Bots en Node.js desde GitHub o subidos a mano, con reinicio automático si se caen.",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="8" width="18" height="12" rx="3" /><path d="M12 8V4" /><circle cx="12" cy="3" r="1" />
        <circle cx="9" cy="14" r="1.2" /><circle cx="15" cy="14" r="1.2" />
      </svg>
    ),
  },
  {
    title: "Web y bases de datos",
    text: "Sitios estáticos o PHP y bases de datos PostgreSQL y MySQL listas para tus proyectos.",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <ellipse cx="12" cy="5" rx="9" ry="3" /><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3" />
        <path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5" />
      </svg>
    ),
  },
];

const GAME_LABEL = { minecraft: "Minecraft", terraria: "Terraria", teamspeak: "TeamSpeak" };

function ServerCard({ s }: { s: PublicServer }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      if (!s.address) return;
      await navigator.clipboard.writeText(s.address);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* el navegador no permite copiar */
    }
  };
  return (
    <div className="lp-server">
      <div className="lp-server-top">
        <span className={`lp-game lp-game--${s.game}`}>{GAME_LABEL[s.game]}</span>
        <span className={`lp-dot ${s.online ? "lp-dot--on" : ""}`}>{s.online ? "En línea" : "Apagado"}</span>
      </div>
      <h3 className="lp-server-name">{s.name}</h3>
      {s.description && <p className="lp-server-desc">{s.description}</p>}
      <div className="lp-server-meta">
        {s.version && <span>{s.version}</span>}
        {s.online && (
          <span>
            {s.players}
            {s.maxPlayers ? ` / ${s.maxPlayers}` : ""} jugadores
          </span>
        )}
      </div>
      <button className="lp-address" onClick={copy} title="Copiar dirección">
        <code>{s.address ?? "Pide la dirección al admin"}</code>
        <span>{copied ? "¡Copiado!" : "Copiar"}</span>
      </button>
    </div>
  );
}

export default function LandingPage() {
  const navigate = useNavigate();
  const theme = useThemeStore((s) => s.theme);
  const toggleTheme = useThemeStore((s) => s.toggle);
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

  const loggedIn = !!sessionStorage.getItem("token");
  const online = servers?.filter((s) => s.online).length ?? 0;

  return (
    <div className="lp">
      <header className="lp-nav">
        <div className="lp-brand">
          <span className="lp-logo">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 18h18L12 4z" /><circle cx="10" cy="14" r="1.2" /><circle cx="14.5" cy="15" r="0.9" />
            </svg>
          </span>
          Quesito Hosting
        </div>
        <div className="lp-nav-actions">
          <button className="lp-icon-btn" onClick={toggleTheme} aria-label="Cambiar tema">
            {theme === "dark" ? "☀" : "☾"}
          </button>
          <button className="lp-btn lp-btn--ghost" onClick={() => navigate("/panel")}>
            {loggedIn ? "Ir al panel" : "Iniciar sesión"}
          </button>
        </div>
      </header>

      <main>
        <section className="lp-hero">
          <p className="lp-eyebrow">Servidor casero · Chile</p>
          <h1 className="lp-title">
            Tus servidores de juego,
            <br />
            <span>hechos en casa.</span>
          </h1>
          <p className="lp-lead">
            Minecraft, Terraria, bots de Discord y páginas web corriendo en nuestro propio servidor, con dominio
            propio y un panel para administrarlo todo.
          </p>
          <div className="lp-cta">
            <button className="lp-btn lp-btn--primary" onClick={() => navigate("/panel")}>
              Entrar al panel
            </button>
            <a className="lp-btn lp-btn--ghost" href="#servidores">
              Ver servidores{servers && servers.length > 0 ? ` (${online} en línea)` : ""}
            </a>
          </div>
        </section>

        <section className="lp-section" id="servidores">
          <h2 className="lp-h2">Servidores</h2>
          {servers === null ? (
            <p className="lp-muted">Cargando...</p>
          ) : servers.length === 0 ? (
            <p className="lp-muted">Por ahora no hay servidores públicos. Pídele la dirección a quien te invitó.</p>
          ) : (
            <div className="lp-servers">
              {servers.map((s) => (
                <ServerCard key={`${s.game}-${s.name}-${s.address}`} s={s} />
              ))}
            </div>
          )}
        </section>

        <section className="lp-section">
          <h2 className="lp-h2">Qué hospedamos</h2>
          <div className="lp-services">
            {SERVICES.map((s) => (
              <div key={s.title} className="lp-service">
                <span className="lp-service-icon">{s.icon}</span>
                <h3>{s.title}</h3>
                <p>{s.text}</p>
              </div>
            ))}
          </div>
        </section>
      </main>

      <footer className="lp-footer">
        <span>© {new Date().getFullYear()} Quesito Hosting</span>
        <button className="lp-link" onClick={() => navigate("/panel")}>
          Panel de administración
        </button>
      </footer>
    </div>
  );
}
