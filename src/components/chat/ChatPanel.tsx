'use client'

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { CHAT_UNREAD_KEY } from '@/components/chat/useChatUnread'
import { AlertTriangle, AlarmClock, Check, CheckCheck, Clock, CornerUpLeft, History, Paperclip, Pencil, SendHorizontal, Smile, SmilePlus, Trash2, X } from 'lucide-react'
import { SMALL_FILE_BYTES, sizeLabel } from '@/lib/messenger/limits'
import { TemplatePicker, type TemplateVars } from './TemplatePicker'
import { usePopFit } from './usePopFit'
import { useChatUser } from './useChatUser'
import { CHANNEL as CH, TgAvatar } from './tg'

// Переписка з клієнтом у картці ліда (вкладка «Чат») і на сторінці «Повідомлення».
// Дані — /api/chat/deal/<id>, оновлення кожні 4 с (у фоні рідше, у прихованій вкладці — ні).
// Сама CRM нікуди не пише: повідомлення стає в чергу (queued), сервіс месенджерів забирає його (sending) і підтверджує (sent / failed).

interface Msg {
  id: string; accountId: string; channel: string; direction: 'in' | 'out'; text: string; status: string; error: string | null; createdAt: string
  author: string | null; peerName: string | null; group?: boolean
  canCancel: boolean; canEdit: boolean; canDelete: boolean; canReply: boolean; canReact: boolean
  edited: boolean; editPending: string | null; deleted: boolean; deletePending: boolean
  reaction: string | null; reactPending: boolean; reactError: string | null; reactSeen: boolean
  replyTo: { id: string | null; text: string; who: string | null } | null
  media: { kind: string; state: 'ask' | 'loading' | 'error' | 'gone'; error: string | null; name: string | null; size: number | null } | null
  file: { id: string; name: string; mime: string; size: number; link: string | null } | null
}
interface Account { id: string; channel: string; title: string; phone: string | null }
interface Data {
  workerOnline: boolean; hasMore?: boolean; recommended: string | null; accounts: Account[]; messages: Msg[]; vars: TemplateVars
  targets: Record<string, string | null>
  people: { id: string; name: string; sub: string; primary: boolean; waiting: boolean }[]; person: string
}

const EMOJI = '👍 🙏 🔥 ✅ 🤝 😊 😉 🙂 😁 😂 👌 💪 🚀 ❤️ 👋 🙌 👏 💯 ⏳ 📞 😍 😎 🤔 🥳 ❗ ❓ 💡 📌 📎 📈 💰 📅 📝 🎯 ⭐ 🎁'.split(' ')
const REACTIONS = ['👍', '❤️', '🙏', '🤝', '👌', '🔥']
const STATUS_TITLE: Record<string, string> = { queued: 'У черзі', sending: 'Надсилається', scheduled: 'Заплановано', sent: 'Надіслано', delivered: 'Доставлено', read: 'Прочитано', failed: 'Не надіслано' }
const MEDIA: Record<string, string> = { photo: 'фото', video: 'відео', voice: 'голосове', audio: 'аудіо', sticker: 'стікер', file: 'файл' }

