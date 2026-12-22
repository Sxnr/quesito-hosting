// =========================================================
// Bots — tipos, plantillas y detección de Node o Python
// =========================================================

import type { EventEmitter } from 'events'
import type { ChildProcess } from 'child_process'
import fs from 'fs'
import path from 'path'
import type { BotRuntimeChoice } from './runtimes'

// ── Plantillas (backend/templates/bots/<id>) ─────────────
export const TEMPLATES_DIR = path.join(__dirname, '../../templates/bots')
export interface BotTemplate { id: string; name: string; runtime: 'node' | 'python'; runCommand: string; description: string; env: string[] }
export function listTemplates(): BotTemplate[] {
  try { return JSON.parse(fs.readFileSync(path.join(TEMPLATES_DIR, 'index.json'), 'utf8')) } catch { return [] }
}

// ── Node o Python según los archivos del bot ─────────────
export type BotLang = 'node' | 'python' | null
export function detectRuntime(dir: string): BotLang {
  const has = (f: string) => fs.existsSync(path.join(dir, f))
  if (has('package.json')) return 'node'
  if (has('requirements.txt') || has('pyproject.toml') || has('main.py') || has('bot.py')) return 'python'
  return null
}

export interface PackageJson { name?: string; main?: string; scripts?: Record<string, string> }

export type BotStatus =
  | 'offline' | 'starting' | 'online' | 'stopping' | 'crashed' | 'installing'

export interface BotMeta {
  id: number
  name: string
  source: 'upload' | 'git' | 'template'
  repo?: string
  branch?: string             // rama clonada (si se eligió una)
  subdir?: string             // carpeta del bot dentro del repo
  template?: string
  runCommand: string
  autostart: boolean
  createdAt: string
  // env NO se serializa en las listas (se mantiene en el servidor)
  env?: Record<string, string>
  // Auto-deploy por webhook de GitHub (secreto cifrado con secretBox)
  webhook?: BotWebhook
  // Lenguaje y versión (auto = según los archivos del bot)
  runtime?: BotRuntimeChoice
  // Reinicia el bot si su memoria pasa de este límite (MB, 0 = sin límite)
  memoryLimitMb?: number
  // Nombres de los secretos compartidos que recibe como variables
  sharedSecrets?: string[]
}

export interface BotWebhook {
  secret: string
  branch: string | null        // null = la rama que tiene clonada el bot
  last?: { at: string; ok: boolean; message: string; commit?: string }
}

// Lo que se puede mostrar de un bot (sin env ni secreto del webhook)
export type PublicBotMeta = Omit<BotMeta, 'env' | 'webhook'> & { autoDeploy: boolean }
export function publicMeta(m: BotMeta): PublicBotMeta {
  const { env: _env, webhook, ...rest } = m
  void _env
  return { ...rest, autoDeploy: !!webhook }
}

export interface BotRuntime extends EventEmitter {
  proc: ChildProcess | null
  status: BotStatus
  consoleLog: string[]
  stopRequested: boolean
  restartCount: number
  restartsAt: number[]
  startedAt: number | null
  memoryMb: number | null
  overLimit: number
  memoryRestarts: number
  memoryRestartsAt?: number[]
}
