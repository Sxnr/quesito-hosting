// Formatea una velocidad que llega en MB/s: debajo de 1 MB/s muestra KB/s
// (antes 0,004 MB/s se veía como "0.0 MB/s" y parecía que no había tráfico)
export function fmtRate(mbps: number): string {
  if (!Number.isFinite(mbps) || mbps <= 0) return '0 KB/s'
  if (mbps < 1) return `${(mbps * 1024).toFixed(mbps * 1024 < 10 ? 1 : 0)} KB/s`
  return `${mbps.toFixed(mbps < 10 ? 2 : 1)} MB/s`
}

// Igual, pero el valor llega en KB/s
export function fmtKbps(kbps: number): string {
  return fmtRate((kbps || 0) / 1024)
}