const dayKey = (iso: string) => new Date(iso).toDateString()
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' })
const dayLabel = (iso: string) => new Date(iso).toLocaleDateString('uk-UA', { day: 'numeric', month: 'long' })
const stamp = (iso: string) => new Date(iso).toLocaleString('uk-UA', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
/** Посилання в тексті клікабельні — лише http(s) */
const linked = (text: string): ReactNode[] => text.split(/(https?:\/\/[^\s<>"]+)/g).map((p, i) => i % 2 ? <a key={i} href={p} target="_blank" rel="noopener noreferrer nofollow" className="text-sky-300 underline break-all">{p}</a> : p)
const json = (method: string, body: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const failText = async (res: Response | null, fallback: string) => (await res?.json().catch(() => null))?.error ?? fallback

const iconBtn = 'h-9 w-9 shrink-0 flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-white/[0.06] transition-colors cursor-pointer disabled:opacity-40'
const input = 'rounded-lg border border-white/[0.1] bg-white/[0.03] px-2.5 py-1.5 text-sm text-[var(--text)] outline-none focus:border-[var(--accent)]'

function StatusIcon({ s }: { s: string }) {
  if (s === 'queued' || s === 'sending') return <Clock size={12} />
  if (s === 'scheduled') return <AlarmClock size={12} />
  if (s === 'sent') return <Check size={12} />
  if (s === 'delivered') return <CheckCheck size={12} />
  if (s === 'read') return <CheckCheck size={12} className="text-sky-300" />
  if (s === 'failed') return <AlertTriangle size={12} />
  return null
}

function EmojiPicker({ onPick }: { onPick: (e: string) => void }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const pop = usePopFit<HTMLDivElement>(open)
  useEffect(() => {
    if (!open) return
    const h = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', h); return () => document.removeEventListener('mousedown', h)
  }, [open])
  return (
    <div ref={box} className="relative shrink-0">
      <button type="button" onClick={() => setOpen(o => !o)} aria-label="Емодзі" title="Емодзі" className={iconBtn}><Smile size={16} /></button>
      {open && (
        <div ref={pop} className="absolute bottom-full left-0 z-30 mb-2 grid w-[264px] grid-cols-8 rounded-xl border border-white/[0.1] bg-[var(--surface)] p-2 shadow-2xl">
          {EMOJI.map(e => <button key={e} type="button" onClick={() => onPick(e)} className="h-8 w-8 rounded text-lg hover:bg-white/[0.06] cursor-pointer">{e}</button>)}
        </div>
      )}
    </div>
  )
}

export function ChatPanel({ dealId, title }: { dealId: string; title?: string }) {
  const { me } = useChatUser()
  const draftKey = `chat-draft:${dealId}`
  const [data, setData] = useState<Data | null>(null)
  // старші сторінки переписки («Показати попередні»): опитування кожні 4 с бере лише свіжі 50
  const [olderRaw, setOlder] = useState<{ key: string; messages: Msg[]; hasMore: boolean; loading: boolean }>({ key: '', messages: [], hasMore: true, loading: false })
  const [person, setPerson] = useState('')
  const [picked, setAccountId] = useState('')
  const [allAcc, setAllAcc] = useState(false)
  // Чернетка переживає закриття картки
  const [text, setText] = useState(() => { try { return typeof window === 'undefined' ? '' : sessionStorage.getItem(draftKey) ?? '' } catch { return '' } })
  const [file, setFile] = useState<File | null>(null)
  const [sendAt, setSendAt] = useState<string | null>(null)
  const [replyTo, setReplyTo] = useState<Msg | null>(null)
  const [editing, setEditing] = useState<{ id: string; planned: boolean } | null>(null)
  const [reactFor, setReactFor] = useState<string | null>(null)
  const [active, setActive] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const listRef = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const lastId = useRef('')
  const seq = useRef(0)

  const qc = useQueryClient()
  const url = `/api/chat/deal/${dealId}`
  const load = useCallback(async () => {
    const n = ++seq.current
    const res = await fetch(`${url}?contact=${encodeURIComponent(person)}`).catch(() => null)
    if (n !== seq.current) return
    if (!res?.ok) { if (res) setError(await failText(res, 'Переписку не завантажено')); return }
    setData(await res.json())
  }, [url, person])
  // інша угода / інша людина — старші сторінки попередньої розмови не показуємо
  const olderKey = `${url}|${person}`
  const older = olderRaw.key === olderKey ? olderRaw : { key: olderKey, messages: [] as Msg[], hasMore: true, loading: false }
  const msgs = useMemo(() => {
    if (!data) return [] as Msg[]
    if (!older.messages.length) return data.messages
    const fresh = new Set(data.messages.map(m => m.id))
    return [...older.messages.filter(m => !fresh.has(m.id)), ...data.messages]
  }, [data, older.messages])
  const moreAvailable = older.messages.length ? older.hasMore : !!data?.hasMore
  async function loadOlder() {
    const first = msgs[0]
    if (!first || older.loading) return
    setOlder({ ...older, loading: true })
    const box = listRef.current, h = box?.scrollHeight ?? 0
    const res = await fetch(`${url}?contact=${encodeURIComponent(person)}&before=${encodeURIComponent(first.createdAt)}&beforeId=${encodeURIComponent(first.id)}`).catch(() => null)
    if (!res?.ok) { setOlder({ ...older, loading: false }); setError(await failText(res, 'Попередні повідомлення не завантажено')); return }
    const page = await res.json() as Data
    setOlder({ key: olderKey, messages: [...page.messages, ...older.messages], hasMore: !!page.hasMore, loading: false })
    // лишаємось на тому ж повідомленні, а не стрибаємо вгору
    requestAnimationFrame(() => { if (box) box.scrollTop += box.scrollHeight - h })
  }

  useEffect(() => {
    const first = setTimeout(() => void load(), 0)
    let n = 0
    const t = setInterval(() => { if (document.hidden) return; n++; if (document.hasFocus() || n % 3 === 0) void load() }, 4000)
    const f = () => void load()
    window.addEventListener('focus', f)
    return () => { clearTimeout(first); clearInterval(t); window.removeEventListener('focus', f) }
  }, [load])

  useEffect(() => { if (!editing) try { if (text) sessionStorage.setItem(draftKey, text); else sessionStorage.removeItem(draftKey) } catch {} }, [text, editing, draftKey])
  useEffect(() => {
    const tail = data?.messages.at(-1)?.id ?? ''
    // нове повідомлення відкрилось у картці → воно прочитане: лічильники в меню й на картках оновлюються одразу
    if (tail !== lastId.current) { lastId.current = tail; listRef.current?.scrollTo({ top: listRef.current.scrollHeight }); void qc.invalidateQueries({ queryKey: CHAT_UNREAD_KEY }) }
  }, [data, qc])

  // Розмова порожня — один раз просимо сервіс пошукати стару переписку з клієнтом у Telegram (нічого не надсилається)
  const autoPulled = useRef(false)
  useEffect(() => {
    if (autoPulled.current || !data || data.messages.length || !data.targets.telegram || !data.workerOnline) return
    autoPulled.current = true
    fetch(`${url}/history`, json('POST', { auto: true })).catch(() => {})
  }, [data, url])

  // Акаунт за замовчуванням — той, з якого вже йде розмова (або перший, для якого в картці є контакт)
  const accountId = picked || data?.recommended || data?.accounts[0]?.id || ''

  async function call(path: string, init: RequestInit, fallback: string) {
    setError('')
    const res = await fetch(path, init).catch(() => null)
    if (!res?.ok) setError(await failText(res, fallback))
    void load()
    return !!res?.ok
  }
  const react = (m: Msg, emoji: string) => { setReactFor(null); return call(`/api/chat/message/${m.id}/reaction`, json('POST', { emoji }), 'Реакцію не збережено') }
  const askMedia = (ids: string[]) => call('/api/chat/media', json('POST', { ids }), 'Не вдалося поставити файл на завантаження')
  const remove = (m: Msg) => {
    const q = m.canCancel ? 'Скасувати заплановане повідомлення?' : m.status === 'failed' ? 'Прибрати невідправлене повідомлення?' : 'Видалити повідомлення і в CRM, і в месенджері клієнта?'
    if (confirm(q)) void call(`/api/chat/message/${m.id}`, { method: 'DELETE' }, 'Не вдалося видалити')
  }
  async function pullHistory() {
    if (await call(`${url}/history`, json('POST', { accountId }), 'Не вдалося підтягнути історію')) {
      setNote('Шукаю попередню переписку — вона з’явиться тут за хвилину'); setTimeout(() => setNote(''), 60_000)
    }
  }
  function startEdit(m: Msg) {
    setEditing({ id: m.id, planned: m.status === 'scheduled' }); setText(m.text); setReplyTo(null); setFile(null)
    setSendAt(m.status === 'scheduled' ? localInput(new Date(m.createdAt)) : null)
  }
  function reset() {
    setEditing(null); setText(''); setFile(null); setSendAt(null); setReplyTo(null)
    if (fileRef.current) fileRef.current.value = ''
  }
  function pickFile(f: File | null) {
    // Лише до 4 МБ: файли зберігаються в базі CRM, окремого сховища немає
    if (f && f.size > SMALL_FILE_BYTES) { setError(`Файл завеликий (${sizeLabel(f.size)}). Можна до 4 МБ — більший надішліть із телефона`); return }
    setFile(f); setError('')
  }

  async function send() {
    const body = text.trim()
    if ((!body && !file) || sending) return
    if (!editing && !accountId) return
    setSending(true); setError('')
    const at = sendAt ? new Date(sendAt).toISOString() : undefined
    let res: Response | null = null
    try {
      if (editing) {
        res = await fetch(`/api/chat/message/${editing.id}`, json('PATCH', { text: body, ...(editing.planned ? { sendAt: at } : {}) }))
      } else if (file) {
        const form = new FormData()
        form.set('accountId', accountId); form.set('contactId', person); form.set('text', body); form.set('file', file)
        if (at) form.set('sendAt', at)
        if (replyTo) form.set('replyTo', replyTo.id)
        res = await fetch(url, { method: 'POST', body: form })
      } else {
        res = await fetch(url, json('POST', { accountId, contactId: person, text: body, sendAt: at, replyTo: replyTo?.id }))
      }
    } catch { /* мережа — покажемо нижче */ }
    setSending(false)
    // Помилка: текст і файл лишаються в полі
    if (!res?.ok) { setError(await failText(res, 'Не вдалося надіслати — перевірте зв’язок і спробуйте ще раз')); return }
    const out = await res.json().catch(() => null) as { person?: string } | null
    reset()
    if (typeof out?.person === 'string' && out.person !== (data?.person ?? '')) setPerson(out.person); else void load()
  }

  if (!data) return <div className="flex h-full min-h-40 items-center justify-center rounded-xl border border-white/[0.06] text-sm text-[var(--text-muted)]">{error || 'Завантажую переписку…'}</div>

  const account = data.accounts.find(a => a.id === accountId)
  const target = account ? data.targets[account.channel] : null
  const hasThread = msgs.some(m => m.accountId === accountId)
  const several = new Set(msgs.map(m => m.accountId)).size > 1
  const shown = several && !allAcc && hasThread ? msgs.filter(m => m.accountId === accountId) : msgs
  const waiting = shown.filter(m => m.media && m.media.state !== 'loading')

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-xl border border-white/[0.06] bg-white/[0.015]">
      <div className="flex items-center gap-2.5 border-b border-white/[0.06] px-3 py-2">
        <TgAvatar name={title ?? data.vars.name} channel={account?.channel} src={`${url}/avatar`} className="w-9 h-9 text-xs" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-[var(--text)]">{title ?? data.vars.name}</p>
          <p className="truncate text-xs text-[var(--text-muted)]">{target ?? (account ? 'контакту для цього месенджера в картці немає' : 'акаунт не обрано')}</p>
        </div>
        {account?.channel === 'telegram' && <button type="button" onClick={pullHistory} title="Підтягнути стару переписку з Telegram" className="flex items-center gap-1 text-xs text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer"><History size={13} /> Історія</button>}
      </div>
      {!data.workerOnline && (
        <p role="status" className="flex items-center gap-2 bg-amber-500/10 px-3 py-2 text-xs text-amber-300"><AlertTriangle size={13} className="shrink-0" />Сервіс месенджерів не на зв&apos;язку: нові повідомлення не приходять, а надіслані чекатимуть у черзі (без відповіді сервісу за 2 хв — «Не надіслано»).</p>
      )}
      {note && <p className="px-3 py-1.5 text-xs text-[var(--accent)]">{note}</p>}
      {data.people.length > 1 && (
        <div className="flex items-center gap-1.5 overflow-x-auto border-b border-white/[0.06] px-3 py-1.5 text-[11px]">
          <span className="shrink-0 text-[var(--text-muted)]">З ким розмова:</span>
          {data.people.map(p => (
            <button key={p.id || 'main'} type="button" onClick={() => { setPerson(p.id); setAccountId('') }} title={p.sub}
              className={`shrink-0 rounded-full px-2.5 py-0.5 cursor-pointer ${data.person === p.id ? 'bg-[var(--accent)] text-black' : 'border border-white/[0.1] text-[var(--text-muted)]'}`}>{p.waiting && '● '}{p.name}</button>
          ))}
        </div>
      )}
      {several && <label className="flex items-center gap-1.5 border-b border-white/[0.06] px-3 py-1.5 text-xs text-[var(--text-muted)]"><input type="checkbox" checked={allAcc} onChange={e => setAllAcc(e.target.checked)} className="accent-[var(--accent)]" /> показати розмови з усіх акаунтів разом</label>}
      {waiting.length > 1 && <p className="border-b border-white/[0.06] px-3 py-1.5 text-xs text-[var(--text-muted)]">Незавантажених файлів: {waiting.length}. <button type="button" onClick={() => askMedia(waiting.slice(-40).map(m => m.id))} className="text-[var(--accent)] underline cursor-pointer">Завантажити</button></p>}

      <div ref={listRef} className="flex-1 overflow-y-auto px-3 pb-2 pt-1" onClick={() => { setActive(null); setReactFor(null) }}>
        {moreAvailable && shown.length > 0 && (
          <button type="button" onClick={e => { e.stopPropagation(); void loadOlder() }} disabled={older.loading}
            className="mx-auto my-2 block rounded-full border border-white/[0.08] px-3 py-1 text-xs text-[var(--text-muted)] hover:text-[var(--text)] hover:border-[var(--accent)] transition-colors duration-150 cursor-pointer disabled:opacity-50">
            {older.loading ? 'Завантажую…' : 'Показати попередні'}
          </button>
        )}
        {!shown.length && <p className="mx-auto mt-10 w-fit rounded-xl bg-white/[0.04] px-4 py-2 text-sm text-[var(--text-muted)]">Повідомлень ще немає. Напишіть перше.</p>}
        {shown.map((m, i) => {
          const out = m.direction === 'out', prev = shown[i - 1]
          const newDay = !prev || dayKey(prev.createdAt) !== dayKey(m.createdAt)
          const first = newDay || prev.direction !== m.direction || prev.accountId !== m.accountId || prev.author !== m.author || (!!m.group && prev.peerName !== m.peerName)
          return (
            <Fragment key={m.id}>
              {newDay && <div className="my-2 flex justify-center"><span className="rounded-full bg-white/[0.05] px-2.5 py-0.5 text-[11px] text-[var(--text-muted)]">{dayLabel(m.createdAt)}</span></div>}
              <div id={`m-${m.id}`} className={`group/msg flex ${out ? 'justify-end' : 'justify-start'} ${first ? 'mt-2' : 'mt-0.5'}`}>
                <div onClick={e => { e.stopPropagation(); setActive(a => a === m.id ? null : m.id) }}
                  className={`relative min-w-[92px] max-w-[78%] rounded-2xl px-2.5 pb-1 pt-1.5 ${m.status === 'scheduled' ? 'border border-dashed border-[var(--accent)]/60 bg-white/[0.03]' : out ? 'bg-[var(--accent)]/[0.14] border border-[var(--accent)]/20' : 'bg-white/[0.05] border border-white/[0.06]'}`}>
                  {first && (out || several || m.group) && <p className="mb-0.5 truncate text-xs font-medium" style={{ color: out ? 'var(--accent)' : CH[m.channel]?.color }}>{out ? m.author ?? 'з телефона' : m.peerName ?? 'клієнт'}{several && ` · ${CH[m.channel]?.label ?? m.channel}`}</p>}
                  {m.replyTo && (
                    <button type="button" onClick={() => m.replyTo?.id && document.getElementById(`m-${m.replyTo.id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })} className="mb-1 block w-full rounded-md border-l-2 border-sky-400 bg-sky-400/10 px-2 py-0.5 text-left text-xs cursor-pointer">
                      {m.replyTo.who && <span className="block truncate font-medium text-sky-300">{m.replyTo.who}</span>}<span className="block truncate text-[var(--text-muted)]">{m.replyTo.text}</span>
                    </button>
                  )}
                  {m.media && (
                    <button type="button" disabled={m.media.state === 'loading'} onClick={() => askMedia([m.id])} className="mb-1 flex items-center gap-1.5 rounded-lg border border-dashed border-white/[0.15] px-2.5 py-2 text-left text-sm text-[var(--accent)] disabled:opacity-70 cursor-pointer">
                      <Paperclip size={13} />{m.media.state === 'loading' ? 'Завантажую' : 'Показати'} {MEDIA[m.media.kind] ?? 'файл'}
                      {m.media.error && <span className="block text-[11px] text-red-300">{m.media.error}</span>}
                    </button>
                  )}
                  {m.file && <FileView f={m.file} />}
                  {(m.editPending ?? m.text) && <p className={`whitespace-pre-wrap break-words text-sm leading-[19px] text-[var(--text)] ${m.editPending || m.deletePending ? 'opacity-60' : ''} ${m.deleted ? 'line-through opacity-50' : ''}`}>{linked(m.editPending ?? m.text)}</p>}
                  <p className={`mt-0.5 flex flex-wrap items-center justify-end gap-x-1 text-[11px] ${m.status === 'failed' ? 'text-red-300' : 'text-[var(--text-muted)]'}`} title={STATUS_TITLE[m.status]}>
                    {m.deleted ? 'видалено' : m.deletePending ? 'видаляється…' : m.editPending ? 'змінюється…' : m.edited ? 'змінено' : ''}
                    <span>{m.status === 'scheduled' ? stamp(m.createdAt) : hhmm(m.createdAt)}</span>
                    {out && <span aria-label={STATUS_TITLE[m.status]}><StatusIcon s={m.status} /></span>}
                    {m.error && <span className="basis-full text-right text-red-300">{m.error}</span>}
                  </p>
                  {m.reaction && <p className="text-xs"><button type="button" disabled={!m.canReact} onClick={() => react(m, '')} title="Прибрати реакцію" className={`rounded-full bg-white/[0.08] px-1.5 text-sm cursor-pointer ${m.reactPending ? 'opacity-60' : ''}`}>{m.reaction}</button>{(m.reactError || !m.reactSeen) && <span className="ml-1 text-[10px] text-[var(--text-muted)]" title={m.reactError ?? ''}>лише в CRM</span>}</p>}
                  <div onClick={e => e.stopPropagation()} className={`absolute -top-3.5 z-10 gap-0.5 rounded-full border border-white/[0.1] bg-[#151515] p-0.5 shadow-lg empty:hidden ${out ? 'right-1' : 'left-1'} ${active === m.id || reactFor === m.id ? 'flex' : 'hidden group-hover/msg:flex'}`}>
                    {reactFor === m.id ? REACTIONS.map(e => <button key={e} type="button" onClick={() => react(m, m.reaction === e ? '' : e)} className="h-7 w-7 text-base cursor-pointer">{e}</button>) : <>
                      {m.canReply && <button type="button" onClick={() => { setReplyTo(m); setAccountId(m.accountId) }} title="Відповісти" aria-label="Відповісти" className="h-6 w-6 flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer"><CornerUpLeft size={13} /></button>}
                      {m.canReact && <button type="button" onClick={() => setReactFor(m.id)} title="Реакція" aria-label="Реакція" className="h-6 w-6 flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer"><SmilePlus size={13} /></button>}
                      {(m.canEdit || m.canCancel) && <button type="button" onClick={() => startEdit(m)} title="Змінити" aria-label="Змінити" className="h-6 w-6 flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer"><Pencil size={12} /></button>}
                      {(m.canDelete || m.canCancel) && <button type="button" onClick={() => remove(m)} title={m.canCancel ? 'Скасувати' : 'Видалити'} aria-label="Видалити" className="h-6 w-6 flex items-center justify-center text-[var(--text-muted)] hover:text-red-300 cursor-pointer"><Trash2 size={12} /></button>}
                    </>}
                  </div>
                </div>
              </div>
            </Fragment>
          )
        })}
      </div>

      {error && <p className="border-t border-white/[0.06] px-3 pt-2 text-sm text-red-300">{error}</p>}
      {!data.accounts.length ? (
        <p className="border-t border-white/[0.06] px-3 py-3 text-sm text-[var(--text-muted)]">Немає підключених акаунтів. {me.isAdmin ? <a href="/settings/messengers" className="text-[var(--accent)] underline">Підключити</a> : 'Доступ до акаунтів месенджерів дає власник.'}</p>
      ) : (
        <div className="space-y-2 border-t border-white/[0.06] p-2.5" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); if (!editing) pickFile(e.dataTransfer.files[0] ?? null) }}>
          <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
            Від кого:
            <select value={accountId} disabled={!!editing} onChange={e => { setAccountId(e.target.value); setReplyTo(null) }} className={`${input} !py-1 text-xs`}>
              {data.accounts.map(a => <option key={a.id} value={a.id}>{CH[a.channel]?.label ?? a.channel} · {a.title}</option>)}
            </select>
            {!target && !hasThread && <span className="text-amber-300">у картці немає контакту для цього месенджера</span>}
          </div>
          {(editing || replyTo) && <p className="flex items-center rounded-md border-l-2 border-sky-400 bg-sky-400/10 px-2 py-1 text-xs text-[var(--text)]"><span className="min-w-0 flex-1 truncate">{editing ? 'Редагування повідомлення' : `Відповідь: ${replyTo!.text || 'вкладення'}`}</span><button type="button" onClick={() => editing ? reset() : setReplyTo(null)} aria-label="Скасувати" className="cursor-pointer"><X size={13} /></button></p>}
          {file && <p className="flex items-center text-xs text-[var(--text)]"><Paperclip size={12} className="mr-1" /><span className="min-w-0 flex-1 truncate">{file.name} · {sizeLabel(file.size)}</span><button type="button" onClick={() => { setFile(null); if (fileRef.current) fileRef.current.value = '' }} aria-label="Прибрати файл" className="cursor-pointer"><X size={13} /></button></p>}
          {sendAt !== null && <p className="flex items-center gap-2 text-xs text-[var(--text-muted)]">Надіслати: <input type="datetime-local" value={sendAt} min={localInput(new Date())} onChange={e => setSendAt(e.target.value)} className={`${input} !py-1`} />{!editing && <button type="button" onClick={() => setSendAt(null)} aria-label="Не планувати" className="cursor-pointer"><X size={13} /></button>}</p>}
          <div className="flex flex-wrap items-end gap-1 sm:flex-nowrap">
            <input ref={fileRef} type="file" hidden onChange={e => pickFile(e.target.files?.[0] ?? null)} />
            {!editing && <button type="button" onClick={() => fileRef.current?.click()} aria-label="Прикріпити файл (до 4 МБ)" title="Прикріпити файл (до 4 МБ)" className={iconBtn}><Paperclip size={16} /></button>}
            {!editing && <TemplatePicker vars={data.vars} channel={account?.channel ?? null} onPick={t => setText(t)} leadId={dealId} />}
            <EmojiPicker onPick={e => setText(t => t + e)} />
            <textarea value={text} rows={Math.min(8, Math.max(1, text.split('\n').length))} maxLength={4000} placeholder="Повідомлення… (Enter — надіслати, Shift+Enter — новий рядок)" onChange={e => setText(e.target.value)}
              onPaste={e => { const f = e.clipboardData.files[0]; if (f && !editing) { e.preventDefault(); pickFile(f) } }}
              onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send() } }} className={`${input} order-first min-h-9 basis-full resize-none sm:order-none sm:basis-auto sm:flex-1`} />
            {!editing && sendAt === null && <button type="button" onClick={() => setSendAt(localInput(new Date(Date.now() + 3600_000)))} aria-label="Запланувати" title="Надіслати пізніше" className={iconBtn}><AlarmClock size={16} /></button>}
            <button type="button" onClick={() => void send()} disabled={sending || (!text.trim() && !file)}
              className="ml-auto h-9 shrink-0 flex items-center gap-1.5 rounded-lg bg-[var(--accent)] sm:ml-0 px-3 text-sm font-medium text-black hover:bg-[var(--accent-hover)] transition-colors cursor-pointer disabled:opacity-40">
              <SendHorizontal size={14} />{sending ? '…' : editing ? 'Зберегти' : sendAt ? 'Запланувати' : 'Надіслати'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

function FileView({ f }: { f: NonNullable<Msg['file']> }) {
  const src = `/api/chat/file/${f.id}`
  if (f.mime.startsWith('audio/')) return <audio src={src} controls preload="none" className="mb-1 h-10 w-[260px] max-w-full" />
  if (f.mime.startsWith('video/')) return <video src={src} controls playsInline preload="metadata" className="mb-1 max-h-72 max-w-full rounded-lg bg-black" />
  return (
    <a href={src} target="_blank" rel="noopener noreferrer" className="mb-1 block">
      {/^image\/(png|jpeg|gif|webp)$/.test(f.mime)
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={src} alt={f.name} loading="lazy" className="max-h-64 max-w-full rounded-lg object-contain" />
        : <span className="flex items-center gap-1.5 truncate rounded-lg border border-white/[0.1] px-2.5 py-2 text-sm text-[var(--text)]"><Paperclip size={13} />{f.name} <span className="text-[11px] text-[var(--text-muted)]">{sizeLabel(f.size)}</span></span>}
    </a>
  )
}
