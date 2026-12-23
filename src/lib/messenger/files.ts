import { createHmac, timingSafeEqual } from 'crypto'
import { db as prisma } from '@/lib/db'

// Файли переписки лежать лише в базі (до 4 МБ). Vercel Blob не використовуємо.
export async function deleteChatFiles(ids: string[]) {
  if (!ids.length) return
  await prisma.chatFile.deleteMany({ where: { id: { in: ids } } })
}

// Посилання на файл для клієнта — туди, де месенджер не приймає сам файл. Відкривається без входу в CRM, але лише з підписом
// і лише 7 днів: термін дії (e, секунди Unix) входить у підпис, тож продовжити посилання, змінивши e, не можна.
export const SHARE_TTL_MS = 7 * 86400_000
const secret = () => process.env.CHAT_SECRET_KEY || ''

export function shareKey(id: string, exp: number) {
  return createHmac('sha256', secret()).update(`chat-file:${id}:${exp}`).digest('base64url').slice(0, 22)
}

/** 'ok' — можна віддати; 'expired' — підпис правильний, але 7 днів минуло (410); 'bad' — підпису немає / чужий (404) */
export function shareCheck(id: string, key: string | null, expRaw: string | null, now = Date.now()): 'ok' | 'expired' | 'bad' {
  if (!secret() || !key || !expRaw || !/^\d{9,11}$/.test(expRaw)) return 'bad'
  const exp = Number(expRaw)
  const a = Buffer.from(shareKey(id, exp)); const b = Buffer.from(key)
  if (a.length !== b.length || !timingSafeEqual(a, b)) return 'bad'
  return exp * 1000 < now ? 'expired' : 'ok'
}

export function shareUrl(id: string, origin: string, now = Date.now()) {
  // PUBLIC_FILES_URL — окремий домен для клієнтів, якщо не хочете показувати їм адресу CRM
  const base = (process.env.PUBLIC_FILES_URL || process.env.APP_URL || origin).replace(/\/$/, '')
  const exp = Math.floor((now + SHARE_TTL_MS) / 1000)
  return `${base}/api/chat/share/${id}?k=${shareKey(id, exp)}&e=${exp}`
}
