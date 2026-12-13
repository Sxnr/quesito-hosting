// =========================================================
// SEGURIDAD — Revisión del estado de protección del servidor
// ---------------------------------------------------------
// Lista de chequeos que el panel muestra en Configuración:
//   relay anti-DDoS, fugas de la IP de casa en el DNS, firewall,
//   fail2ban, SSH, túnel del panel, JWT y usuario del proceso.
// Solo lee; nunca cambia nada del sistema.
// =========================================================

import { spawnSync } from 'child_process'
import fs from 'fs'
import { MC_CONFIG } from '../config/minecraft'
import { cloudflareService } from './cloudflare'
import { HELPER, isRoot } from '../utils/privileged'

export type CheckState = 'ok' | 'warn' | 'bad' | 'unknown'

export interface SecurityCheck {
  id: string
  title: string
  state: CheckState
  detail: string
  fix?: string
}

const sh = (cmd: string, args: string[]) => {
  try {
    const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 5000 })
    return { ok: r.status === 0, out: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim(), missing: !!r.error }
  } catch {
    return { ok: false, out: '', missing: true }
  }
}

// Oculta la mitad de una IP para mostrarla en pantalla
export const maskIp = (ip: string) => ip.replace(/^(\d+\.\d+)\.\d+\.\d+$/, '$1.x.x')

export class SecurityService {
  private cache: { at: number; checks: SecurityCheck[] } | null = null

