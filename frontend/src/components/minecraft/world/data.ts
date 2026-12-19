// =========================================================
// Pestaña Mundo — tipos y ayudas
// =========================================================

export type Difficulty = "peaceful" | "easy" | "normal" | "hard";
export type Weather = "clear" | "rain" | "thunder";
export type RuleGroup = "jugadores" | "mundo" | "criaturas" | "avanzado";

export interface Rule {
  key: string;
  type: "bool" | "int";
  min?: number;
  max?: number;
  group: RuleGroup;
  label: string;
  help: string;
  value: boolean | number | null;
  supported: boolean;
}

export interface WorldInfo {
  online: boolean;
  levelName: string;
  seed: string | null;
  hardcore: boolean;
  difficulty: Difficulty | null;
  difficultyLocked: boolean;
  daytime: number | null;
  day: number | null;
  weather: Weather | null;
  border: { size: number; centerX: number; centerZ: number } | null;
  spawn: { x: number; y: number; z: number } | null;
  snake: boolean;
  rules: Rule[];
  sizeMb: number | null;
}

export interface Welcome {
  enabled: boolean;
  title: string;
  subtitle: string;
  message: string;
  rules: string[];
  showRules: boolean;
}

export interface PregenTask {
  world: string;
  state: "running" | "paused" | "finished" | "stopped";
  percent: number;
  processed: number;
  eta: string | null;
  rate: number | null;
  updatedAt: number;
}

export interface PregenInfo {
  supported: boolean;
  installed: boolean;
  worlds: { overworld: string; nether: string; end: string } | null;
  tasks: PregenTask[];
}

export interface WorldResponse {
  world: WorldInfo;
  motd: string;
  maxPlayers: number;
  hasIcon: boolean;
  welcome: Welcome;
  pregen: PregenInfo;
  running: boolean;
}

export const DIFFICULTY_INFO: { id: Difficulty; label: string; emoji: string; help: string }[] = [
  { id: "peaceful", label: "Pacífico", emoji: "🕊️", help: "Sin monstruos y la vida se recupera sola. Ideal para construir." },
  { id: "easy", label: "Fácil", emoji: "🙂", help: "Monstruos débiles. El hambre nunca te mata." },
  { id: "normal", label: "Normal", emoji: "⚔️", help: "La experiencia de siempre." },
  { id: "hard", label: "Difícil", emoji: "💀", help: "Monstruos fuertes; el hambre sí puede matarte." },
];

export const WEATHER_INFO: { id: Weather; label: string; emoji: string }[] = [
  { id: "clear", label: "Despejado", emoji: "☀️" },
  { id: "rain", label: "Lluvia", emoji: "🌧️" },
  { id: "thunder", label: "Tormenta", emoji: "⛈️" },
];

export const TIME_PRESETS: { id: string; label: string; emoji: string; ticks: number }[] = [
  { id: "sunrise", label: "Amanecer", emoji: "🌅", ticks: 23000 },
  { id: "day", label: "Mañana", emoji: "🌤️", ticks: 1000 },
  { id: "noon", label: "Mediodía", emoji: "☀️", ticks: 6000 },
  { id: "sunset", label: "Atardecer", emoji: "🌇", ticks: 12000 },
  { id: "night", label: "Noche", emoji: "🌙", ticks: 13000 },
  { id: "midnight", label: "Medianoche", emoji: "🌌", ticks: 18000 },
];

export const RULE_GROUPS: { id: RuleGroup; label: string; emoji: string }[] = [
  { id: "jugadores", label: "Jugadores", emoji: "🧍" },
  { id: "mundo", label: "Mundo", emoji: "🌍" },
  { id: "criaturas", label: "Criaturas", emoji: "🐑" },
  { id: "avanzado", label: "Avanzado", emoji: "⚙️" },
];

// 0 ticks = 6:00 en Minecraft
export function clock(ticks: number): string {
  const total = ((ticks / 1000 + 6) % 24 + 24) % 24;
  const h = Math.floor(total);
  const m = Math.floor((total - h) * 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function isNight(ticks: number): boolean {
  return ticks >= 12800 && ticks < 23200;
}

// ── Colores de Minecraft (§) ──────────────────────────────

export const MC_COLORS: Record<string, { name: string; hex: string }> = {
  "0": { name: "Negro", hex: "#000000" },
  "1": { name: "Azul oscuro", hex: "#0000AA" },
  "2": { name: "Verde oscuro", hex: "#00AA00" },
  "3": { name: "Turquesa", hex: "#00AAAA" },
  "4": { name: "Rojo oscuro", hex: "#AA0000" },
  "5": { name: "Morado", hex: "#AA00AA" },
  "6": { name: "Dorado", hex: "#FFAA00" },
  "7": { name: "Gris", hex: "#AAAAAA" },
  "8": { name: "Gris oscuro", hex: "#555555" },
  "9": { name: "Azul", hex: "#5555FF" },
  a: { name: "Verde", hex: "#55FF55" },
  b: { name: "Celeste", hex: "#55FFFF" },
  c: { name: "Rojo", hex: "#FF5555" },
  d: { name: "Rosado", hex: "#FF55FF" },
  e: { name: "Amarillo", hex: "#FFFF55" },
  f: { name: "Blanco", hex: "#FFFFFF" },
};

export const MC_FORMATS: { code: string; label: string; title: string }[] = [
  { code: "l", label: "N", title: "Negrita" },
  { code: "o", label: "K", title: "Cursiva" },
  { code: "n", label: "S", title: "Subrayado" },
  { code: "m", label: "T", title: "Tachado" },
  { code: "r", label: "↺", title: "Quitar colores y formato" },
];

export interface Span {
  text: string;
  color: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
}

// "&aHola &lmundo" (o con §) → trozos con su estilo
export function parseColors(text: string, base = "#AAAAAA"): Span[] {
  const out: Span[] = [];
  let st: Omit<Span, "text"> = { color: base, bold: false, italic: false, underline: false, strike: false };
  let buf = "";
  const flush = () => { if (buf) { out.push({ ...st, text: buf }); buf = ""; } };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const code = text[i + 1]?.toLowerCase();
    if ((ch === "&" || ch === "§") && code && /[0-9a-fk-or]/.test(code)) {
      flush();
      if (MC_COLORS[code]) st = { color: MC_COLORS[code].hex, bold: false, italic: false, underline: false, strike: false };
      else if (code === "l") st = { ...st, bold: true };
      else if (code === "o") st = { ...st, italic: true };
      else if (code === "n") st = { ...st, underline: true };
      else if (code === "m") st = { ...st, strike: true };
      else if (code === "r") st = { color: base, bold: false, italic: false, underline: false, strike: false };
      i++;
      continue;
    }
    buf += ch;
  }
  flush();
  return out;
}

export const toAmp = (s: string) => s.replace(/§/g, "&");
export const plainLength = (s: string) => s.replace(/[&§][0-9a-fk-or]/gi, "").length;
