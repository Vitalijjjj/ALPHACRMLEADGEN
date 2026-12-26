'use client'

import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Users } from 'lucide-react'

// Аватарка співрозмовника: фото з месенджера або ініціали на градієнті; кольори каналів.
export const CHANNEL: Record<string, { label: string; color: string }> = {
  telegram: { label: 'Telegram', color: '#229ED9' },
  whatsapp: { label: 'WhatsApp', color: '#25A866' },
  instagram: { label: 'Instagram', color: '#D6249F' },
}
const GRADIENTS: [string, string][] = [['#FF885E', '#FF516A'], ['#FFCD6A', '#FFA85C'], ['#82B1FF', '#665FFF'], ['#A0DE7E', '#54CB68'], ['#53EDD6', '#28C9B7'], ['#72D5FD', '#2A9EF1'], ['#E0A2F3', '#D669ED']]
const hash = (s: string) => { let h = 0; for (const c of s) h = (h * 31 + c.codePointAt(0)!) >>> 0; return h }
export function initials(name: string) {
  const words = name.replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean)
  if (!words.length) return '?'
  return (words.length === 1 ? [...words[0]].slice(0, 1) : [[...words[0]][0], [...words[1]][0]]).join('').toUpperCase()
}

export function TgAvatar({ name, channel, group, src, className = 'w-10 h-10 text-sm' }: { name: string; channel?: string; group?: boolean; src?: string; className?: string }) {
  const [a, b] = GRADIENTS[hash(name) % GRADIENTS.length]
  // Фото ще немає в CRM: сервіс месенджерів дістає його за кілька секунд — пробуємо ще двічі
  const [tries, setTries] = useState(0)
  const [ok, setOk] = useState(false)
  const [open, setOpen] = useState(false)
  const url = src && tries < 3 ? `${src}${tries ? `?t=${tries}` : ''}` : null
  return (
    <span className={`relative inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white select-none ${className}`} style={{ background: `linear-gradient(180deg, ${a}, ${b})` }}>
      {group ? <Users size={16} /> : initials(name)}
      {url && (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={url} src={url} alt="" loading="lazy" draggable={false} onLoad={() => setOk(true)} onError={() => { setOk(false); setTimeout(() => setTries(t => t + 1), 9000) }}
          onClick={e => { e.stopPropagation(); e.preventDefault(); setOpen(true) }} title="Відкрити фото профілю"
          className={`absolute inset-0 h-full w-full rounded-full object-cover cursor-zoom-in ${ok ? '' : 'opacity-0 pointer-events-none'}`} />
      )}
      {open && url && createPortal(
        <div className="fixed inset-0 z-[100] flex flex-col items-center justify-center gap-3 bg-black/85 p-6 cursor-zoom-out" onClick={e => { e.stopPropagation(); setOpen(false) }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt={name} className="max-h-[80vh] max-w-[min(90vw,640px)] rounded-2xl object-contain shadow-2xl" />
          <p className="text-sm font-semibold text-white">{name}{channel && CHANNEL[channel] ? ` · ${CHANNEL[channel].label}` : ''}</p>
        </div>, document.body)}
      {channel && CHANNEL[channel] && <span className="absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 rounded-full border-2 border-[#101010]" style={{ backgroundColor: CHANNEL[channel].color }} title={CHANNEL[channel].label} />}
    </span>
  )
}
