// =========================================================
// Entrada de la consola con autocompletado e historial
//   Tab / → : completar     ↑ ↓ : sugerencias o historial
//   Ctrl+R  : buscar en el historial (de todos los que usan el panel)
// =========================================================

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../../services/api";
import { applySuggestion, suggest } from "./commands";

interface Props {
  instanceId: number;
  software: string;
  players: string[];
  online: boolean;
  onSend: (cmd: string) => void;
}

interface HistoryRow { id: number; username: string | null; command: string; created_at: string }

const MODS = new Set(["fabric", "forge", "neoforge", "quilt"]);
const PAPER = new Set(["paper", "purpur", "spigot", "folia"]);

function ago(iso: string) {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return "recién";
  if (s < 3600) return `hace ${Math.floor(s / 60)} min`;
  if (s < 86400) return `hace ${Math.floor(s / 3600)} h`;
  return `hace ${Math.floor(s / 86400)} d`;
}

export default function ConsoleInput({ instanceId, software, players, online, onSend }: Props) {
  const [input, setInput] = useState("");
  const [history, setHistory] = useState<string[]>([]); // más nuevo primero
  const [histIdx, setHistIdx] = useState(-1);
  const [sel, setSel] = useState(-1);
  const [menu, setMenu] = useState(true);
  const [search, setSearch] = useState<{ q: string; rows: HistoryRow[] } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  // Historial guardado en el panel (comandos de todos)
  useEffect(() => {
    let alive = true;
    api.get<{ history: HistoryRow[] }>(`/api/minecraft/${instanceId}/console/history`, { params: { limit: 100 } })
      .then((r) => {
        if (!alive) return;
        const seen = new Set<string>();
        setHistory(r.data.history.map((h) => h.command).filter((c) => !seen.has(c) && seen.add(c)));
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [instanceId]);

  const flavor = useMemo(() => ({ paper: PAPER.has(software), mods: MODS.has(software), proxy: software === "velocity" }), [software]);
  const s = useMemo(() => (input ? suggest(input, players, flavor) : { items: [], syntax: null, desc: null }), [input, players, flavor]);
  const showMenu = menu && online && s.items.length > 0;

  const send = () => {
    const cmd = input.trim().replace(/^\//, "");
    if (!cmd || !online) return;
    onSend(cmd);
    setHistory((h) => [cmd, ...h.filter((x) => x !== cmd)].slice(0, 200));
    setHistIdx(-1);
    setSel(-1);
    setInput("");
    inputRef.current?.focus();
  };

  const accept = (i: number) => {
    const item = s.items[i];
    if (!item) return;
    setInput(applySuggestion(input, item.value));
    setSel(-1);
    setMenu(true);
  };

  const runSearch = useCallback((q: string) => {
    setSearch((cur) => ({ q, rows: cur?.rows ?? [] }));
    api.get<{ history: HistoryRow[] }>(`/api/minecraft/${instanceId}/console/history`, { params: { q, limit: 50 } })
      .then((r) => setSearch((cur) => (cur && cur.q === q ? { q, rows: r.data.history } : cur)))
      .catch(() => {});
  }, [instanceId]);

  const openSearch = () => {
    runSearch(input.trim());
    setTimeout(() => searchRef.current?.focus(), 0);
  };

  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "r" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); openSearch(); return; }
    if (e.key === "Escape") { setMenu(false); setSel(-1); return; }
    if (e.key === "Tab") {
      if (showMenu) { e.preventDefault(); accept(sel >= 0 ? sel : 0); }
      return;
    }
    if (e.key === "ArrowRight" && showMenu && sel >= 0 && e.currentTarget.selectionStart === input.length) {
      e.preventDefault(); accept(sel); return;
    }
    if (e.key === "Enter") {
      if (showMenu && sel >= 0) { e.preventDefault(); accept(sel); return; }
      send();
      return;
    }
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      const up = e.key === "ArrowUp";
      // Con sugerencias abiertas (y escribiendo, no navegando el historial) se mueve en ellas
      if (showMenu && histIdx === -1) {
        const n = s.items.length;
        setSel((i) => (up ? (i <= 0 ? n - 1 : i - 1) : (i + 1) % n));
        return;
      }
      const idx = up ? Math.min(histIdx + 1, history.length - 1) : Math.max(histIdx - 1, -1);
      setHistIdx(idx);
      setInput(idx === -1 ? "" : history[idx] ?? "");
      setMenu(false);
    }
  };

  return (
    <div className="cin">
      {search && (
        <div className="cin-search" role="dialog" aria-label="Buscar en el historial">
          <div className="cin-search-head">
            <input ref={searchRef} className="input" placeholder="Buscar comando… (Esc para cerrar)" value={search.q}
              onChange={(e) => runSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") { setSearch(null); inputRef.current?.focus(); }
                if (e.key === "Enter" && search.rows[0]) { setInput(search.rows[0].command); setSearch(null); inputRef.current?.focus(); }
              }} />
            <button className="btn btn-ghost btn-sm" onClick={() => { setSearch(null); inputRef.current?.focus(); }}>Cerrar</button>
          </div>
          <div className="cin-search-list">
            {search.rows.length === 0 && <p className="pl-note">{search.q ? "Nada con eso." : "Todavía no hay comandos guardados."}</p>}
            {search.rows.map((r) => (
              <button key={r.id} className="cin-search-row" onClick={() => { setInput(r.command); setSearch(null); inputRef.current?.focus(); }}>
                <code>{r.command}</code>
                <small>{r.username ?? "—"} · {ago(r.created_at)}</small>
              </button>
            ))}
          </div>
        </div>
      )}

      {showMenu && (
        <ul className="cin-menu" role="listbox">
          {s.items.map((it, i) => (
            <li key={it.value} role="option" aria-selected={i === sel}
              className={`cin-item ${i === sel ? "cin-item--on" : ""}`}
              onMouseDown={(e) => { e.preventDefault(); accept(i); }}>
              <code>{it.value}</code>{it.hint && <small>{it.hint}</small>}
            </li>
          ))}
          <li className="cin-tip">Tab para completar · ↑↓ para elegir</li>
        </ul>
      )}

      {online && s.syntax && (
        <div className="cin-syntax"><code>{s.syntax}</code>{s.desc && <span> — {s.desc}</span>}</div>
      )}

      <div className="mc-console-input-row">
        <span className="mc-console-prompt">&gt;</span>
        <input
          ref={inputRef}
          className="mc-console-input"
          value={input}
          onChange={(e) => { setInput(e.target.value); setHistIdx(-1); setSel(-1); setMenu(true); }}
          onKeyDown={onKey}
          placeholder={online ? "Escribe un comando… (Tab completa, Ctrl+R busca en el historial)" : "El servidor no está corriendo"}
          disabled={!online}
          spellCheck={false}
          autoComplete="off"
          aria-autocomplete="list"
        />
        <button className="mc-btn mc-btn--ghost mc-btn--sm" title="Buscar en el historial (Ctrl+R)" onClick={openSearch}>Historial</button>
        <button className="mc-btn mc-btn--primary mc-btn--sm" onClick={send} disabled={!online || !input.trim()}>Enviar</button>
      </div>
    </div>
  );
}
