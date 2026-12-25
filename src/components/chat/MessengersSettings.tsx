'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { AlertTriangle, ChevronLeft, CircleCheck, KeyRound, Pencil, Plus, X } from 'lucide-react'
import { useChatUser } from './useChatUser'
import { CHANNEL as CH } from './tg'

interface Account {
  id: string; channel: 'telegram' | 'whatsapp' | 'instagram'; title: string; phone: string | null; status: string
  pairingData: string | null; error: string | null; userIds: string; lastSeenAt: string | null; inputPending: boolean
  saveAll?: boolean; saveGroups?: boolean; unlinked?: number
  import?: { state: 'running' | 'flood' | 'paused' | 'done' | 'error'; chats: number; total: number; messages: number; waitUntil?: string } | null
}
interface Data { workerOnline: boolean; secretSet: boolean; accounts: Account[] }

const card = 'rounded-xl border border-[var(--border)] bg-[var(--surface)]'
const input = 'rounded-lg border border-white/[0.1] bg-white/[0.03] px-2.5 py-1.5 text-sm text-[var(--text)] outline-none focus:border-[var(--accent)]'
const primary = 'inline-flex items-center justify-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-sm font-medium text-black hover:bg-[var(--accent-hover)] transition-colors cursor-pointer disabled:opacity-40'
const ghost = 'inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/[0.1] px-3 py-1.5 text-sm text-[var(--text)] hover:bg-white/[0.06] transition-colors cursor-pointer'
const label = 'block text-[11px] text-[var(--text-muted)]'

const STATUS: Record<string, { label: string; cls: string }> = {
  new: { label: 'очікує сервіс', cls: 'bg-white/[0.05] text-[var(--text-muted)]' },
  pairing: { label: 'підключається…', cls: 'bg-white/[0.05] text-[var(--text-muted)]' },
  code: { label: 'потрібен код', cls: 'bg-amber-500/15 text-amber-300' },
  password: { label: 'потрібен пароль', cls: 'bg-amber-500/15 text-amber-300' },
  qr: { label: 'скануйте QR', cls: 'bg-amber-500/15 text-amber-300' },
  ready: { label: 'підключено', cls: 'bg-green-500/15 text-green-300' },
  error: { label: 'помилка', cls: 'bg-red-500/15 text-red-300' },
  disabled: { label: 'вимкнено', cls: 'bg-white/[0.05] text-[var(--text-muted)]' },
}
const parse = (raw: string): string[] => { try { const v = JSON.parse(raw); return Array.isArray(v) ? v : [] } catch { return [] } }

