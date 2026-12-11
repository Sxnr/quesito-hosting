// =========================================================
// SCRIPT — Crea (o resetea) un usuario admin
//   npm run create-admin                 → usuario "admin", contraseña aleatoria
//   npm run create-admin -- pancho       → usuario "pancho", contraseña aleatoria
//   ADMIN_PASSWORD='...' npm run create-admin -- pancho   → contraseña propia
// La contraseña se muestra UNA vez en pantalla: guárdala.
// =========================================================

import 'dotenv/config'
import crypto from 'crypto'
import bcrypt from 'bcrypt'
import { Pool } from 'pg'
import { getPoolConfig } from '../src/plugins/db'

const ADMIN_USERNAME = process.argv[2] || 'admin'
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || crypto.randomBytes(12).toString('base64url')

if (ADMIN_PASSWORD.length < 10) {
  console.error('❌ La contraseña debe tener al menos 10 caracteres')
  process.exit(1)
}

async function createAdmin() {
  const pool = new Pool(getPoolConfig())

  try {
    // Genera el hash con 12 rondas de salt — balance seguridad/velocidad
    console.log('Generando hash de contraseña...')
    const hash = await bcrypt.hash(ADMIN_PASSWORD, 12)

    // Inserta el usuario — si ya existe, actualiza el password
    const result = await pool.query(
      `INSERT INTO users (username, password_hash, role)
       VALUES ($1, $2, 'admin')
       ON CONFLICT (username)
       DO UPDATE SET password_hash = $2
       RETURNING id, username, role`,
      [ADMIN_USERNAME, hash]
    )

    console.log('✅ Usuario admin creado:')
    console.table(result.rows[0])
    console.log(`\nCredenciales de acceso:`) 
    console.log(`  Usuario:    ${ADMIN_USERNAME}`)
    console.log(`  Contraseña: ${ADMIN_PASSWORD}`)

  } catch (err) {
    console.error('❌ Error creando admin:', err)
    process.exitCode = 1
  } finally {
    await pool.end()
  }
}

createAdmin()