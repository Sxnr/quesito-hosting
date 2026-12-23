// =========================================================
// COMUNIDAD — Chat del panel y solicitudes de mods
// =========================================================

import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import DashboardLayout from '../layouts/DashboardLayout'
import PageHelp from '../components/PageHelp'
import Chat from '../components/community/Chat'
import ModRequests from '../components/community/ModRequests'
import { getStoredUser } from '../services/auth'

export default function CommunityPage() {
  const me = getStoredUser() as { id: number; username: string; role: string }
  const [params, setParams] = useSearchParams()
  const [tab, setTab] = useState<'chat' | 'mods'>(params.get('tab') === 'mods' ? 'mods' : 'chat')
  const go = (t: 'chat' | 'mods') => { setTab(t); setParams(t === 'mods' ? { tab: 'mods' } : {}, { replace: true }) }
  return (
    <DashboardLayout>
      <div className="dashboard-content">
        <div className="page-header">
          <div>
            <h1 className="page-title">Comunidad</h1>
            <p className="page-subtitle">Conversa con los demás y pide mods para los servidores</p>
          </div>
        </div>
        <PageHelp id="comunidad">
          El chat es uno solo para todos los que entran al panel. Escribe <b>@nombre</b> para que a esa persona le llegue un aviso.
          En «Pedir mods» buscas un mod o plugin y quien administra el servidor lo instala con un clic.
        </PageHelp>
        <div className="cm-tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'chat'} className={`cm-tab ${tab === 'chat' ? 'cm-tab--on' : ''}`} onClick={() => go('chat')}>💬 Chat</button>
          <button role="tab" aria-selected={tab === 'mods'} className={`cm-tab ${tab === 'mods' ? 'cm-tab--on' : ''}`} onClick={() => go('mods')}>🧩 Pedir mods</button>
        </div>
        {tab === 'chat' ? <Chat me={me} /> : <ModRequests />}
      </div>
    </DashboardLayout>
  )
}
