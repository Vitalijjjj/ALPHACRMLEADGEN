import { db as prisma } from '@/lib/db'
import { normPhone, normTelegram } from './contacts'
import { fillTemplate } from '@/lib/contactLinks'

// Постановка повідомлення ліду в чергу від імені CRM (автоматика). Саму відправку робить сервіс месенджерів.
// Масових розсилок немає: функція ставить ОДНЕ повідомлення одному ліду; нові розмови — у межах денного ліміту акаунта.

/** Скільки нових розмов (першим пишемо ми, адресат ще «pending:») можна почати з одного акаунта за добу */
export const NEW_CHATS_PER_DAY = 20

export async function newChatsToday(accountId: string) {
  return prisma.chatMessage.count({ where: { accountId, direction: 'out', peer: { startsWith: 'pending:' }, createdAt: { gt: new Date(Date.now() - 86400_000) } } })
}

export function leadTarget(channel: string, lead: { phone: string | null; telegram: string | null }) {
  const tg = normTelegram(lead.telegram); const phone = normPhone(lead.phone)
  return channel === 'telegram' ? (tg ? { username: tg, phone: phone || null } : phone ? { username: null, phone } : null)
    : channel === 'whatsapp' ? (phone ? { username: null, phone } : null) : null
}

export async function queueDealMessage(dealId: string, accountId: string, rawText: string, opts: { delayMin?: number; authorId?: string | null } = {}): Promise<{ ok: true; id: string } | { ok: false; reason: string }> {
  const [lead, account] = await Promise.all([
    prisma.lead.findUnique({ where: { id: dealId }, select: { id: true, name: true, phone: true, telegram: true } }),
    prisma.chatAccount.findUnique({ where: { id: accountId } }),
  ])
  if (!lead) return { ok: false, reason: 'ліда не знайдено' }
  if (!account || account.status !== 'ready') return { ok: false, reason: 'акаунт месенджера не підключено' }
  const last = await prisma.chatMessage.findFirst({ where: { accountId, dealId }, orderBy: { createdAt: 'desc' } })
  const t = leadTarget(account.channel, lead)
  if (!last && !t) return { ok: false, reason: 'у ліда немає контакту для цього месенджера' }
  const text = fillTemplate(rawText, { name: lead.name }).trim().slice(0, 4000)
  if (!text) return { ok: false, reason: 'порожній текст' }
  const prev = last && (!last.peer.startsWith('pending:') || !t) ? last : null
  if (!prev && (await newChatsToday(accountId)) >= NEW_CHATS_PER_DAY) return { ok: false, reason: `ліміт нових розмов на добу (${NEW_CHATS_PER_DAY})` }
  const delay = Math.max(0, Math.min(Number(opts.delayMin) || 0, 60 * 24 * 30))
  const msg = await prisma.chatMessage.create({
    data: {
      sendAt: delay >= 1 ? new Date(Date.now() + delay * 60_000) : null, status: delay >= 1 ? 'scheduled' : 'queued',
      accountId, channel: account.channel, direction: 'out', text,
      peer: prev?.peer ?? `pending:${t!.username ?? t!.phone}`, peerUsername: prev ? prev.peerUsername : t?.username ?? null, peerPhone: prev ? prev.peerPhone : t?.phone ?? null,
      peerName: last?.peerName ?? lead.name, dealId, contactId: null, authorId: opts.authorId ?? null, readAt: new Date(),
    },
  })
  return { ok: true, id: msg.id }
}
