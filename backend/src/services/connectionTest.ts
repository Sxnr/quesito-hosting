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
  publicPort?: number          // puerto que se abre en el router (enrutador por dominio); por defecto = port
  fqdn: string | null          // survival.quesitohosting.shop (si tiene dominio)
  expectedIp: string           // IP que deberían ver los jugadores (casa o VPS)
  relay: boolean
  bedrockPort?: number | null  // Geyser (UDP), si está instalado
  tcpshieldTarget?: string | null // dominio detrás de TCPShield (CNAME)
}

const UA = 'quesito-hosting/1.0 (prueba de conexión)'

function resolver() {
  const r = new Resolver({ timeout: 4000, tries: 2 })
  r.setServers(['1.1.1.1', '8.8.8.8'])
  return r
}

interface McStatus { online: boolean; players?: { online: number; max: number }; version?: string; debug?: { ping?: boolean; srv?: boolean } }

interface External { st: McStatus | null; error?: string }

async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(15_000) })
  if (!res.ok) throw new Error(`respondió ${res.status}`)
  return res.json()
}

const why = (err: unknown) => {
  const e = err as Error & { cause?: { code?: string } }
  if (/timeout|aborted/i.test(e.message)) return 'no respondió a tiempo'
  return e.cause?.code ?? e.message
}

// Prueba desde internet con dos servicios (si uno falla, el otro);
// si fallan ambos, devuelve el motivo para mostrarlo
async function external(address: string, bedrock = false): Promise<External> {
  const errors: string[] = []
  try {
    const d = await getJson(`https://api.mcstatus.io/v2/status/${bedrock ? 'bedrock' : 'java'}/${encodeURIComponent(address)}?timeout=5`) as {
      online: boolean; players?: { online: number; max: number }; version?: { name_clean?: string; name?: string }
    }
    return { st: { online: !!d.online, players: d.players, version: d.version?.name_clean ?? d.version?.name } }
  } catch (err) { errors.push(`mcstatus.io ${why(err)}`) }
  try {
    const d = await getJson(`https://api.mcsrvstat.us/${bedrock ? 'bedrock/' : ''}3/${encodeURIComponent(address)}`) as McStatus
    return { st: d }
  } catch (err) { errors.push(`mcsrvstat.us ${why(err)}`) }
  return { st: null, error: errors.join(' · ') }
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

  // 3. DNS (con el enrutador por dominio el SRV y el router usan su puerto)
  const pub = i.publicPort ?? i.port
  let address = i.expectedIp ? `${i.expectedIp}:${pub}` : ''
  if (i.fqdn && i.tcpshieldTarget) {
    // Detrás de TCPShield: el dominio debe ser un CNAME a TCPShield y la
    // prueba desde internet pasa por TCPShield (que reenvía al origen).
    try {
      const cn = (await resolver().resolveCname(i.fqdn)).map((c) => c.toLowerCase().replace(/\.$/, ''))
      steps.push(cn.includes(i.tcpshieldTarget)
        ? { id: 'dns', title: `Dominio ${i.fqdn}`, state: 'ok', detail: `Apunta a TCPShield (${i.tcpshieldTarget}): tu IP no queda a la vista.` }
        : { id: 'dns', title: `Dominio ${i.fqdn}`, state: 'bad', detail: `Apunta a ${cn.join(', ') || 'otro lado'}, pero debería apuntar a ${i.tcpshieldTarget}.`,
            fix: 'Red y Dominio → TCPShield → guardar de nuevo (o espera unos minutos a que se actualice el DNS).' })
    } catch {
      steps.push({ id: 'dns', title: `Dominio ${i.fqdn}`, state: 'bad', detail: 'El dominio todavía no apunta a TCPShield en el DNS público.', fix: 'Espera unos minutos y vuelve a probar.' })
    }
    address = i.fqdn
  } else if (i.fqdn) {
    try {
      const ips = await resolver().resolve4(i.fqdn)
      const okIp = !i.expectedIp || ips.includes(i.expectedIp)
      let srvOk = pub === 25565
      try {
        const srv = await resolver().resolveSrv(`_minecraft._tcp.${i.fqdn}`)
        srvOk = srvOk || srv.some((s) => s.port === pub)
      } catch { /* sin SRV */ }
      steps.push(okIp && srvOk
        ? { id: 'dns', title: `Dominio ${i.fqdn}`, state: 'ok', detail: `Apunta a ${i.relay ? 'tu VPS (relay)' : 'tu IP'}${pub !== 25565 ? ` y el registro SRV lleva al puerto ${pub}${pub !== i.port ? ' (enrutador)' : ''}` : ''}.` }
        : { id: 'dns', title: `Dominio ${i.fqdn}`, state: 'bad',
            detail: !okIp ? `Apunta a ${ips.join(', ')}, pero debería apuntar a ${i.relay ? 'tu VPS' : 'tu IP pública'}.` : `Falta el registro SRV hacia el puerto ${pub}: sin él, hay que escribir ${i.fqdn}:${pub}.`,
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
    const { st, error } = await external(address)
    if (!st) {
      steps.push({ id: 'internet', title: 'Se puede entrar desde internet', state: 'warn',
        detail: `No se pudo consultar los servicios de prueba externos (${error}).`,
        fix: 'Inténtalo en un rato. Mientras, prueba entrar desde el celular con datos móviles (sin Wi-Fi): si entra, el puerto está abierto.' })
    } else if (st.online) {
      steps.push({ id: 'internet', title: 'Se puede entrar desde internet', state: 'ok',
        detail: `Respondió desde afuera${st.version ? ` (${st.version})` : ''}${st.players ? ` · ${st.players.online}/${st.players.max} jugadores` : ''}. Comparte: ${address}` })
    } else {
      steps.push({ id: 'internet', title: 'Se puede entrar desde internet', state: 'bad',
        detail: `Desde afuera no responde en ${address}.`,
        fix: i.tcpshieldTarget
          ? `En el panel de TCPShield revisa que el Backend Set tenga el origen correcto (Red y Dominio → TCPShield) y que el puerto ${i.port} esté abierto en el router.`
          : i.relay
          ? 'Revisa el túnel del relay (wg show) y que el VPS reenvíe este puerto.'
          : `Abre el puerto ${pub} TCP en el router hacia este equipo (SERVIDOR.md, paso 1.3) y revisa el firewall. Con CGNAT no se puede: usa el relay.` })
    }
    // Bedrock por Geyser (UDP)
    if (i.bedrockPort) {
      const host = i.fqdn ?? i.expectedIp
      const bs = host ? (await external(`${host}:${i.bedrockPort}`, true)).st : null
      steps.push(bs?.online
        ? { id: 'bedrock', title: 'Bedrock (celular/consola)', state: 'ok', detail: `Responde en ${host} puerto ${i.bedrockPort}.` }
        : { id: 'bedrock', title: 'Bedrock (celular/consola)', state: bs ? 'bad' : 'warn',
            detail: bs ? `No responde en el puerto ${i.bedrockPort} UDP.` : 'No se pudo consultar el servicio de prueba externo.',
            fix: bs ? `Abre el puerto ${i.bedrockPort} UDP en el router (es distinto al de Java) y reinicia el servidor si acabas de instalar Geyser.` : undefined })
    }
  }
  return steps
}
