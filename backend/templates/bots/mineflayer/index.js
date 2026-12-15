// Bot de Minecraft (mineflayer) — plantilla de Quesito Hosting
// Entra a un servidor, saluda, responde en el chat y se reconecta solo.
// Para servidores con online-mode=true necesita una cuenta: MC_AUTH=microsoft
require('dotenv').config()
const mineflayer = require('mineflayer')

const opts = {
  host: process.env.MC_HOST || '127.0.0.1',
  port: Number(process.env.MC_PORT || 25565),
  username: process.env.MC_USERNAME || 'QuesitoBot',
  auth: process.env.MC_AUTH || 'offline',
  version: process.env.MC_VERSION || false,
}

function start() {
  const bot = mineflayer.createBot(opts)
  bot.once('spawn', () => {
    console.log(`Conectado a ${opts.host}:${opts.port} como ${bot.username}`)
    bot.chat('¡Hola! Soy un bot de Quesito Hosting 🧀')
  })
  bot.on('chat', (user, message) => {
    if (user === bot.username) return
    if (message === '!ping') bot.chat(`pong, ${user}`)
    if (message === '!pos') {
      const p = bot.entity.position
      bot.chat(`Estoy en ${p.x.toFixed(0)} ${p.y.toFixed(0)} ${p.z.toFixed(0)}`)
    }
  })
  bot.on('kicked', (reason) => console.log('Expulsado:', JSON.stringify(reason)))
  bot.on('error', (err) => console.log('Error:', err.message))
  bot.on('end', () => {
    console.log('Desconectado: reintento en 10 s')
    setTimeout(start, 10_000)
  })
}

start()
