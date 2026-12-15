// Bot de Discord (discord.js v14) — plantilla de Quesito Hosting
// 1. Crea la aplicación en https://discord.com/developers/applications
// 2. Pestaña Bot → Reset Token → pégalo en el .env (Configuración del bot en el panel)
// 3. Invítalo con el enlace de OAuth2 (scopes: bot, applications.commands)
require('dotenv').config()
const { Client, Events, GatewayIntentBits, REST, Routes, SlashCommandBuilder } = require('discord.js')

const token = process.env.DISCORD_TOKEN
if (!token) {
  console.error('Falta DISCORD_TOKEN en el .env (Configuración → Editar .env)')
  process.exit(1)
}

const commands = [
  new SlashCommandBuilder().setName('ping').setDescription('Responde con pong y la latencia'),
  new SlashCommandBuilder().setName('hola').setDescription('Saluda'),
].map((c) => c.toJSON())

const client = new Client({ intents: [GatewayIntentBits.Guilds] })

client.once(Events.ClientReady, async (c) => {
  console.log(`Conectado como ${c.user.tag}`)
  // Registra los comandos de barra (pueden tardar unos minutos en aparecer)
  await new REST().setToken(token).put(Routes.applicationCommands(c.user.id), { body: commands })
  console.log(`${commands.length} comandos registrados`)
})

client.on(Events.InteractionCreate, async (i) => {
  if (!i.isChatInputCommand()) return
  if (i.commandName === 'ping') await i.reply(`🏓 Pong! ${client.ws.ping} ms`)
  if (i.commandName === 'hola') await i.reply(`¡Hola, ${i.user}! 🧀`)
})

client.login(token).catch((err) => {
  console.error(err.code === 'TokenInvalid'
    ? 'El DISCORD_TOKEN no es válido. Cópialo de nuevo desde el Developer Portal.'
    : `No se pudo conectar a Discord: ${err.message}`)
  process.exit(1)
})
