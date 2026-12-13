// =========================================================
// SCRIPT — Quita la verificación en dos pasos de un usuario
// (si perdiste el celular y los códigos de recuperación)
//   npm run reset-2fa -- pancho
// Solo se puede correr en el servidor (necesita acceso a la base).
// =========================================================

import 'dotenv/config'
import { Pool } from 'pg'
import { getPoolConfig } from '../src/plugins/db'

const username = process.argv[2]
if (!username) {
  console.error('Uso: npm run reset-2fa -- <usuario>')
  process.exit(1)
}

async function main() {
  const pool = new Pool(getPoolConfig())
  try {
    const r = await pool.query(
      'UPDATE users SET totp_enabled = FALSE, totp_secret = NULL, totp_recovery = NULL WHERE username = $1', [username])
    if (!r.rowCount) {
      console.error(`❌ No existe el usuario "${username}"`)
      process.exitCode = 1
    } else {
      console.log(`✅ Verificación en dos pasos quitada a "${username}". Actívala de nuevo en Ajustes.`)
    }
  } finally {
    await pool.end()
  }
}

void main()
