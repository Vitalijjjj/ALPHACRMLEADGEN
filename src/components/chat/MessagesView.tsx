'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { ChevronLeft, ExternalLink, Search } from 'lucide-react'
import { ChatPanel } from './ChatPanel'
import { TgAvatar } from './tg'

interface Thread { key: string; dealId: string; dealName: string; client: string; manager: string | null; channel: string; account: string; lastText: string; lastOut: boolean; lastAt: string; unread: number }

const when = (iso: string) => {
  const d = new Date(iso)
  return d.toDateString() === new Date().toDateString() ? d.toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString('uk-UA', { day: '2-digit', month: '2-digit' })
}

// «Повідомлення»: ліворуч — розмови (непрочитані зверху), праворуч — переписка з лідом
export default function MessagesView() {
  const [threads, setThreads] = useState<Thread[] | null>(null)
  const [error, setError] = useState('')
  const [current, setCurrent] = useState<Thread | null>(null)
  const [q, setQ] = useState('')
  useEffect(() => {
    const load = () => {
      if (document.hidden) return
      fetch('/api/chat/conversations').then(async r => { if (r.ok) { setThreads((await r.json()).threads); setError('') } else setError(r.status === 403 ? 'Немає доступу до повідомлень' : 'Не вдалося завантажити розмови') }).catch(() => {})
    }
    load(); const t = setInterval(load, 8000); return () => clearInterval(t)
  }, [])
  const shown = threads?.filter(t => `${t.client} ${t.dealName} ${t.lastText}`.toLowerCase().includes(q.trim().toLowerCase()))
  return (
    <div className="flex h-[calc(100dvh-64px)] min-h-0 gap-3 p-3 sm:p-4">
      <aside className={`w-full min-h-0 flex-col rounded-xl border border-[var(--border)] bg-[var(--surface)] md:flex md:w-80 ${current ? 'hidden' : 'flex'}`}>
        <div className="p-2.5 border-b border-[var(--border)]">
          <label className="flex items-center gap-2 rounded-lg border border-white/[0.1] bg-white/[0.03] px-2.5 py-1.5">
            <Search size={14} className="text-[var(--text-muted)]" />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Пошук" className="w-full bg-transparent text-sm text-[var(--text)] outline-none" />
          </label>
        </div>
        <div className="flex-1 overflow-y-auto">
          {shown?.map(t => (
            <button key={t.key} type="button" onClick={() => setCurrent(t)} className={`flex w-full gap-2.5 px-3 py-2 text-left transition-colors cursor-pointer ${current?.key === t.key ? 'bg-[var(--accent-subtle)]' : 'hover:bg-white/[0.04]'}`}>
              <TgAvatar name={t.client} channel={t.channel} src={`/api/chat/deal/${t.dealId}/avatar`} className="w-9 h-9 text-xs" />
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline gap-2"><span className="truncate text-sm text-[var(--text)]">{t.client}</span><span className="ml-auto shrink-0 text-[10px] text-[var(--text-muted)]">{when(t.lastAt)}</span></span>
                <span className="block truncate text-xs text-[var(--text-muted)]">{t.lastOut && 'Ви: '}{t.lastText}</span>
              </span>
              {t.unread > 0 && <span className="h-5 min-w-5 self-center rounded-full bg-[var(--accent)] px-1.5 text-center text-xs font-semibold text-black">{t.unread}</span>}
            </button>
          ))}
          {(error || shown?.length === 0) && <p className="p-6 text-center text-sm text-[var(--text-muted)]">{error || 'Розмов немає. Тут з’являться переписки з лідами з підключених Telegram і WhatsApp.'}</p>}
          {!threads && !error && <p className="p-6 text-center text-sm text-[var(--text-muted)]">Завантажую…</p>}
        </div>
      </aside>
      <main className={`min-w-0 min-h-0 flex-1 flex-col md:flex ${current ? 'flex' : 'hidden'}`}>
        {current && (
          <div className="flex items-center gap-3 pb-2 text-sm">
            <button type="button" onClick={() => setCurrent(null)} className="flex items-center gap-1 text-[var(--text-muted)] hover:text-[var(--text)] md:hidden cursor-pointer"><ChevronLeft size={14} /> До списку</button>
            <Link href={`/leads?open=${current.dealId}`} className="ml-auto flex items-center gap-1 text-xs text-[var(--text-muted)] hover:text-[var(--text)]">Картка ліда <ExternalLink size={12} /></Link>
          </div>
        )}
        {current ? <div className="min-h-0 flex-1"><ChatPanel key={current.dealId} dealId={current.dealId} title={current.client} /></div> : <p className="m-auto text-sm text-[var(--text-muted)]">Оберіть розмову</p>}
      </main>
    </div>
  )
}
