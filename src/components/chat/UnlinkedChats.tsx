'use client'

import { useEffect, useState } from 'react'
import { ChevronLeft, Link2, Search, UserPlus } from 'lucide-react'
import { TgAvatar } from './tg'

// «Повідомлення» → «Без ліда» (лише власник): особисті розмови акаунта з «Зберігати всі особисті чати».
// Переписку тут лише читаємо; «Створити лід» / «Прив'язати до ліда» переносять усю розмову в картку.
export interface UnlinkedThread {
  accountId: string; account: string; channel: string; peer: string
  name: string | null; username: string | null; phone: string | null
  count: number; lastText: string; lastOut: boolean; lastAt: string
}
interface Msg { id: string; direction: string; text: string; fileName: string | null; createdAt: string }
interface LeadHit { id: string; number: number; name: string; projectName: string | null; phone: string | null; telegram: string | null }

const btn = 'inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] px-2.5 py-1.5 text-xs text-[var(--text)] hover:bg-white/[0.06] transition-colors cursor-pointer disabled:opacity-40'
const inp = 'w-full rounded-lg border border-white/[0.1] bg-white/[0.03] px-2.5 py-1.5 text-sm text-[var(--text)] outline-none focus:border-[var(--accent)]'
const when = (iso: string) => {
  const d = new Date(iso)
  return d.toDateString() === new Date().toDateString() ? d.toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString('uk-UA', { day: '2-digit', month: '2-digit', year: '2-digit' })
}
export const unlinkedTitle = (t: UnlinkedThread) => t.name || (t.username ? `@${t.username}` : t.phone ? `+${t.phone.replace(/^\+/, '')}` : 'Без імені')

export function UnlinkedList({ threads, current, onPick }: { threads: UnlinkedThread[]; current: string | null; onPick: (t: UnlinkedThread) => void }) {
  if (!threads.length) return <p className="p-6 text-center text-sm text-[var(--text-muted)]">Розмов «Без ліда» немає. Вони з’являються, коли в «Налаштування → Месенджери» для акаунта Telegram увімкнено «Зберігати всі особисті чати».</p>
  return <>{threads.map(t => {
    const key = `${t.accountId}:${t.peer}`
    return (
      <button key={key} type="button" onClick={() => onPick(t)} className={`flex w-full gap-2.5 px-3 py-2 text-left transition-colors cursor-pointer ${current === key ? 'bg-[var(--accent-subtle)]' : 'hover:bg-white/[0.04]'}`}>
        <TgAvatar name={unlinkedTitle(t)} channel={t.channel} className="w-9 h-9 text-xs" />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span className="truncate text-sm text-[var(--text)]">{unlinkedTitle(t)}</span>
            <span className="shrink-0 rounded bg-white/[0.06] px-1.5 py-px text-[10px] text-[var(--text-muted)]">Без ліда</span>
            <span className="ml-auto shrink-0 text-[10px] text-[var(--text-muted)]">{when(t.lastAt)}</span>
          </span>
          <span className="block truncate text-xs text-[var(--text-muted)]">{t.lastOut && 'Ви: '}{t.lastText}</span>
        </span>
      </button>
    )
  })}</>
}

