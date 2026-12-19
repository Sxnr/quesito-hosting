// =========================================================
// Presentación: MOTD con colores y vista previa, ícono del
// servidor (se recorta solo a 64×64) y mensaje de bienvenida
// con las reglas del servidor.
// =========================================================

import { useEffect, useRef, useState } from "react";
import { api, getApiError } from "../../../services/api";
import { toast } from "../../Toast";
import { can, type Access } from "../../../utils/access";
import { MC_COLORS, MC_FORMATS, parseColors, plainLength, toAmp, type Welcome, type WorldResponse } from "./data";

const MOTD_MAX = 120;

export function McText({ text, base }: { text: string; base?: string }) {
  return (
    <>
      {parseColors(text, base).map((s, i) => (
        <span key={i} style={{
          color: s.color, fontWeight: s.bold ? 700 : undefined, fontStyle: s.italic ? "italic" : undefined,
          textDecoration: [s.underline && "underline", s.strike && "line-through"].filter(Boolean).join(" ") || undefined,
        }}>{s.text}</span>
      ))}
    </>
  );
}

// Recorta al centro y deja la imagen en 64×64
function toIcon(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith("image/")) return reject(new Error("Elige una imagen (PNG, JPG, WEBP…)"));
    if (file.size > 15 * 1024 * 1024) return reject(new Error("La imagen pesa demasiado"));
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const side = Math.min(img.width, img.height);
      const c = document.createElement("canvas");
      c.width = 64; c.height = 64;
      const ctx = c.getContext("2d");
      if (!ctx) { URL.revokeObjectURL(url); return reject(new Error("Tu navegador no pudo procesar la imagen")); }
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 64, 64);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL("image/png"));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("No se pudo leer la imagen")); };
    img.src = url;
  });
}

