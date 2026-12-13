// =========================================================
// LATIDO EXTERNO — Avisa desde AFUERA si el panel o el equipo se caen.
// Cada HEARTBEAT_INTERVAL_MIN minutos hace un GET a HEARTBEAT_URL
// (por ejemplo un check de healthchecks.io). Si el equipo se apaga,
// se queda sin internet o el panel muere, los pings dejan de llegar y
// ese servicio te avisa por correo, Discord, Telegram… (un servidor
// caído no puede avisar por sí mismo).
// =========================================================

import axios from 'axios'

export class HeartbeatService {
  private timer: NodeJS.Timeout | null = null
  private failures = 0

  constructor(
    private readonly url = (process.env.HEARTBEAT_URL || '').trim(),
    private readonly everyMs = Math.max(1, Number(process.env.HEARTBEAT_INTERVAL_MIN || 5)) * 60_000,
    private readonly log: (m: string) => void = console.log,
  ) {}

  get enabled() { return /^https:\/\//.test(this.url) }

  start() {
    if (!this.enabled) {
      if (this.url) this.log('Latido externo: HEARTBEAT_URL debe empezar con https:// (desactivado)')
      return
    }
    const ping = async () => {
      try {
        await axios.get(this.url, { timeout: 10_000 })
        if (this.failures >= 3) this.log('Latido externo: de nuevo funcionando')
        this.failures = 0
      } catch (err) {
        // Sin internet el ping falla: es justo lo que el servicio externo detecta
        if (++this.failures === 3) this.log(`Latido externo: no se pudo avisar (${(err as Error).message})`)
      }
    }
    void ping()
    this.timer = setInterval(ping, this.everyMs)
    this.log(`Latido externo activo (cada ${this.everyMs / 60_000} min)`)
  }

  stop() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }
}
