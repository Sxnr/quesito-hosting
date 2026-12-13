// =========================================================
// SUBIDA POR PARTES — Cloudflare corta las peticiones de más
// de 100 MB, así que los archivos grandes se mandan en trozos
// de 16 MB. Si se corta la conexión, se reintenta desde donde
// quedó el servidor (responde 409 con lo recibido).
// =========================================================

import axios from "axios";
import { api } from "./api";

const CHUNK = 16 * 1024 * 1024;

function newId() {
  try {
    return crypto.randomUUID().replace(/-/g, "");
  } catch {
    return Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
  }
}

export interface UploadOptions {
  query?: Record<string, string>;
  onProgress?: (sent: number, total: number) => void;
  signal?: AbortSignal;
}

export async function uploadChunked<T = Record<string, unknown>>(url: string, file: Blob, opts: UploadOptions = {}): Promise<T> {
  const id = newId();
  const total = file.size;
  let offset = 0;
  let failures = 0;
  for (;;) {
    const end = Math.min(offset + CHUNK, total);
    const part = file.slice(offset, end);
    try {
      const r = await api.post<T & { received?: number; done?: boolean }>(url, part, {
        params: { ...opts.query, id, offset, total },
        headers: { "Content-Type": "application/octet-stream" },
        signal: opts.signal,
        timeout: 0,
        onUploadProgress: (e) => opts.onProgress?.(offset + (e.loaded ?? 0), total),
      });
      failures = 0;
      offset = r.data.received ?? end;
      opts.onProgress?.(offset, total);
      if (r.data.done || offset >= total) return r.data;
    } catch (err) {
      if (axios.isCancel(err)) throw err;
      const res = (err as { response?: { status?: number; data?: { received?: number } } }).response;
      // El servidor tiene otra cantidad: seguir desde ahí
      if (res?.status === 409 && typeof res.data?.received === "number") {
        offset = res.data.received;
        continue;
      }
      // Corte de red o error 5xx pasajero: reintentar la misma parte
      if ((!res || (res.status ?? 0) >= 500) && ++failures <= 4) {
        await new Promise((r) => setTimeout(r, 1500 * failures));
        continue;
      }
      throw err;
    }
  }
}

export function fmtBytes(n: number | null | undefined): string {
  if (n === null || n === undefined) return "—";
  if (n < 1024) return `${n} B`;
  const u = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(v >= 100 ? 0 : 1)} ${u[i]}`;
}
