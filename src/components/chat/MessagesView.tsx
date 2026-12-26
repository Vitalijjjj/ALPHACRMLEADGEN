'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ChevronLeft, ExternalLink, Search } from 'lucide-react'
import { ChatPanel } from './ChatPanel'
import { TgAvatar } from './tg'
import { UnlinkedList, UnlinkedPane, unlinkedKey, type UnlinkedThread } from './UnlinkedChats'

interface Thread { key: string; dealId: string; dealName: string; client: string; manager: string | null; channel: string; account: string; lastText: string; lastOut: boolean; lastAt: string; unread: number }

const when = (iso: string) => {
  const d = new Date(iso)
  return d.toDateString() === new Date().toDateString() ? d.toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString('uk-UA', { day: '2-digit', month: '2-digit' })
}

// «Повідомлення»: ліворуч — розмови (непрочитані зверху), праворуч — переписка з лідом
export default function MessagesView() {
  const router = useRouter()
  const [threads, setThreads] = useState<Thread[] | null>(null)
  // сторінками по 50: список не тягне сотні розмов кожні 8 с; пошук іде сервером по всіх
  const [limit, setLimit] = useState(50)
  const [total, setTotal] = useState(0)
  const [error, setError] = useState('')
  const [current, setCurrent] = useState<Thread | null>(null)
  const [q, setQ] = useState('')
  // «Без ліда» — лише власник (для інших API відповідає 403, і вкладки немає)
  const [tab, setTab] = useState<'leads' | 'unlinked'>('leads')
  const [unlinked, setUnlinked] = useState<UnlinkedThread[] | null>(null)
  const [curU, setCurU] = useState<UnlinkedThread | null>(null)
  useEffect(() => {
    const load = () => { if (!document.hidden) fetch('/api/chat/unlinked').then(async r => { if (r.ok) setUnlinked((await r.json()).threads) }).catch(() => {}) }
    load(); const t = setInterval(load, 15000); return () => clearInterval(t)
  }, [])
  useEffect(() => {
    const load = () => {
      if (document.hidden) return
      fetch(`/api/chat/conversations?limit=${limit}${q.trim() ? `&q=${encodeURIComponent(q.trim())}` : ''}`).then(async r => { if (r.ok) { const j = await r.json(); setThreads(j.threads); setTotal(j.total ?? j.threads.length); setError('') } else setError(r.status === 403 ? 'Немає доступу до повідомлень' : 'Не вдалося завантажити розмови') }).catch(() => {})
    }
    const first = setTimeout(load, q ? 250 : 0); const t = setInterval(load, 8000); return () => { clearTimeout(first); clearInterval(t) }
  }, [limit, q])
  const shown = threads?.filter(t => `${t.client} ${t.dealName} ${t.lastText}`.toLowerCase().includes(q.trim().toLowerCase()))
  const shownU = unlinked?.filter(t => `${t.name ?? ''} ${t.username ?? ''} ${t.phone ?? ''} ${t.lastText}`.toLowerCase().includes(q.trim().toLowerCase())) ?? []
  const open = tab === 'leads' ? !!current : !!curU
  return (
    <div className="flex h-[calc(100dvh-64px)] min-h-0 gap-3 p-3 sm:p-4">
      <aside className={`w-full min-h-0 flex-col rounded-xl border border-[var(--border)] bg-[var(--surface)] md:flex md:w-80 ${open ? 'hidden' : 'flex'}`}>
        <div className="p-2.5 border-b border-[var(--border)] space-y-2">
          {unlinked !== null && (
            <div role="tablist" className="flex gap-1 text-xs">
              {([['leads', 'Ліди', total], ['unlinked', 'Без ліда', unlinked.length]] as const).map(([k, l, n]) => (
                <button key={k} role="tab" aria-selected={tab === k} type="button" onClick={() => setTab(k)}
                  className={`flex-1 rounded-lg px-2 py-1 cursor-pointer transition-colors ${tab === k ? 'bg-[var(--accent-subtle)] text-[var(--text)]' : 'text-[var(--text-muted)] hover:bg-white/[0.04]'}`}>{l} <span className="opacity-60">{n}</span></button>
              ))}
            </div>
          )}
          <label className="flex items-center gap-2 rounded-lg border border-white/[0.1] bg-white/[0.03] px-2.5 py-1.5">
            <Search size={14} className="text-[var(--text-muted)]" />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Пошук" className="w-full bg-transparent text-sm text-[var(--text)] outline-none" />
          </label>
        </div>
        <div className="flex-1 overflow-y-auto">
          {tab === 'unlinked' && <UnlinkedList threads={shownU} current={curU ? unlinkedKey(curU) : null} onPick={setCurU} />}
          {tab === 'leads' && shown?.map(t => (
            <button key={t.key} type="button" onClick={() => setCurrent(t)} className={`flex w-full gap-2.5 px-3 py-2 text-left transition-colors cursor-pointer ${current?.key === t.key ? 'bg-[var(--accent-subtle)]' : 'hover:bg-white/[0.04]'}`}>
              <TgAvatar name={t.client} channel={t.channel} src={`/api/chat/deal/${t.dealId}/avatar`} className="w-9 h-9 text-xs" />
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline gap-2"><span className="truncate text-sm text-[var(--text)]">{t.client}</span><span className="ml-auto shrink-0 text-[10px] text-[var(--text-muted)]">{when(t.lastAt)}</span></span>
                <span className="block truncate text-xs text-[var(--text-muted)]">{t.lastOut && 'Ви: '}{t.lastText}</span>
              </span>
              {t.unread > 0 && <span className="h-5 min-w-5 self-center rounded-full bg-[var(--accent)] px-1.5 text-center text-xs font-semibold text-black">{t.unread}</span>}
            </button>
          ))}
          {tab === 'leads' && threads && total > threads.length && (
            <button type="button" onClick={() => setLimit(l => l + 50)} className="mx-auto my-2 block rounded-full border border-white/[0.08] px-3 py-1 text-xs text-[var(--text-muted)] hover:text-[var(--text)] hover:border-[var(--accent)] transition-colors duration-150 cursor-pointer">
              Показати ще ({total - threads.length})
            </button>
          )}
          {tab === 'leads' && (error || shown?.length === 0) && <p className="p-6 text-center text-sm text-[var(--text-muted)]">{error || 'Розмов немає. Тут з’являться переписки з лідами з підключених Telegram і WhatsApp.'}</p>}
          {tab === 'leads' && !threads && !error && <p className="p-6 text-center text-sm text-[var(--text-muted)]">Завантажую…</p>}
        </div>
      </aside>
      <main className={`min-w-0 min-h-0 flex-1 flex-col md:flex ${open ? 'flex' : 'hidden'}`}>
        {tab === 'unlinked' && (curU
          ? <UnlinkedPane key={unlinkedKey(curU)} t={curU} onBack={() => setCurU(null)} onDone={(leadId, whole) => {
              setUnlinked(u => u?.filter(x => !(x.accountId === curU.accountId && x.peer === curU.peer && (whole || unlinkedKey(x) === unlinkedKey(curU)))) ?? u); setCurU(null)
              router.push(`/leads?open=${leadId}`)
            }} />
          : <p className="m-auto text-sm text-[var(--text-muted)]">Оберіть розмову</p>)}
        {tab === 'leads' && current && (
          <div className="flex items-center gap-3 pb-2 text-sm">
            <button type="button" onClick={() => setCurrent(null)} className="flex items-center gap-1 text-[var(--text-muted)] hover:text-[var(--text)] md:hidden cursor-pointer"><ChevronLeft size={14} /> До списку</button>
            <Link href={`/leads?open=${current.dealId}`} className="ml-auto flex items-center gap-1 text-xs text-[var(--text-muted)] hover:text-[var(--text)]">Картка ліда <ExternalLink size={12} /></Link>
          </div>
        )}
        {tab === 'leads' && (current ? <div className="min-h-0 flex-1"><ChatPanel key={current.dealId} dealId={current.dealId} title={current.client} /></div> : <p className="m-auto text-sm text-[var(--text-muted)]">Оберіть розмову</p>)}
      </main>
    </div>
  )
}
