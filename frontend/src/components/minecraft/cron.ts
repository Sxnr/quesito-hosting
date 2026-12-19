// Horarios (cron) en palabras: compartido por Tareas y Eventos

export const DAYS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];

// Frecuencias simples → cron. "custom" deja escribir el cron a mano.
export type Freq = "daily" | "weekly" | "hours" | "hourly" | "custom";

export function buildCron(freq: Freq, time: string, day: number, hours: number, custom: string) {
  const [h, m] = time.split(":").map((x) => parseInt(x) || 0);
  switch (freq) {
    case "daily":
      return `${m} ${h} * * *`;
    case "weekly":
      return `${m} ${h} * * ${day}`;
    case "hours":
      return `${m} */${hours} * * *`;
    case "hourly":
      return `${m} * * * *`;
    default:
      return custom.trim();
  }
}

// Descripción legible de un cron (para los casos comunes)
export function describeCron(cron: string) {
  const p = cron.trim().split(/\s+/);
  if (p.length !== 5) return cron;
  const [mi, ho, dom, mon, dow] = p;
  const pad = (x: string) => x.padStart(2, "0");
  if (/^\d+$/.test(mi) && /^\d+$/.test(ho) && dom === "*" && mon === "*") {
    if (dow === "*") return `Todos los días a las ${pad(ho)}:${pad(mi)}`;
    if (/^\d$/.test(dow)) return `Cada ${DAYS[Number(dow) % 7]} a las ${pad(ho)}:${pad(mi)}`;
  }
  if (/^\d+$/.test(mi) && /^\*\/\d+$/.test(ho) && dom === "*" && mon === "*" && dow === "*")
    return `Cada ${ho.slice(2)} horas (minuto ${mi})`;
  if (/^\d+$/.test(mi) && ho === "*" && dom === "*" && mon === "*" && dow === "*")
    return `Cada hora (minuto ${mi})`;
  return cron;
}

export const fmtDate = (s: string) =>
  new Date(s).toLocaleString("es-CL", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

// cron → campos del formulario (para editar)
export function parseCron(cron: string): { freq: Freq; time: string; day: number; hours: number; custom: string } {
  const p = cron.trim().split(/\s+/);
  const base = { freq: "custom" as Freq, time: "21:00", day: 5, hours: 6, custom: cron };
  if (p.length !== 5) return base;
  const [mi, ho, dom, mon, dow] = p;
  const t = `${ho.padStart(2, "0")}:${mi.padStart(2, "0")}`;
  if (/^\d+$/.test(mi) && /^\d+$/.test(ho) && dom === "*" && mon === "*") {
    if (dow === "*") return { ...base, freq: "daily", time: t };
    if (/^\d$/.test(dow)) return { ...base, freq: "weekly", time: t, day: Number(dow) % 7 };
  }
  return base;
}
