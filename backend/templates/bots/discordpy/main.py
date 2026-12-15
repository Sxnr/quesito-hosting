# Bot de Discord (discord.py) — plantilla de Quesito Hosting
# 1. Crea la aplicación en https://discord.com/developers/applications
# 2. Pestaña Bot → Reset Token → pégalo en el .env (Configuración del bot en el panel)
# 3. Invítalo con el enlace de OAuth2 (scopes: bot, applications.commands)
import os
import sys

import discord
from discord import app_commands
from dotenv import load_dotenv

load_dotenv()
TOKEN = os.getenv("DISCORD_TOKEN")
if not TOKEN:
    print("Falta DISCORD_TOKEN en el .env (Configuración → Editar .env)", flush=True)
    sys.exit(1)

intents = discord.Intents.default()
client = discord.Client(intents=intents)
tree = app_commands.CommandTree(client)


@tree.command(name="ping", description="Responde con pong y la latencia")
async def ping(interaction: discord.Interaction):
    await interaction.response.send_message(f"🏓 Pong! {round(client.latency * 1000)} ms")


@tree.command(name="hola", description="Saluda")
async def hola(interaction: discord.Interaction):
    await interaction.response.send_message(f"¡Hola, {interaction.user.mention}! 🧀")


@client.event
async def on_ready():
    synced = await tree.sync()
    print(f"Conectado como {client.user} · {len(synced)} comandos registrados", flush=True)


try:
    client.run(TOKEN, log_handler=None)
except discord.LoginFailure:
    print("El DISCORD_TOKEN no es válido. Cópialo de nuevo desde el Developer Portal.", flush=True)
    sys.exit(1)