// «Налаштування → Месенджери». Лише власник: акаунти Telegram / WhatsApp, ключі Telegram, хто бачить переписку.
export default function MessengersSettings() {
  const { me, users } = useChatUser()
  const [data, setData] = useState<Data | null>(null)
  const [denied, setDenied] = useState(false)
  const [adding, setAdding] = useState(false)
  const load = useCallback(() => {
    fetch('/api/chat/accounts').then(async r => { if (r.ok) setData(await r.json()); else if (r.status === 403 || r.status === 401) setDenied(true) }).catch(() => {})
  }, [])
  useEffect(() => { load(); const t = setInterval(() => { if (!document.hidden) load() }, 3000); return () => clearInterval(t) }, [load])

  async function patch(id: string, body: Record<string, unknown>) {
    const res = await fetch(`/api/chat/accounts/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null)
    if (res && !res.ok) alert((await res.json().catch(() => null))?.error ?? 'Не вдалося зберегти')
    load()
  }
  async function remove(a: Account) {
    if (!confirm(`Відключити «${a.title}»? Якщо акаунт підключено, сервіс спершу вийде з нього. Переписка з лідами в картках лишиться.`)) return
    await fetch(`/api/chat/accounts/${a.id}`, { method: 'DELETE' }); load()
  }

  if (denied) return <div className="p-6 text-sm text-[var(--text-muted)]">Месенджерами керує лише власник CRM.</div>

  return (
    <div className="mx-auto max-w-4xl space-y-4 p-4 sm:p-6">
      <div className="flex items-center gap-3">
        <Link href="/settings" className="flex items-center gap-1 text-xs text-[var(--text-muted)] hover:text-[var(--text)]"><ChevronLeft size={14} /> Налаштування</Link>
        <h1 className="text-lg font-semibold text-[var(--text)]">Месенджери</h1>
        <button type="button" onClick={() => setAdding(true)} className={`${primary} ml-auto`}><Plus size={14} /> Акаунт</button>
      </div>

      {data && (
        <div role="status" className={`flex items-center gap-2 rounded-xl px-4 py-3 text-sm ${data.workerOnline ? 'bg-green-500/10 text-green-300' : 'bg-amber-500/10 text-amber-300'}`}>
          {data.workerOnline ? <CircleCheck size={15} /> : <AlertTriangle size={15} />}
          {data.workerOnline
            ? 'Сервіс месенджерів на зв\'язку.'
            : !data.secretSet
              ? 'Сервіс месенджерів не налаштовано: на сервері CRM немає CHAT_WORKER_SECRET. Інструкція — messenger-kit/README.md.'
              : 'Сервіс месенджерів не на зв\'язку (понад хвилину без обміну). Перевірте, чи запущено worker на Mac (launchd) або на сервері.'}
        </div>
      )}

      <TelegramKeys onSaved={load} />

      {data?.accounts.map(a => {
        const st = STATUS[a.status] ?? STATUS.new
        const who = parse(a.userIds)
        return (
          <div key={a.id} className={`${card} p-4`}>
            <div className="flex flex-wrap items-center gap-3">
              <span className="rounded px-2 py-0.5 text-[11px] font-semibold text-white" style={{ backgroundColor: CH[a.channel]?.color ?? '#555' }}>{CH[a.channel]?.label ?? a.channel}</span>
              <AccountTitle title={a.title} onSave={title => patch(a.id, { title })} />
              {a.phone && <p className="text-sm text-[var(--text-muted)]">{a.phone}</p>}
              <span className={`rounded-full px-2 py-0.5 text-[11px] ${st.cls}`}>{st.label}</span>
              <div className="ml-auto flex gap-3 text-xs">
                {(a.status === 'error' || a.status === 'disabled') && <button type="button" onClick={() => patch(a.id, { action: 'reconnect' })} className="text-[var(--accent)] hover:underline cursor-pointer">Підключити знову</button>}
                <button type="button" onClick={() => remove(a)} className="text-[var(--text-muted)] hover:text-red-300 cursor-pointer">{a.status === 'ready' ? 'Відключити' : 'Видалити'}</button>
              </div>
            </div>
            {a.error && <p className="mt-2 text-sm text-red-300">{a.error}</p>}

            {a.status === 'qr' && a.pairingData && (
              <div className="mt-3 flex flex-wrap items-start gap-4">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={a.pairingData} alt="QR для підключення акаунта" className="h-56 w-56 rounded-lg bg-white p-2" />
                {a.channel === 'whatsapp' ? (
                  <ol className="list-decimal space-y-1 pl-5 text-sm text-[var(--text)]">
                    <li>Відкрийте WhatsApp на телефоні цього номера (краще окремий робочий номер)</li>
                    <li>Налаштування → «Пов&apos;язані пристрої» → «Прив&apos;язати пристрій»</li>
                    <li>Наведіть камеру на цей код (він оновлюється сам)</li>
                  </ol>
                ) : (
                  <div className="space-y-2">
                    <ol className="list-decimal space-y-1 pl-5 text-sm text-[var(--text)]">
                      <li>Відкрийте Telegram на телефоні, де вже виконано вхід у цей акаунт</li>
                      <li>Налаштування → «Пристрої» → «Підключити пристрій»</li>
                      <li>Наведіть камеру на цей код (він оновлюється кожні пів хвилини)</li>
                    </ol>
                    {a.inputPending
                      ? <p className="text-xs text-[var(--text-muted)]">Перемикаю на вхід кодом…</p>
                      : <button type="button" onClick={() => patch(a.id, { action: 'usecode' })} className="text-xs text-[var(--text-muted)] underline hover:text-[var(--text)] cursor-pointer">Не можу сканувати — увійти кодом</button>}
                  </div>
                )}
              </div>
            )}
            {(a.status === 'code' || a.status === 'password') && (
              <CodeForm kind={a.status} hint={a.pairingData} pending={a.inputPending} onSubmit={v => patch(a.id, { input: v })}
                onResend={a.status === 'code' && a.channel === 'telegram' ? () => patch(a.id, { action: 'resend' }) : undefined} />
            )}

            {a.channel === 'telegram' && a.status !== 'removed' && (
              <SaveAllBlock a={a} onToggle={v => {
                if (v && !confirm(`Зберігати ВСІ особисті чати «${a.title}» з усією історією?\n\nЛіди не створюються: такі розмови будуть у «Повідомлення» → «Без ліда», бачите лише ви. Групи, канали, боти й «Збережене» — ні. Імпорт іде повільно, порціями.`)) return
                void patch(a.id, { saveAll: v })
              }} onGroups={v => {
                if (v && !confirm(`Зберігати й групи акаунта «${a.title}» з історією?\n\nКожна тема супергрупи — окрема гілка в «Без ліда». Канали й боти — ні. Імпорт іде повільно, порціями.`)) return
                void patch(a.id, { saveGroups: v })
              }} onPurge={async () => {
                if (!confirm(`Видалити всі розмови «Без ліда» акаунта «${a.title}» (${a.unlinked} повідомлень)? Розмови з лідами лишаться.`)) return
                const r = await fetch('/api/chat/unlinked', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'purge', accountId: a.id }) })
                if (!r.ok) alert((await r.json().catch(() => null))?.error ?? 'Не вдалося видалити')
                load()
              }} />
            )}

            <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
              <span className="text-[var(--text-muted)]">Хто бачить акаунт і його переписку:</span>
              {users.map(u => (
                <label key={u.id} className="flex items-center gap-1.5 text-[var(--text)]">
                  <input type="checkbox" className="accent-[var(--accent)]" checked={u.id === me.id || who.includes(u.id)} disabled={u.id === me.id}
                    onChange={e => patch(a.id, { userIds: e.target.checked ? [...who, u.id] : who.filter(x => x !== u.id) })} /> {u.name}
                </label>
              ))}
            </div>
          </div>
        )
      })}
      {data && data.accounts.length === 0 && <div className={`${card} p-6 text-sm text-[var(--text-muted)]`}>Акаунтів ще немає. Додайте Telegram або WhatsApp («+ Акаунт»).</div>}

      <div className={`${card} space-y-1 p-4 text-xs text-[var(--text-muted)]`}>
        <p className="text-sm font-medium text-[var(--text)]">Як це працює</p>
        <p>У CRM потрапляє лише переписка з людьми, чий телефон або Telegram уже є в лідах, і розмови, початі з картки ліда. Незнайомі люди лідів не створюють, їхні чати не зберігаються — крім акаунта Telegram, де власник увімкнув «Зберігати всі особисті чати» (тоді вони в «Повідомлення» → «Без ліда»).</p>
        <p>Акаунт і всю його переписку бачать лише позначені люди (за замовчуванням — тільки власник).</p>
        <p>Файли — до 4 МБ. Писати першим можна лідам із картки: не більше 20 нових розмов на акаунт за добу, з паузою між відправками. Масових розсилок немає.</p>
        <p>Це підключення особистих акаунтів, а не офіційний бізнес-канал: Telegram і WhatsApp можуть обмежити акаунт за однакові повідомлення незнайомим людям. Для WhatsApp краще окремий номер.</p>
      </div>
      {adding && <AddModal onClose={() => setAdding(false)} onSaved={() => { setAdding(false); load() }} />}
    </div>
  )
}

function CodeForm({ kind, hint, pending, onSubmit, onResend }: { kind: string; hint: string | null; pending: boolean; onSubmit: (v: string) => void; onResend?: () => void }) {
  const [v, setV] = useState('')
  if (pending) return <p className="mt-3 text-sm text-[var(--text-muted)]">Передаю сервісу…</p>
  return (
    <div className="mt-3 space-y-2">
      {hint && <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-300">{hint}</p>}
      <form onSubmit={e => { e.preventDefault(); if (v.trim()) { onSubmit(v.trim()); setV('') } }} className="flex flex-wrap items-end gap-2">
        <div>
          <label className={label}>{kind === 'code' ? 'Код із Telegram' : 'Пароль двоетапної перевірки Telegram'}</label>
          <input value={v} onChange={e => setV(e.target.value)} type={kind === 'code' ? 'text' : 'password'} inputMode={kind === 'code' ? 'numeric' : undefined} autoComplete="off" className={`${input} mt-0.5 w-64`} />
        </div>
        <button className={primary}>Підтвердити</button>
        {onResend && <button type="button" onClick={onResend} className={ghost}>Надіслати код ще раз</button>}
      </form>
      {kind === 'password' && <p className="text-[11px] text-[var(--text-muted)]">Пароль іде лише сервісу месенджерів і стирається з бази одразу, щойно сервіс його забрав (або через 2 хвилини).</p>}
    </div>
  )
}

function AddModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ channel: 'telegram', title: '', phone: '' })
  const [error, setError] = useState('')
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }; document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k) }, [onClose])
  async function submit(e: React.FormEvent) {
    e.preventDefault()
    const res = await fetch('/api/chat/accounts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(f) })
    if (!res.ok) { setError((await res.json().catch(() => ({}))).error ?? 'Помилка'); return }
    onSaved()
  }
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <form onSubmit={submit} className={`${card} w-full max-w-md space-y-3 p-6 shadow-2xl`}>
        <div className="flex items-center"><h3 className="text-base font-semibold text-[var(--text)]">Новий акаунт месенджера</h3><button type="button" onClick={onClose} aria-label="Закрити" className="ml-auto text-[var(--text-muted)] cursor-pointer"><X size={16} /></button></div>
        <div className="grid grid-cols-2 gap-2">
          {(['telegram', 'whatsapp'] as const).map(c => (
            <button key={c} type="button" onClick={() => setF(x => ({ ...x, channel: c }))}
              className={`rounded-xl border px-2 py-2 text-[13px] cursor-pointer ${f.channel === c ? 'border-[var(--accent)] bg-[var(--accent-subtle)] text-[var(--text)]' : 'border-white/[0.1] text-[var(--text-muted)]'}`}>{CH[c].label}</button>
          ))}
        </div>
        <div><label className={label}>Назва *</label><input required value={f.title} onChange={e => setF(x => ({ ...x, title: e.target.value }))} placeholder="Напр.: Робочий Telegram" className={`${input} mt-0.5 w-full`} /></div>
        <div>
          <label className={label}>Номер телефону акаунта{f.channel === 'telegram' ? ' *' : ''}</label>
          <input value={f.phone} onChange={e => setF(x => ({ ...x, phone: e.target.value }))} placeholder="+380…" required={f.channel === 'telegram'} autoComplete="off" className={`${input} mt-0.5 w-full`} />
        </div>
        {error && <p className="text-sm text-red-300">{error}</p>}
        <div className="flex gap-2">
          <button type="button" onClick={onClose} className={`${ghost} flex-1`}>Скасувати</button>
          <button className={`${primary} flex-1`}>Додати</button>
        </div>
      </form>
    </div>
  )
}

// Ключі застосунку Telegram (my.telegram.org): потрібні один раз для всіх акаунтів Telegram. api_hash назад не показується.
function TelegramKeys({ onSaved }: { onSaved: () => void }) {
  const [state, setState] = useState<{ set: boolean; apiId: string | null } | null>(null)
  const [open, setOpen] = useState(false)
  const [f, setF] = useState({ apiId: '', apiHash: '' })
  const [error, setError] = useState('')
  const load = useCallback(() => { fetch('/api/chat/telegram-app').then(r => r.ok ? r.json() : null).then(d => { if (d) setState(d) }).catch(() => {}) }, [])
  useEffect(load, [load])
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setError('')
    const res = await fetch('/api/chat/telegram-app', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(f) })
    if (!res.ok) { setError((await res.json().catch(() => ({}))).error ?? 'Помилка'); return }
    setF({ apiId: '', apiHash: '' }); setOpen(false); load(); onSaved()
  }
  if (!state) return null
  if (state.set && !open) {
    return (
      <div className={`${card} flex items-center gap-2 px-4 py-3 text-sm`}>
        <KeyRound size={14} className="text-[var(--accent)]" />
        <span className="text-[var(--text)]">Ключі Telegram введено</span>
        <span className="text-[var(--text-muted)]">api_id {state.apiId}</span>
        <button type="button" onClick={() => setOpen(true)} className="ml-auto flex items-center gap-1 text-xs text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer"><Pencil size={12} /> змінити</button>
      </div>
    )
  }
  return (
    <form onSubmit={submit} className={`${card} space-y-3 border-amber-500/30 p-4`}>
      <p className="text-sm font-medium text-[var(--text)]">Ключі Telegram (потрібні один раз)</p>
      <ol className="list-decimal space-y-1 pl-5 text-sm text-[var(--text-muted)]">
        <li>Відкрийте <a href="https://my.telegram.org" target="_blank" rel="noopener noreferrer" className="text-[var(--accent)] underline">my.telegram.org</a> і увійдіть за номером свого акаунта Telegram (код прийде в застосунок Telegram).</li>
        <li>«API development tools»: будь-яка назва (напр. AlphaDigital CRM), платформа «Desktop» — зберегти.</li>
        <li>Скопіюйте сюди «App api_id» та «App api_hash». Вони зберігаються зашифрованими (CHAT_SECRET_KEY).</li>
      </ol>
      <div className="flex flex-wrap items-end gap-2">
        <div><label className={label}>App api_id</label><input required value={f.apiId} onChange={e => setF(x => ({ ...x, apiId: e.target.value }))} inputMode="numeric" autoComplete="off" className={`${input} mt-0.5 w-40`} /></div>
        <div className="min-w-[260px] flex-1"><label className={label}>App api_hash</label><input required type="password" value={f.apiHash} onChange={e => setF(x => ({ ...x, apiHash: e.target.value }))} autoComplete="off" className={`${input} mt-0.5 w-full font-mono`} /></div>
        <button className={primary}>Зберегти</button>
        {state.set && <button type="button" onClick={() => setOpen(false)} className={ghost}>Скасувати</button>}
      </div>
      {error && <p className="text-sm text-red-300">{error}</p>}
    </form>
  )
}

function AccountTitle({ title, onSave }: { title: string; onSave: (title: string) => void }) {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(title)
  function save() {
    setEditing(false)
    const v = value.trim()
    if (v && v !== title) onSave(v); else setValue(title)
  }
  if (!editing) {
    return (
      <button type="button" onClick={() => { setValue(title); setEditing(true) }} title="Змінити назву" className="group flex items-center gap-1.5 text-left text-sm font-medium text-[var(--text)] cursor-pointer">
        {title}<Pencil size={11} className="text-[var(--text-muted)] opacity-60 group-hover:opacity-100" />
      </button>
    )
  }
  return (
    <input autoFocus value={value} maxLength={60} onChange={e => setValue(e.target.value)} onBlur={save}
      onKeyDown={e => { if (e.key === 'Enter') save(); if (e.key === 'Escape') { setValue(title); setEditing(false) } }}
      className={`${input} w-56 !py-1`} />
  )
}

const IMPORT_LABEL: Record<string, string> = { running: 'імпорт триває', flood: 'Telegram попросив паузу — продовжу сам', paused: 'імпорт на паузі', done: 'імпорт завершено', error: 'імпорт зупинився' }
const nf = (n: number) => n.toLocaleString('uk-UA')

// «Зберігати всі особисті чати»: перемикач акаунта (за замовчуванням вимкнено), прогрес імпорту, видалення «Без ліда»
function SaveAllBlock({ a, onToggle, onGroups, onPurge }: { a: Account; onToggle: (v: boolean) => void; onGroups: (v: boolean) => void; onPurge: () => void }) {
  const imp = a.import
  return (
    <div className="mt-3 space-y-1.5 rounded-lg border border-white/[0.08] bg-white/[0.02] p-3 text-sm">
      <label className="flex cursor-pointer items-center gap-2 text-[var(--text)]">
        <input type="checkbox" role="switch" aria-checked={!!a.saveAll} className="accent-[var(--accent)]" checked={!!a.saveAll} onChange={e => onToggle(e.target.checked)} />
        Зберігати всі особисті чати
      </label>
      <p className="text-[11px] text-[var(--text-muted)]">
        {a.saveAll
          ? 'Усі розмови 1:1 цього акаунта (з історією) зберігаються. Ліди не створюються — розмови в «Повідомлення» → «Без ліда», бачите лише ви. Групи, канали, боти, «Збережене» й видалені акаунти — ні.'
          : 'Вимкнено: зберігається лише переписка з лідами (як в інших акаунтах).'}
      </p>
      <label className={`flex items-center gap-2 pl-5 ${a.saveAll ? 'cursor-pointer text-[var(--text)]' : 'cursor-not-allowed text-[var(--text-muted)] opacity-60'}`}>
        <input type="checkbox" role="switch" aria-checked={!!a.saveGroups} className="accent-[var(--accent)]" checked={!!a.saveAll && !!a.saveGroups} disabled={!a.saveAll} onChange={e => onGroups(e.target.checked)} />
        Включно з групами і гілками
      </label>
      <p className="pl-5 text-[11px] text-[var(--text-muted)]">
        {!a.saveAll ? 'Доступно, коли ввімкнено «Зберігати всі особисті чати».'
          : a.saveGroups ? 'Групи й супергрупи (з історією) теж зберігаються; кожна тема — окрема гілка «Група · тема». Прив’язати можна всю групу або одну тему. Канали й боти — ні.'
          : 'Вимкнено: групи не зберігаються (крім уже прив’язаних до лідів).'}
      </p>
      {imp && (imp.total > 0 || imp.messages > 0) && (
        <p className="text-xs text-[var(--text)]" role="status">
          {IMPORT_LABEL[imp.state] ?? imp.state}: розмов {nf(imp.chats)} з {nf(imp.total)}, повідомлень {nf(imp.messages)}
          {imp.state === 'flood' && imp.waitUntil ? ` (до ${new Date(imp.waitUntil).toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' })})` : ''}
        </p>
      )}
      {!a.saveAll && (a.unlinked ?? 0) > 0 && (
        <button type="button" onClick={onPurge} className="text-xs text-red-300 underline hover:text-red-200 cursor-pointer">
          Видалити всі «Без ліда» цього акаунта ({nf(a.unlinked ?? 0)} повідомлень)
        </button>
      )}
    </div>
  )
}
