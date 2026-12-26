import { db as prisma } from '@/lib/db'

// Відповідь на конкретне повідомлення (цитата, як у месенджерах).
// replyToExt — номер повідомлення в месенджері, на яке відповідають.

/** Де месенджер покаже відповідь цитатою; в інших каналах зв'язок видно лише в CRM, тому там його не пропонуємо */
export const REPLY_CHANNELS = ['telegram', 'whatsapp']

type Row = { id: string; authorId: string | null; accountId: string; channel: string; direction: string; text: string; externalId: string | null; status: string; fileName: string | null; peerName: string | null; replyToExt: string | null; deletedAt: Date | null }

export function canReplyTo(m: Pick<Row, 'channel' | 'externalId' | 'status' | 'deletedAt'>) {
  return REPLY_CHANNELS.includes(m.channel) && !!m.externalId && !/^(crm-|call-|manual-)/.test(m.externalId) && !m.deletedAt && ['sent', 'delivered', 'read', 'received'].includes(m.status)
}

export interface ReplyView { id: string | null; text: string; who: string | null; out: boolean }
/** Для списку повідомлень розмови: на що відповідає кожне, чи можна відповісти на нього */
export function threadView(messages: Row[], authorName: (m: Row) => string | null) {
  const byExt = new Map(messages.filter(m => m.externalId).map(m => [`${m.accountId}:${m.externalId}`, m]))
  return (m: Row): { replyTo: ReplyView | null; canReply: boolean } => {
    const t = m.replyToExt ? byExt.get(`${m.accountId}:${m.replyToExt}`) : null
    return {
      replyTo: !m.replyToExt ? null : t
        ? { id: t.id, text: (t.text || (t.fileName ? `📎 ${t.fileName}` : 'вкладення')).slice(0, 160), who: t.direction === 'out' ? authorName(t) : t.peerName, out: t.direction === 'out' }
        : { id: null, text: 'давніше повідомлення', who: null, out: false },
      canReply: canReplyTo(m),
    }
  }
}

/** Розбирає з запиту на відправку, на що відповідаємо. peer — розмова, куди піде повідомлення (null — її ще немає). */
export async function resolveReply(b: Record<string, unknown>, accountId: string, peer: string | null): Promise<{ replyToExt: string | null; error?: string }> {
  const rid = typeof b.replyTo === 'string' ? b.replyTo.trim() : ''
  if (!rid) return { replyToExt: null }
  const t = await prisma.chatMessage.findUnique({ where: { id: rid }, select: { accountId: true, peer: true, channel: true, externalId: true, status: true, deletedAt: true } })
  if (!t || !canReplyTo(t)) return { replyToExt: null, error: 'На це повідомлення відповісти не можна — надішліть звичайне' }
  if (t.accountId !== accountId || t.peer !== peer) return { replyToExt: null, error: 'Відповісти можна лише з того акаунта, у якому це повідомлення. Оберіть його в полі «Від кого»' }
  return { replyToExt: t.externalId }
}
