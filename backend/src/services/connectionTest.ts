// =========================================================
// PROBAR CONEXIÓN — Revisa paso a paso por qué un jugador
// podría no poder entrar a un servidor de Minecraft:
//   1. ¿Está encendido?
//   2. ¿El proceso escucha en su puerto?
//   3. ¿El dominio apunta a la IP correcta? (DNS público 1.1.1.1)
//   4. ¿Se puede entrar DESDE INTERNET? (mcsrvstat.us lo prueba
//      desde afuera; probarlo desde la misma casa engaña)
// =========================================================

import { Resolver } from 'dns/promises'
import { hostListeningPorts } from '../utils/ports'

export type StepState = 'ok' | 'bad' | 'warn' | 'skip'
export interface Step { id: string; title: string; state: StepState; detail: string; fix?: string }

export interface TestInput {
  running: boolean
  online: boolean              // ya terminó de arrancar ("Done")
  port: number
  fqdn: string | null          // survival.quesitohosting.shop (si tiene dominio)
  expectedIp: string           // IP que deberían ver los jugadores (casa o VPS)
  relay: boolean
  bedrockPort?: number | null  // Geyser (UDP), si está instalado
}

const UA = 'quesito-hosting/1.0 (prueba de conexión)'

function resolver() {
  const r = new Resolver({ timeout: 4000, tries: 2 })
  r.setServers(['1.1.1.1', '8.8.8.8'])
  return r
}

interface McStatus { online: boolean; players?: { online: number; max: number }; version?: string; debug?: { ping?: boolean; srv?: boolean } }

async function external(address: string, bedrock = false): Promise<McStatus | null> {
  try {
    const url = `https://api.mcsrvstat.us/${bedrock ? 'bedrock/' : ''}3/${encodeURIComponent(address)}`
    const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(12_000) })
    if (!res.ok) return null
    return (await res.json()) as McStatus
  } catch {
    return null
  }
}

export async function testMinecraft(i: TestInput): Promise<Step[]> {
  const steps: Step[] = []

  // 1. Encendido
  steps.push(i.online
    ? { id: 'running', title: 'Servidor encendido', state: 'ok', detail: 'El servidor está en línea.' }
    : i.running
      ? { id: 'running', title: 'Servidor encendido', state: 'warn', detail: 'Todavía está arrancando: espera a que diga "En línea" y prueba de nuevo.' }
      : { id: 'running', title: 'Servidor encendido', state: 'bad', detail: 'El servidor está apagado.', fix: 'Enciéndelo y vuelve a probar.' })

  // 2. Puerto local
  const listening = hostListeningPorts().has(i.port)
  steps.push(listening
    ? { id: 'port', title: `Escuchando en el puerto ${i.port}`, state: 'ok', detail: 'El servidor acepta conexiones en el equipo.' }
    : { id: 'port', title: `Escuchando en el puerto ${i.port}`, state: i.running ? 'bad' : 'skip',
        detail: i.running ? 'Nada escucha en ese puerto.' : 'Se revisa cuando el servidor esté encendido.',
        fix: i.running ? 'Revisa server-port en Configuración y la consola por errores al arrancar.' : undefined })

  // 3. DNS
  let address = i.expectedIp ? `${i.expectedIp}:${i.port}` : ''
  if (i.fqdn) {
    try {
      const ips = await resolver().resolve4(i.fqdn)
      const okIp = !i.expectedIp || ips.includes(i.expectedIp)
      let srvOk = i.port === 25565
      try {
        const srv = await resolver().resolveSrv(`_minecraft._tcp.${i.fqdn}`)
        srvOk = srvOk || srv.some((s) => s.port === i.port)
      } catch { /* sin SRV */ }
      steps.push(okIp && srvOk
        ? { id: 'dns', title: `Dominio ${i.fqdn}`, state: 'ok', detail: `Apunta a ${i.relay ? 'tu VPS (relay)' : 'tu IP'}${i.port !== 25565 ? ` y el registro SRV lleva al puerto ${i.port}` : ''}.` }
        : { id: 'dns', title: `Dominio ${i.fqdn}`, state: 'bad',
            detail: !okIp ? `Apunta a ${ips.join(', ')}, pero debería apuntar a ${i.relay ? 'tu VPS' : 'tu IP pública'}.` : `Falta el registro SRV hacia el puerto ${i.port}: sin él, hay que escribir ${i.fqdn}:${i.port}.`,
            fix: 'Pestaña Red y Dominio → vuelve a publicar el dominio (o espera unos minutos a que se actualice el DNS).' })
      address = i.fqdn
    } catch {
      steps.push({ id: 'dns', title: `Dominio ${i.fqdn}`, state: 'bad', detail: 'El dominio no existe todavía en el DNS público.', fix: 'Pestaña Red y Dominio → publicar dominio. Los cambios de DNS pueden tardar unos minutos.' })
      if (address === '') address = i.fqdn
    }
  } else {
    steps.push({ id: 'dns', title: 'Dominio', state: 'skip', detail: 'Sin dominio: los jugadores entran con IP y puerto.', fix: 'Opcional: publica un dominio en Red y Dominio para no compartir tu IP.' })
  }

  // 4. Desde internet
  if (!i.online || !address) {
    steps.push({ id: 'internet', title: 'Se puede entrar desde internet', state: 'skip', detail: !address ? 'No se conoce la IP pública del servidor.' : 'Se revisa cuando el servidor esté en línea.' })
  } else {
    const st = await external(address)
    if (!st) {
      steps.push({ id: 'internet', title: 'Se puede entrar desde internet', state: 'warn', detail: 'No se pudo consultar el servicio de prueba externo. Inténtalo en un rato.' })
    } else if (st.online) {
      steps.push({ id: 'internet', title: 'Se puede entrar desde internet', state: 'ok',
        detail: `Respondió desde afuera${st.version ? ` (${st.version})` : ''}${st.players ? ` · ${st.players.online}/${st.players.max} jugadores` : ''}. Comparte: ${address}` })
    } else {
      steps.push({ id: 'internet', title: 'Se puede entrar desde internet', state: 'bad',
        detail: `Desde afuera no responde en ${address}.`,
        fix: i.relay
          ? 'Revisa el túnel del relay (wg show) y que el VPS reenvíe este puerto.'
          : `Abre el puerto ${i.port} TCP en el router hacia este equipo (SERVIDOR.md, paso 1.3) y revisa el firewall. Con CGNAT no se puede: usa el relay.` })
    }
    // Bedrock por Geyser (UDP)
    if (i.bedrockPort) {
      const host = i.fqdn ?? i.expectedIp
      const bs = host ? await external(`${host}:${i.bedrockPort}`, true) : null
      steps.push(bs?.online
        ? { id: 'bedrock', title: 'Bedrock (celular/consola)', state: 'ok', detail: `Responde en ${host} puerto ${i.bedrockPort}.` }
        : { id: 'bedrock', title: 'Bedrock (celular/consola)', state: bs ? 'bad' : 'warn',
            detail: bs ? `No responde en el puerto ${i.bedrockPort} UDP.` : 'No se pudo consultar el servicio de prueba externo.',
            fix: bs ? `Abre el puerto ${i.bedrockPort} UDP en el router (es distinto al de Java) y reinicia el servidor si acabas de instalar Geyser.` : undefined })
    }
  }
  return steps
}
