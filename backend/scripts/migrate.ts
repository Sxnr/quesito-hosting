// =========================================================
// SCRIPT — Aplica las migraciones SQL pendientes
//   npm run migrate
// ---------------------------------------------------------
// Ejecuta, en orden, los archivos base y luego sql/migrations/*.sql
// (ordenados por nombre: 001_..., 002_...). Cada archivo se registra
// en la tabla schema_migrations y no se vuelve a ejecutar.
// Para un cambio de esquema nuevo: crea sql/migrations/NNN_descripcion.sql
// =========================================================

import 'dotenv/config'
import fs from 'fs'
import path from 'path'
import { Pool } from 'pg'
import { getPoolConfig } from '../src/plugins/db'

const SQL_DIR = path.join(__dirname, '..', 'sql')
// Archivos históricos (idempotentes), en el orden en que deben correr
const BASE_FILES = ['schema.sql', 'schema_modules.sql', 'minecraft_network.sql']

function pendingFiles(): string[] {
  const migDir = path.join(SQL_DIR, 'migrations')
  const extra = fs.existsSync(migDir)
    ? fs.readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort().map((f) => `migrations/${f}`)
    : []
  return [...BASE_FILES, ...extra]
}

async function migrate() {
  const pool = new Pool(getPoolConfig())
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name       VARCHAR(255) PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`)
    const { rows } = await pool.query<{ name: string }>('SELECT name FROM schema_migrations')
    const applied = new Set(rows.map((r) => r.name))

    let count = 0
    for (const file of pendingFiles()) {
      if (applied.has(file)) continue
      const sql = fs.readFileSync(path.join(SQL_DIR, file), 'utf8')
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        await client.query(sql)
        await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file])
        await client.query('COMMIT')
        console.log(`✅ ${file}`)
        count++
      } catch (err) {
        await client.query('ROLLBACK')
        console.error(`❌ Falló ${file}:`, (err as Error).message)
        process.exitCode = 1
        return
      } finally {
        client.release()
      }
    }
    console.log(count ? `Listo: ${count} migración(es) aplicadas.` : 'La base de datos ya está al día.')
  } finally {
    await pool.end()
  }
}

migrate()
