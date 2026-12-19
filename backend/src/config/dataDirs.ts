// =========================================================
// CARPETAS DE DATOS — Todo lo que el panel lee y escribe en disco.
// La usa deploy/sin-root/migrar-a-usuario.sh para saber qué
// carpetas pasarle al usuario "quesito":
//   node dist/config/dataDirs.js
// =========================================================

import 'dotenv/config'
import path from 'path'
import { MC_CONFIG } from './minecraft'
import { TR_CONFIG } from './terraria'
import { TS_CONFIG } from './teamspeak'
import { BOT_CONFIG } from './bots'
import { DB_MODULE_CONFIG } from './databases'
import { WEB_MODULE_CONFIG } from './webhosting'

export function dataDirs(): string[] {
  const dirs = [
    MC_CONFIG.serversDir, MC_CONFIG.jarsDir, MC_CONFIG.backupsDir,
    TR_CONFIG.serversDir, TR_CONFIG.cacheDir, TR_CONFIG.backupsDir,
    TS_CONFIG.serversDir, TS_CONFIG.cacheDir, TS_CONFIG.backupsDir,
    BOT_CONFIG.baseDir, BOT_CONFIG.backupsDir, DB_MODULE_CONFIG.baseDir, WEB_MODULE_CONFIG.baseDir,
  ]
  // Copia de los backups en otro disco (si está configurada)
  if (process.env.BACKUP_MIRROR_DIR?.trim()) dirs.push(process.env.BACKUP_MIRROR_DIR.trim())
  return [...new Set(dirs.map((d) => path.resolve(d)))]
}

if (require.main === module) {
  for (const d of dataDirs()) console.log(d)
}