  async status(force = false): Promise<{ checks: SecurityCheck[]; score: number; relay: boolean; at: string }> {
    if (!force && this.cache && Date.now() - this.cache.at < 60_000) {
      return this.summary(this.cache.checks, this.cache.at)
    }
    const checks: SecurityCheck[] = []
    const relay = !!MC_CONFIG.edgeIp

    // 1. Relay anti-DDoS (VPS + WireGuard)
    if (!relay) {
      checks.push({
        id: 'relay', title: 'IP de casa oculta (relay anti-DDoS)', state: 'bad',
        detail: 'Los jugadores se conectan directo a la IP de tu casa: cualquiera que la vea puede atacarla y dejarte sin internet.',
        fix: 'Arrienda un VPS con protección DDoS y sigue la guía "Relay anti-DDoS" (SERVIDOR.md §9). Luego pon EDGE_IP en backend/.env.',
      })
    } else {
      const wg = sh('wg', ['show', 'wg0', 'latest-handshakes'])
      const last = parseInt(wg.out.split(/\s+/)[1] ?? '0')
      const age = last ? Math.round(Date.now() / 1000 - last) : null
      checks.push(
        wg.missing
          ? { id: 'relay', title: 'IP de casa oculta (relay anti-DDoS)', state: 'warn', detail: `EDGE_IP configurada (${maskIp(MC_CONFIG.edgeIp)}), pero WireGuard no está instalado en este equipo.`, fix: 'Corre deploy/seguridad/relay-casa.sh en el servidor.' }
          : !wg.ok
            ? { id: 'relay', title: 'IP de casa oculta (relay anti-DDoS)', state: 'bad', detail: 'EDGE_IP configurada, pero el túnel wg0 está apagado: los jugadores no pueden entrar.', fix: 'sudo systemctl restart wg-quick@wg0' }
            : age !== null && age < 180
              ? { id: 'relay', title: 'IP de casa oculta (relay anti-DDoS)', state: 'ok', detail: `Los jugadores entran por el relay ${maskIp(MC_CONFIG.edgeIp)}; el túnel respondió hace ${age} s.` }
              : { id: 'relay', title: 'IP de casa oculta (relay anti-DDoS)', state: 'warn', detail: 'El túnel wg0 existe pero no habla con el VPS hace más de 3 min.', fix: 'Revisa que el VPS esté encendido y que el puerto UDP 51820 esté abierto en su firewall.' },
      )
    }

    // 2. Fugas de la IP de casa en el DNS
    if (cloudflareService.isConfigured()) {
      try {
        const home = await cloudflareService.getHomeIp()
        const recs = await cloudflareService.listExposedRecords()
        const leaks = recs.filter((r) => r.content === home).map((r) => r.name)
        checks.push(
          leaks.length === 0
            ? { id: 'dns', title: 'El DNS no revela la IP de casa', state: 'ok', detail: `Ningún registro visible apunta a tu casa (${maskIp(home)}).` }
            : {
              id: 'dns', title: 'El DNS no revela la IP de casa', state: relay ? 'bad' : 'warn',
              detail: `${leaks.length} registro(s) muestran tu IP de casa: ${leaks.slice(0, 6).join(', ')}${leaks.length > 6 ? '…' : ''}`,
              fix: relay
                ? 'Pulsa "Revisar ahora" en Red y Dominio (el DDNS los pasa al relay) o bórralos en Cloudflare.'
                : 'Es inevitable sin relay. Con el relay activo se corrigen solos.',
            },
        )
      } catch (err) {
        checks.push({ id: 'dns', title: 'El DNS no revela la IP de casa', state: 'unknown', detail: `No se pudo revisar: ${(err as Error).message}` })
      }
    } else {
      checks.push({ id: 'dns', title: 'El DNS no revela la IP de casa', state: 'unknown', detail: 'Cloudflare no está configurado en el panel.' })
    }

    // 3. Firewall del servidor
    // Sin root, la lectura del firewall pasa por el helper (sudo limitado)
    const nft = isRoot() || !fs.existsSync(HELPER) ? sh('nft', ['list', 'table', 'inet', 'quesito']) : sh('sudo', ['-n', HELPER, 'nft-list'])
    if (/no está instalado/.test(nft.out)) nft.missing = true
    checks.push(
      nft.ok
        ? { id: 'firewall', title: 'Firewall con límites anti-flood', state: 'ok', detail: 'Reglas de Quesito activas: solo puertos de juego, SSH desde la red local y límite de conexiones por IP.' }
        : nft.missing
          ? { id: 'firewall', title: 'Firewall con límites anti-flood', state: 'unknown', detail: 'nftables no está instalado.', fix: 'sudo bash deploy/seguridad/firewall-casa.sh' }
          : /Operation not permitted|Permission denied/i.test(nft.out)
            ? { id: 'firewall', title: 'Firewall con límites anti-flood', state: 'unknown', detail: 'El panel no tiene permisos para leer el firewall.', fix: 'Revísalo con: sudo nft list table inet quesito' }
            : { id: 'firewall', title: 'Firewall con límites anti-flood', state: 'bad', detail: 'No hay reglas de Quesito: el servidor acepta conexiones a cualquier puerto abierto.', fix: 'sudo bash deploy/seguridad/firewall-casa.sh' },
    )

    // 4. fail2ban (bloquea a quien prueba contraseñas por SSH)
    const f2b = sh('systemctl', ['is-active', 'fail2ban'])
    checks.push(
      f2b.out === 'active'
        ? { id: 'fail2ban', title: 'Bloqueo de ataques a SSH (fail2ban)', state: 'ok', detail: 'fail2ban está activo.' }
        : { id: 'fail2ban', title: 'Bloqueo de ataques a SSH (fail2ban)', state: f2b.missing ? 'unknown' : 'warn', detail: 'fail2ban no está activo.', fix: 'El script firewall-casa.sh lo instala y configura.' },
    )

    // 5. SSH solo con llave
    const sshd = sh('sshd', ['-T'])
    if (sshd.ok) {
      const pass = /^passwordauthentication yes$/m.test(sshd.out)
      const root = /^permitrootlogin yes$/m.test(sshd.out)
      checks.push(
        !pass && !root
          ? { id: 'ssh', title: 'SSH solo con llave', state: 'ok', detail: 'Contraseñas desactivadas y root sin contraseña.' }
          : { id: 'ssh', title: 'SSH solo con llave', state: 'warn', detail: `${pass ? 'Se puede entrar con contraseña. ' : ''}${root ? 'root puede entrar con contraseña.' : ''}`.trim(), fix: 'firewall-casa.sh lo desactiva si ya tienes una llave SSH configurada.' },
      )
    } else {
      checks.push({ id: 'ssh', title: 'SSH solo con llave', state: 'unknown', detail: 'No se pudo leer la configuración de SSH (requiere permisos de root).' })
    }

    // 6. El panel no expone la IP (va por el túnel de Cloudflare)
    checks.push(
      MC_CONFIG.cfTunnel || process.env.TUNNEL_TOKEN || fs.existsSync('/etc/cloudflared')
        ? { id: 'panel', title: 'Panel detrás de Cloudflare', state: 'ok', detail: 'El panel web se publica por el túnel de Cloudflare: su IP no es visible.' }
        : { id: 'panel', title: 'Panel detrás de Cloudflare', state: 'warn', detail: 'No se detectó el túnel de Cloudflare para el panel.', fix: 'Ver SERVIDOR.md §2 (túnel cloudflared).' },
    )

    // 7. Secreto de sesiones
    const jwt = process.env.JWT_SECRET ?? ''
    checks.push(
      jwt.length >= 32
        ? { id: 'jwt', title: 'Secreto de sesiones robusto', state: 'ok', detail: 'JWT_SECRET tiene 32 caracteres o más.' }
        : { id: 'jwt', title: 'Secreto de sesiones robusto', state: 'bad', detail: 'JWT_SECRET es corto o no existe: alguien podría falsificar sesiones.', fix: 'openssl rand -hex 48 → JWT_SECRET en backend/.env' },
    )

    // 9. Aviso externo si el equipo se cae
    checks.push(
      /^https:\/\//.test(process.env.HEARTBEAT_URL || '')
        ? { id: 'heartbeat', title: 'Aviso externo si el servidor se cae', state: 'ok', detail: 'El panel manda un latido a un servicio externo: si deja de llegar, te avisa.' }
        : { id: 'heartbeat', title: 'Aviso externo si el servidor se cae', state: 'warn', detail: 'Si se corta la luz o internet nadie te avisa (el servidor caído no puede avisar solo).', fix: 'Crea un check gratis en healthchecks.io y pon su URL en HEARTBEAT_URL (backend/.env)' },
    )

    // 8. Usuario del proceso
    const uid = typeof process.getuid === 'function' ? process.getuid() : -1
    checks.push(
      uid === 0
        ? { id: 'root', title: 'Panel sin permisos de root', state: 'warn', detail: 'El backend corre como root: un fallo en un plugin o bot tendría control total del equipo.', fix: 'sudo bash deploy/sin-root/migrar-a-usuario.sh' }
        : { id: 'root', title: 'Panel sin permisos de root', state: 'ok', detail: 'El backend corre con un usuario sin privilegios.' },
    )

    this.cache = { at: Date.now(), checks }
    return this.summary(checks, this.cache.at)
  }

  private summary(checks: SecurityCheck[], at: number) {
    const weight = { ok: 1, warn: 0.5, bad: 0, unknown: 0.5 }
    const score = Math.round((checks.reduce((n, c) => n + weight[c.state], 0) / checks.length) * 100)
    return { checks, score, relay: !!MC_CONFIG.edgeIp, at: new Date(at).toISOString() }
  }
}
