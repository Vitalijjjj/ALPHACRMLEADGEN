'use client'

import { useEffect, useRef, useState } from 'react'
import { FileText } from 'lucide-react'
import { useContactTemplates } from '@/components/leads/ContactButtons'
import { fillTemplate, hasKpLink, templatesFor } from '@/lib/contactLinks'
import { useKpLink } from '@/components/leads/useKpLink'
import { usePopFit } from './usePopFit'

export type TemplateVars = { name: string; manager: string; service: string }

// Кнопка «Шаблони» в чаті. Джерело шаблонів — ті самі «Шаблони першого повідомлення» (Налаштування → Зв'язок і КП,
// Setting contactTemplates), що й у кнопках Telegram / WhatsApp картки ліда. {ім'я} підставляє fillTemplate.
export function TemplatePicker({ vars, channel, onPick, leadId }: { vars: TemplateVars; channel: string | null; onPick: (text: string) => void; leadId?: string }) {
  const tpl = useContactTemplates()
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const pop = usePopFit<HTMLDivElement>(open)
  const kp = useKpLink(leadId, open)
  useEffect(() => {
    if (!open) return
    const h = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', h); document.addEventListener('keydown', k)
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k) }
  }, [open])

  const all = tpl.data ? (channel === 'telegram' || channel === 'whatsapp' ? templatesFor(tpl.data, channel, kp.lang) : tpl.data.items) : []
  const shown = all.filter(t => !q.trim() || `${t.name} ${t.text}`.toLowerCase().includes(q.trim().toLowerCase()))

  return (
    <div ref={box} className="relative shrink-0">
      <button type="button" onClick={() => setOpen(o => !o)} title="Шаблони повідомлень" aria-label="Шаблони"
        className="h-9 w-9 flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-white/[0.06] transition-colors cursor-pointer"><FileText size={16} /></button>
      {open && (
        <div ref={pop} className="absolute bottom-full mb-2 left-0 w-[min(380px,calc(100vw-32px))] rounded-xl border border-white/[0.1] bg-[var(--surface)] shadow-2xl z-30 overflow-hidden">
          <div className="p-2 border-b border-white/[0.06]">
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Пошук шаблону…" autoFocus
              className="w-full rounded-lg border border-white/[0.1] bg-white/[0.03] px-2.5 py-1.5 text-sm text-[var(--text)] outline-none focus:border-[var(--accent)]" />
          </div>
          <div className="max-h-[46vh] overflow-y-auto p-1">
            {shown.map(t => {
              const text = fillTemplate(t.text, { name: vars.name, kpUrl: kp.url })
              return (
                <button key={t.id} type="button" onClick={() => { onPick(text); setOpen(false) }}
                  className="w-full text-left rounded-lg px-2.5 py-2 hover:bg-white/[0.06] cursor-pointer transition-colors">
                  <span className="flex items-center gap-1.5 text-[13px] text-[var(--text)] truncate"><span className="text-[10px] font-semibold uppercase text-[var(--text-dim)]">{t.lang ?? 'uk'}</span>{t.name}</span>
                  <span className="block text-xs text-[var(--text-muted)] line-clamp-2 whitespace-pre-wrap">{text}</span>
                  {!kp.url && hasKpLink(t.text) && <span className="block text-[11px] text-amber-300/90 mt-0.5">КП ще не опубліковано — посилання не підставиться</span>}
                </button>
              )
            })}
            {!shown.length && <p className="px-3 py-5 text-center text-xs text-[var(--text-muted)]">{all.length ? 'Нічого не знайдено' : 'Шаблонів немає. Додайте їх у Налаштування → «Зв\'язок і КП».'}</p>}
          </div>
        </div>
      )}
    </div>
  )
}
