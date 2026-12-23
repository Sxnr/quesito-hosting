// Chat del panel: un canal para todos, con menciones @usuario
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { api, getApiError } from '../../services/api'
import { toast } from '../Toast'
import { useChatStore } from '../../stores/chatStore'

interface Msg { id: string; userId: number | null; username: string; body: string; createdAt: string; deleted: boolean }

const time = (iso: string) => new Date(iso).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })
const day = (iso: string) => {
  const d = new Date(iso); const today = new Date()
  const y = new Date(); y.setDate(today.getDate() - 1)
  if (d.toDateString() === today.toDateString()) return 'Hoy'
  if (d.toDateString() === y.toDateString()) return 'Ayer'
  return d.toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' })
}

/** Resalta @menciones y enlaces (como texto, nunca HTML) */
function Body({ text, me }: { text: string; me: string }) {
  const parts = text.split(/(@[A-Za-z0-9_.-]{2,32}|https?:\/\/[^\s<>"']+)/g)
  return (
    <>
      {parts.map((p, i) => {
        if (/^@/.test(p)) return <span key={i} className={`chat-mention ${p.slice(1).toLowerCase() === me.toLowerCase() ? 'chat-mention--me' : ''}`}>{p}</span>
        if (/^https?:\/\//.test(p)) return <a key={i} href={p} target="_blank" rel="noopener noreferrer nofollow">{p}</a>
        return <span key={i}>{p}</span>
      })}
    </>
  )
}

export default function Chat({ me }: { me: { id: number; username: string; role: string } }) {
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [loaded, setLoaded] = useState(false)
  const [more, setMore] = useState(true)
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)
  const atBottom = useRef(true)
  const lastId = msgs.length ? msgs[msgs.length - 1].id : null
  const clearUnread = useChatStore((s) => s.clear)

  const scrollDown = () => requestAnimationFrame(() => { const el = listRef.current; if (el) el.scrollTop = el.scrollHeight })

  useEffect(() => {
    api.get<{ messages: Msg[] }>('/api/chat').then((r) => { setMsgs(r.data.messages); setMore(r.data.messages.length >= 50); setLoaded(true); scrollDown() })
      .catch((e) => { toast.error(getApiError(e, 'No se pudo cargar el chat')); setLoaded(true) })
  }, [])

  const poll = useCallback(async () => {
    if (document.hidden) return
    try {
      const { data } = await api.get<{ messages: Msg[] }>('/api/chat', { params: lastId ? { after: lastId } : {} })
      if (data.messages.length) {
        setMsgs((prev) => {
          const seen = new Set(prev.map((m) => m.id))
          return [...prev, ...data.messages.filter((m) => !seen.has(m.id))]
        })
        if (atBottom.current) scrollDown()
      }
    } catch { /* reintenta en el siguiente */ }
  }, [lastId])

  useEffect(() => { const t = setInterval(() => { void poll() }, 4000); return () => clearInterval(t) }, [poll])

  // Lo visto queda leído
  useEffect(() => {
    if (!lastId) return
    void api.post('/api/chat/read', { id: lastId }).catch(() => {})
    clearUnread()
  }, [lastId, clearUnread])

  const older = async () => {
    if (!msgs.length) return
    const el = listRef.current; const h = el?.scrollHeight ?? 0
    const { data } = await api.get<{ messages: Msg[] }>('/api/chat', { params: { before: msgs[0].id } })
    setMore(data.messages.length >= 50)
    setMsgs((prev) => [...data.messages, ...prev])
    requestAnimationFrame(() => { if (el) el.scrollTop = el.scrollHeight - h })
  }

  const send = async () => {
    const body = text.trim()
    if (!body || sending) return
    setSending(true)
    try {
      const { data } = await api.post<{ message: Msg }>('/api/chat', { body })
      setMsgs((prev) => (prev.some((m) => m.id === data.message.id) ? prev : [...prev, data.message]))
      setText('')
      atBottom.current = true
      scrollDown()
    } catch (e) { toast.error(getApiError(e, 'No se pudo enviar')) } finally { setSending(false) }
  }

  const remove = async (m: Msg) => {
    if (!window.confirm('¿Borrar este mensaje?')) return
    try { await api.delete(`/api/chat/${m.id}`); setMsgs((prev) => prev.map((x) => (x.id === m.id ? { ...x, deleted: true, body: '' } : x))) }
    catch (e) { toast.error(getApiError(e, 'No se pudo borrar')) }
  }

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send() }
  }

  return (
    <div className="chat card">
      <div className="chat-list" ref={listRef} onScroll={(e) => { const el = e.currentTarget; atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60 }}>
        {more && loaded && msgs.length > 0 && <button className="btn btn-ghost btn-sm chat-older" onClick={older}>Ver mensajes anteriores</button>}
        {loaded && msgs.length === 0 && <p className="chat-empty">Todavía no hay mensajes. ¡Saluda! 👋</p>}
        {msgs.map((m, i) => {
          const prev = msgs[i - 1]
          const newDay = !prev || day(prev.createdAt) !== day(m.createdAt)
          const grouped = !newDay && !!prev && prev.username === m.username && new Date(m.createdAt).getTime() - new Date(prev.createdAt).getTime() < 5 * 60_000
          const mine = m.userId === me.id
          return (
            <div key={m.id}>
              {newDay && <div className="chat-day"><span>{day(m.createdAt)}</span></div>}
              <div className={`chat-msg ${mine ? 'chat-msg--mine' : ''} ${grouped ? 'chat-msg--grouped' : ''}`}>
                {!grouped && <div className="chat-meta"><b>{m.username}</b><small>{time(m.createdAt)}</small></div>}
                <div className="chat-bubble-row">
                  <div className={`chat-bubble ${m.deleted ? 'chat-bubble--deleted' : ''}`} title={time(m.createdAt)}>
                    {m.deleted ? 'Mensaje borrado' : <Body text={m.body} me={me.username} />}
                  </div>
                  {!m.deleted && (mine || me.role === 'admin') && (
                    <button className="chat-del" onClick={() => remove(m)} aria-label="Borrar mensaje" title="Borrar">×</button>
                  )}
                </div>
              </div>
            </div>
          )
        })}
      </div>
      <div className="chat-input">
        <textarea className="input" rows={1} maxLength={1000} placeholder="Escribe un mensaje… (@nombre para avisarle)"
          value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKey} aria-label="Mensaje" />
        <button className="btn btn-primary" onClick={send} disabled={!text.trim() || sending}>Enviar</button>
      </div>
    </div>
  )
}