export default function Branding({ base, data, access, reload }: { base: string; data: WorldResponse; access?: Access; reload: () => Promise<void> }) {
  const canManage = can(access, "manage");
  const [motd, setMotd] = useState(() => toAmp(data.motd));
  const [icon, setIcon] = useState<string | null>(null);     // actual (blob url)
  const [pending, setPending] = useState<string | null>(null); // nueva (data url)
  const [welcome, setWelcome] = useState<Welcome>(data.welcome);
  const [busy, setBusy] = useState<string | null>(null);
  const [newRule, setNewRule] = useState("");
  const [iconRev, setIconRev] = useState(0);
  const area = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Ícono actual
  const hasIcon = data.hasIcon;
  useEffect(() => {
    if (!hasIcon) { setIcon(null); return; }
    let url: string | null = null;
    api.get(`${base}/icon`, { responseType: "blob" })
      .then((r) => { url = URL.createObjectURL(r.data as Blob); setIcon(url); })
      .catch(() => setIcon(null));
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [base, hasIcon, iconRev]);

  const lines = motd.split("\n");
  const tooLong = plainLength(motd) > MOTD_MAX;

  // Inserta un código (&a, &l…) donde está el cursor o alrededor de lo seleccionado
  const insert = (code: string) => {
    const el = area.current;
    if (!el) return;
    const { selectionStart: a, selectionEnd: b } = el;
    const sel = motd.slice(a, b);
    const next = sel ? `${motd.slice(0, a)}&${code}${sel}&r${motd.slice(b)}` : `${motd.slice(0, a)}&${code}${motd.slice(b)}`;
    setMotd(next);
    requestAnimationFrame(() => { el.focus(); const p = a + 2 + sel.length + (sel ? 2 : 0); el.setSelectionRange(p, p); });
  };

  const save = async (key: string, fn: () => Promise<{ data: { message?: string } }>) => {
    setBusy(key);
    try { const r = await fn(); toast.success(r.data.message ?? "Guardado"); await reload(); }
    catch (e) { toast.error(getApiError(e)); }
    finally { setBusy(null); }
  };

  const pickIcon = async (f: File | undefined) => {
    if (!f) return;
    try { setPending(await toIcon(f)); }
    catch (e) { toast.error((e as Error).message); }
    finally { if (fileRef.current) fileRef.current.value = ""; }
  };

  const shownIcon = pending ?? icon;

  return (
    <>
      {/* ── Vista previa (como en la lista de servidores) ── */}
      <section className="pl-sec">
        <h3 className="pl-sec-title">👀 Así te ven en la lista de servidores</h3>
        <div className="wd-serverlist">
          <div className="wd-sl-icon">{shownIcon ? <img src={shownIcon} alt="" width={64} height={64} /> : <span aria-hidden>🐱</span>}</div>
          <div className="wd-sl-main">
            <div className="wd-sl-top"><span className="wd-sl-name">Mi servidor</span><span className="wd-sl-count">0/{data.maxPlayers} <span aria-hidden>📶</span></span></div>
            {lines.slice(0, 2).map((l, i) => <div key={i} className="wd-sl-line"><McText text={l} /></div>)}
          </div>
        </div>
      </section>

      {/* ── MOTD ── */}
      <section className="pl-sec">
        <h3 className="pl-sec-title">✏️ MOTD <span className="pl-sec-hint">el mensaje de 2 líneas debajo del nombre</span></h3>
        <div className="wd-palette" role="group" aria-label="Colores">
          {Object.entries(MC_COLORS).map(([code, c]) => (
            <button key={code} type="button" className="wd-swatch" style={{ background: c.hex }} title={`${c.name} (&${code})`} aria-label={c.name}
              disabled={!canManage} onClick={() => insert(code)} />
          ))}
          <span className="wd-palette-sep" aria-hidden />
          {MC_FORMATS.map((f) => (
            <button key={f.code} type="button" className={`wd-fmt wd-fmt--${f.code}`} title={`${f.title} (&${f.code})`} disabled={!canManage} onClick={() => insert(f.code)}>{f.label}</button>
          ))}
        </div>
        <textarea ref={area} className="input wd-motd" rows={2} value={motd} disabled={!canManage} spellCheck={false}
          onChange={(e) => setMotd(e.target.value.split("\n").slice(0, 2).join("\n"))} />
        <p className={`pl-note ${tooLong ? "wd-bad" : ""}`}>
          Elige un color y luego escribe; o selecciona un trozo de texto y toca el color. Enter = segunda línea. {plainLength(motd)}/{MOTD_MAX} letras.
        </p>
        {canManage && (
          <div className="wd-actions">
            <button className="btn btn-primary btn-sm" disabled={tooLong || !!busy} onClick={() => save("motd", () => api.put(`${base}/motd`, { motd }))}>Guardar MOTD</button>
            <button className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => setMotd(toAmp(data.motd))}>Deshacer cambios</button>
          </div>
        )}
      </section>

      {/* ── Ícono ── */}
      <section className="pl-sec">
        <h3 className="pl-sec-title">🖼️ Ícono <span className="pl-sec-hint">cualquier imagen: se recorta al centro y se deja en 64×64</span></h3>
        <div className="wd-icon-row">
          <div className="wd-icon-big">{shownIcon ? <img src={shownIcon} alt="Ícono del servidor" width={128} height={128} /> : <span>Sin ícono</span>}</div>
          {canManage && (
            <div className="wd-actions wd-actions--col">
              <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => pickIcon(e.target.files?.[0])} />
              <button className="btn btn-ghost btn-sm" onClick={() => fileRef.current?.click()}>📁 Elegir imagen</button>
              {pending && <button className="btn btn-primary btn-sm" disabled={!!busy} onClick={() => save("icon", () => api.put(`${base}/icon`, { png: pending })).then(() => { setPending(null); setIconRev((n) => n + 1); })}>Guardar ícono</button>}
              {pending && <button className="btn btn-ghost btn-sm" onClick={() => setPending(null)}>Cancelar</button>}
              {!pending && hasIcon && <button className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => save("icon-del", () => api.delete(`${base}/icon`)).then(() => setIconRev((n) => n + 1))}>Quitar ícono</button>}
            </div>
          )}
        </div>
        <p className="pl-note">El MOTD y el ícono se ven en la lista después de reiniciar el servidor.</p>
      </section>

      {/* ── Bienvenida ── */}
      <section className="pl-sec">
        <h3 className="pl-sec-title">👋 Bienvenida y reglas <span className="pl-sec-hint">el panel se las manda a cada jugador al entrar</span></h3>
        <label className={`pl-switch ${!canManage ? "pl-switch--off" : ""}`}>
          <input type="checkbox" checked={welcome.enabled} disabled={!canManage} onChange={(e) => setWelcome({ ...welcome, enabled: e.target.checked })} />
          <span className="pl-switch-track" aria-hidden><span /></span>
          {welcome.enabled ? "Activada" : "Desactivada"}
        </label>
        <div className="wd-welcome">
          <div className="wd-welcome-form">
            <label>Título grande en pantalla (vacío = sin título)
              <input className="input" maxLength={60} value={welcome.title} disabled={!canManage} onChange={(e) => setWelcome({ ...welcome, title: e.target.value })} />
            </label>
            <label>Subtítulo
              <input className="input" maxLength={80} value={welcome.subtitle} disabled={!canManage} onChange={(e) => setWelcome({ ...welcome, subtitle: e.target.value })} />
            </label>
            <label>Mensaje en el chat (una línea por renglón)
              <textarea className="input" rows={3} maxLength={400} value={welcome.message} disabled={!canManage} onChange={(e) => setWelcome({ ...welcome, message: e.target.value })} />
            </label>
            <p className="pl-note">Usa <code>{"{jugador}"}</code> para su nombre y <code>{"{conectados}"}</code> para cuántos hay. Colores con &amp; (ej. <code>&amp;a</code> verde, <code>&amp;6</code> dorado).</p>

            <div className="wd-rules-edit">
              <div className="wd-rules-head">
                <b>Reglas del servidor</b>
                <label className={`pl-switch ${!canManage ? "pl-switch--off" : ""}`}>
                  <input type="checkbox" checked={welcome.showRules} disabled={!canManage} onChange={(e) => setWelcome({ ...welcome, showRules: e.target.checked })} />
                  <span className="pl-switch-track" aria-hidden><span /></span>
                  Mostrarlas al entrar
                </label>
              </div>
              <ol className="wd-rule-list">
                {welcome.rules.map((r, i) => (
                  <li key={i}>
                    <input className="input" maxLength={150} value={r} disabled={!canManage}
                      onChange={(e) => setWelcome({ ...welcome, rules: welcome.rules.map((x, j) => (j === i ? e.target.value : x)) })} aria-label={`Regla ${i + 1}`} />
                    {canManage && (
                      <span className="wd-rule-btns">
                        <button type="button" className="btn btn-ghost btn-sm" title="Subir" disabled={i === 0}
                          onClick={() => { const n = [...welcome.rules]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; setWelcome({ ...welcome, rules: n }); }}>↑</button>
                        <button type="button" className="btn btn-ghost btn-sm" title="Quitar" onClick={() => setWelcome({ ...welcome, rules: welcome.rules.filter((_, j) => j !== i) })}>✕</button>
                      </span>
                    )}
                  </li>
                ))}
              </ol>
              {canManage && welcome.rules.length < 20 && (
                <form className="pl-say" onSubmit={(e) => { e.preventDefault(); if (newRule.trim()) { setWelcome({ ...welcome, rules: [...welcome.rules, newRule.trim()] }); setNewRule(""); } }}>
                  <input className="input" maxLength={150} placeholder="Nueva regla…" value={newRule} onChange={(e) => setNewRule(e.target.value)} />
                  <button className="btn btn-ghost btn-sm" disabled={!newRule.trim()}>＋ Agregar</button>
                </form>
              )}
            </div>
          </div>

          {/* Vista previa en el juego */}
          <div className="wd-game" aria-label="Vista previa en el juego">
            {welcome.title && (
              <div className="wd-game-title">
                <div className="wd-game-big"><McText text={fill(welcome.title)} base="#FFFFFF" /></div>
                {welcome.subtitle && <div className="wd-game-small"><McText text={fill(welcome.subtitle)} base="#FFFFFF" /></div>}
              </div>
            )}
            <div className="wd-game-chat">
              {welcome.message.split("\n").filter((l) => l.trim()).map((l, i) => <div key={i}><McText text={fill(l)} base="#FFFFFF" /></div>)}
              {welcome.showRules && welcome.rules.length > 0 && (
                <>
                  <div><McText text="&6&lReglas del servidor" /></div>
                  {welcome.rules.map((r, i) => <div key={i}><McText text={`&e${i + 1}. &f${fill(r)}`} /></div>)}
                </>
              )}
            </div>
          </div>
        </div>
        {canManage && (
          <div className="wd-actions">
            <button className="btn btn-primary btn-sm" disabled={!!busy} onClick={() => save("welcome", () => api.put(`${base}/welcome`, welcome))}>Guardar bienvenida</button>
          </div>
        )}
      </section>
    </>
  );
}

const fill = (s: string) => s.replace(/\{jugador\}/g, "Gatito").replace(/\{conectados\}/g, "3");