export function UnlinkedPane({ t, onBack, onDone }: { t: UnlinkedThread; onBack: () => void; onDone: (leadId: string) => void }) {
  const [msgs, setMsgs] = useState<Msg[] | null>(null)
  const [mode, setMode] = useState<'create' | 'link' | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [name, setName] = useState(t.name ?? '')
  const [phone, setPhone] = useState(t.phone ? `+${t.phone.replace(/^\+/, '')}` : '')
  const [tg, setTg] = useState(t.username ?? '')
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<LeadHit[]>([])
  // Компонент має key розмови — нова розмова монтує його заново (msgs знову null)
  useEffect(() => {
    fetch(`/api/chat/unlinked?accountId=${encodeURIComponent(t.accountId)}&peer=${encodeURIComponent(t.peer)}`).then(r => r.json()).then(j => setMsgs(j.messages ?? [])).catch(() => setMsgs([]))
  }, [t.accountId, t.peer])
  useEffect(() => {
    if (mode !== 'link' || q.trim().length < 2) return
    const c = new AbortController()
    const h = setTimeout(() => {
      fetch(`/api/leads?q=${encodeURIComponent(q.trim())}`, { signal: c.signal }).then(r => r.json()).then((rows: LeadHit[]) => setHits(Array.isArray(rows) ? rows.slice(0, 8) : [])).catch(() => {})
    }, 250)
    return () => { clearTimeout(h); c.abort() }
  }, [q, mode])

  async function link(leadId: string, created = false) {
    const r = await fetch('/api/chat/unlinked', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'link', accountId: t.accountId, peer: t.peer, leadId, created }) })
    if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? 'Не вдалося прив’язати')
    onDone(leadId)
  }
  async function create() {
    setBusy(true); setErr('')
    try {
      const r = await fetch('/api/leads', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: name.trim(), phone: phone.trim() || undefined, telegram: tg.trim() || undefined }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || !j.id) throw new Error(j.error ?? 'Не вдалося створити лід')
      await link(j.id, true)
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  async function pick(id: string) {
    setBusy(true); setErr('')
    try { await link(id) } catch (e) { setErr(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }

  return (
    <div className="flex h-full min-h-0 flex-col rounded-xl border border-[var(--border)] bg-[var(--surface)]">
      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border)] p-3">
        <button type="button" onClick={onBack} className="flex items-center gap-1 text-xs text-[var(--text-muted)] hover:text-[var(--text)] md:hidden cursor-pointer"><ChevronLeft size={14} /> До списку</button>
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-[var(--text)]">{unlinkedTitle(t)} <span className="ml-1 rounded bg-white/[0.06] px-1.5 py-px text-[10px] font-normal text-[var(--text-muted)]">Без ліда</span></p>
          <p className="truncate text-[11px] text-[var(--text-muted)]">{[t.username && `@${t.username}`, t.phone && `+${t.phone.replace(/^\+/, '')}`, t.account, `${t.count} повідомлень`].filter(Boolean).join(' · ')}</p>
        </div>
        <div className="ml-auto flex gap-2">
          <button type="button" className={btn} onClick={() => setMode(mode === 'create' ? null : 'create')}><UserPlus size={13} /> Створити лід</button>
          <button type="button" className={btn} onClick={() => setMode(mode === 'link' ? null : 'link')}><Link2 size={13} /> Прив’язати до ліда</button>
        </div>
      </div>
      {mode === 'create' && (
        <div className="grid gap-2 border-b border-[var(--border)] p-3 sm:grid-cols-4">
          <input className={inp} value={name} onChange={e => setName(e.target.value)} placeholder="Ім’я" aria-label="Ім’я" />
          <input className={inp} value={phone} onChange={e => setPhone(e.target.value)} placeholder="+380…" aria-label="Телефон" inputMode="tel" />
          <input className={inp} value={tg} onChange={e => setTg(e.target.value.replace(/^@/, ''))} placeholder="Telegram username" aria-label="Telegram" />
          <button type="button" className={`${btn} justify-center bg-[var(--accent)] text-black hover:bg-[var(--accent-hover)]`} disabled={busy} onClick={create}>Створити й перенести переписку</button>
        </div>
      )}
      {mode === 'link' && (
        <div className="space-y-2 border-b border-[var(--border)] p-3">
          <label className="flex items-center gap-2 rounded-lg border border-white/[0.1] bg-white/[0.03] px-2.5 py-1.5">
            <Search size={14} className="text-[var(--text-muted)]" />
            <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Пошук ліда: ім’я, телефон, номер…" className="w-full bg-transparent text-sm text-[var(--text)] outline-none" />
          </label>
          {(q.trim().length >= 2 ? hits : []).map(h => (
            <button key={h.id} type="button" disabled={busy} onClick={() => pick(h.id)} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm text-[var(--text)] hover:bg-white/[0.05] cursor-pointer">
              <span className="text-[var(--text-muted)]">#{h.number}</span> {h.name || h.projectName || 'Без імені'}
              <span className="ml-auto text-xs text-[var(--text-muted)]">{[h.phone, h.telegram && `@${h.telegram}`].filter(Boolean).join(' · ')}</span>
            </button>
          ))}
        </div>
      )}
      {err && <p className="px-3 pt-2 text-xs text-red-300">{err}</p>}
      <div className="flex-1 space-y-1.5 overflow-y-auto p-3">
        {!msgs && <p className="text-sm text-[var(--text-muted)]">Завантажую…</p>}
        {msgs?.map(m => (
          <div key={m.id} className={`flex ${m.direction === 'out' ? 'justify-end' : 'justify-start'}`}>
            <div className={`max-w-[80%] whitespace-pre-wrap rounded-xl px-3 py-1.5 text-sm ${m.direction === 'out' ? 'bg-[var(--accent-subtle)] text-[var(--text)]' : 'bg-white/[0.05] text-[var(--text)]'}`}>
              {m.text || (m.fileName ? `📎 ${m.fileName}` : '')}
              <span className="ml-2 align-bottom text-[10px] text-[var(--text-muted)]">{when(m.createdAt)}</span>
            </div>
          </div>
        ))}
        {msgs && msgs.length >= 300 && <p className="text-center text-[11px] text-[var(--text-muted)]">Показано останні 300 повідомлень — уся історія буде в картці після прив’язки.</p>}
      </div>
    </div>
  )
}
