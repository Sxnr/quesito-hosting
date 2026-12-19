// Skins de Minecraft: el backend las pide a mc-heads.net (con caché).
// Las imágenes necesitan el token, así que se bajan como blob.
import { useEffect, useState } from "react";
import { api } from "../../../services/api";

type Kind = "avatar" | "body";
const cache = new Map<string, Promise<string | null>>();

function load(kind: Kind, name: string): Promise<string | null> {
  const key = `${kind}/${name.toLowerCase()}`;
  let p = cache.get(key);
  if (!p) {
    p = api
      .get(`/api/minecraft/skin/${kind}/${encodeURIComponent(name.replace(/^[.*]/, ""))}`, { responseType: "blob" })
      .then((r) => URL.createObjectURL(r.data as Blob))
      .catch(() => null);
    cache.set(key, p);
  }
  return p;
}

export function Skin({ name, kind = "avatar", size = 40, className = "" }: { name: string; kind?: Kind; size?: number; className?: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    load(kind, name).then((u) => { if (alive) setSrc(u); });
    return () => { alive = false; };
  }, [kind, name]);
  const h = kind === "body" ? Math.round(size * 1.6) : size;
  return src ? (
    <img src={src} alt={`Skin de ${name}`} width={size} height={h} className={`pl-skin pl-skin--${kind} ${className}`} loading="lazy" />
  ) : (
    <span className={`pl-skin pl-skin--${kind} pl-skin--empty ${className}`} style={{ width: size, height: h }} aria-hidden>
      {name.replace(/^[.*]/, "").slice(0, 1).toUpperCase()}
    </span>
  );
}
