import { db as prisma } from '@/lib/db'
import { AQ_PREFIX } from './avatar'

// Короткі запити до сервісу месенджерів (фото профілю, історія чату) лежать у AppSetting під ключами chat.dq.*;
// сервіс забирає їх під час обміну один раз, після чого запис видаляється.
export const DEAL_HISTORY_PREFIX = 'chat.dq.d.'

export async function takeWorkerQueries(has: boolean) {
  const avatarQueries: { accountId: string; peer: string }[] = []
  const dealHistory: { accountId: string; dealId: string; username: string | null; phone: string | null }[] = []
  if (!has) return { avatarQueries, dealHistory }
  const rows = await prisma.chatSetting.findMany({ where: { key: { startsWith: 'chat.dq.' } } })
  const done: string[] = []
  for (const r of rows) {
    if (r.key.startsWith(AQ_PREFIX)) {
      // Не більше трьох фото за раз, щоб не смикати месенджер пачками
      if (avatarQueries.length >= 3) continue
      try { const a = JSON.parse(r.value); avatarQueries.push({ accountId: String(a.accountId), peer: String(a.peer) }) } catch {}
    } else if (r.key.startsWith(DEAL_HISTORY_PREFIX)) {
      try {
        const h = JSON.parse(r.value)
        if (Date.now() - h.at < 300_000) dealHistory.push({ accountId: String(h.accountId), dealId: String(h.dealId), username: h.username ? String(h.username) : null, phone: h.phone ? String(h.phone) : null })
      } catch {}
    }
    done.push(r.key)
  }
  if (done.length) await prisma.chatSetting.deleteMany({ where: { key: { in: done } } }).catch(() => {})
  return { avatarQueries, dealHistory }
}
