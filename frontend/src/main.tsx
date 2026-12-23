import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

// Tailwind CSS — utilities de diseño (dual theme vía `dark:`)
import './index.css'

// Design system en CSS variables (claro/oscuro)
import './styles/variables.css'   // Variables CSS globales
import './styles/base.css'         // Reset y estilos base
import './styles/components.css'   // Componentes reutilizables

// Estilos de todas las páginas, en un solo archivo y en este orden
// (las páginas se cargan por partes, el CSS no: así ningún estilo
// compartido depende de qué página se abrió primero)
import './styles/login.css'
import './styles/toast.css'
import './styles/landing.css'
import './styles/sidebar.css'
import './styles/connection.css'
import './styles/metriccard.css'
import './styles/metricchart.css'
import './styles/serverinfo.css'
import './styles/dashboard.css'
import './styles/processes.css'
import './styles/minecraft.css'
import './styles/settings.css'
import './styles/download-jar.css'
import './styles/minecraft-detail.css'
import './styles/players.css'
import './styles/world.css'
import './styles/manage.css'
import './styles/terraria.css'
import './styles/filemanager.css'
import './styles/bots.css'
import './styles/teamspeak.css'
import './styles/monitoring.css'
import './styles/power.css'
import './styles/databases.css'
import './styles/games.css'
import './styles/bots-h2.css'
import './styles/h3.css'

import App from './App'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)
