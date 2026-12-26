import { db as prisma } from '@/lib/db'
import { deleteChatFiles } from './files'
import { SMALL_FILE_BYTES } from './limits'

// Вкладення переписки «як у Telegram»: фото, відео й голосові лежать у CRM 7 днів після завантаження,
// далі файл прибирається, а повідомлення лишається — файл можна завантажити з месенджера знову.
// Те саме довантаження показує вкладення старої переписки, яку переносили лише текстом.

export const MEDIA_KEEP_DAYS = 7
// Лише до 4 МБ: більші файли в CRM не потрапляють (дивіться їх у месенджері)
export const MEDIA_MAX_BYTES = SMALL_FILE_BYTES
const ASK_TTL_MS = 20 * 60_000
const LABEL = /^\[(фото|відео|голосове повідомлення|аудіо|файл|стікер)\](?: [\d.,]+ (?:КБ|МБ|ГБ))?(?: — завеликий для CRM, дивіться в Telegram)?(?: · )?\s*/
const KIND: Record<string, string> = { 'фото': 'photo', 'відео': 'video', 'голосове повідомлення': 'voice', 'аудіо': 'audio', 'файл': 'file', 'стікер': 'sticker' }
/** Повідомлення, файл якого сервіс уміє дістати з месенджера (поки що лише Telegram) */
const fetchable = (m: { channel: string; externalId: string | null }) => m.channel === 'telegram' && !!m.externalId && /^(-?\d+_)?\d+$/.test(m.externalId)

type M = { channel: string; externalId: string | null; text: string; fileId: string | null; fileMime: string | null; fileName: string | null; fileSize: number | null; mediaAskedAt: Date | null; mediaError: string | null; mediaGoneAt: Date | null }
export interface MediaInfo { kind: string; state: 'ask' | 'loading' | 'error' | 'gone'; error: string | null; name: string | null; size: number | null }

export function mediaInfo(m: M, can: boolean): { media: MediaInfo | null; text: string } {
  if (m.fileId || !fetchable(m)) return { media: null, text: m.text }
  const label = LABEL.exec(m.text)
  if (!label && !m.mediaGoneAt) return { media: null, text: m.text }
  if (!can) return { media: null, text: m.text }
  const mime = m.fileMime ?? ''
  const kind = label ? KIND[label[1]] : /^sticker[-.]/.test(m.fileName ?? '') ? 'sticker' : mime.startsWith('image/') ? 'photo' : mime.startsWith('video/') ? 'video' : mime.startsWith('audio/') ? 'voice' : 'file'
  const loading = !!m.mediaAskedAt && Date.now() - m.mediaAskedAt.getTime() < ASK_TTL_MS
  return {
    media: { kind, state: loading ? 'loading' : m.mediaError ? 'error' : m.mediaGoneAt ? 'gone' : 'ask', error: loading ? null : m.mediaError, name: m.mediaGoneAt ? m.fileName : null, size: m.mediaGoneAt ? m.fileSize : null },
    text: label ? m.text.slice(label[0].length) : m.text,
  }
}

/** Черга для сервісу: що довантажити з месенджера */
export async function takeMedia(has: boolean) {
  if (!has) return []
  const old = new Date(Date.now() - ASK_TTL_MS)
  await prisma.chatMessage.updateMany({ where: { mediaAskedAt: { lt: old } }, data: { mediaAskedAt: null, mediaError: 'Сервіс месенджерів не встиг завантажити файл — спробуйте ще раз' } })
  const rows = await prisma.chatMessage.findMany({ where: { mediaAskedAt: { not: null } }, orderBy: { mediaAskedAt: 'asc' }, take: 8, select: { id: true, accountId: true, channel: true, peer: true, externalId: true, peerUsername: true } })
  return rows.filter(fetchable).map(({ peerUsername, ...m }) => ({ ...m, username: peerUsername }))
}

/** Результат від сервісу: файл уже в CRM або причина, чому його не дістати */
export async function ingestMedia(e: { accountId: string; messageId?: string; fileId?: string | null; fileName?: string | null; fileMime?: string | null; fileSize?: number | null; error?: string | null }) {
  if (!e.messageId) return
  const m = await prisma.chatMessage.findUnique({ where: { id: e.messageId }, select: { id: true, accountId: true, text: true, fileId: true } })
  if (!m || m.accountId !== e.accountId) return
  if (e.fileId && !m.fileId) {
    const f = await prisma.chatFile.findUnique({ where: { id: e.fileId }, select: { id: true, name: true, mime: true, size: true } })
    if (f) {
      await prisma.chatMessage.update({ where: { id: m.id }, data: { fileId: f.id, fileName: f.name, fileMime: f.mime, fileSize: f.size, text: m.text.replace(LABEL, ''), mediaAskedAt: null, mediaError: null, mediaGoneAt: null } })
      return
    }
  }
  await prisma.chatMessage.update({ where: { id: m.id }, data: { mediaAskedAt: null, mediaError: m.fileId ? null : String(e.error ?? 'Не вдалося завантажити файл').slice(0, 300) } })
}

/** Щоденна чистка: файли Telegram, старші за 7 днів, прибираються з CRM (їх можна завантажити з Telegram знову) */
export async function purgeChatMedia(): Promise<{ files: number; messages: number }> {
  const before = new Date(Date.now() - MEDIA_KEEP_DAYS * 86400_000)
  // Лише файли, які є тільки в повідомленнях Telegram із номером повідомлення: шаблони, черга на відправку й інші месенджери не чіпаються
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT f."id" FROM "ChatFile" f
    WHERE f."createdAt" < ${before}
      AND EXISTS (SELECT 1 FROM "ChatMessage" m WHERE m."fileId" = f."id")
      AND NOT EXISTS (SELECT 1 FROM "ChatMessage" m WHERE m."fileId" = f."id" AND NOT (m."channel" = 'telegram' AND m."externalId" ~ '^(-?[0-9]+_)?[0-9]+$' AND m."status" IN ('received', 'sent', 'delivered', 'read')))
    LIMIT 2000`
  if (!rows.length) return { files: 0, messages: 0 }
  const ids = rows.map(r => r.id)
  const res = await prisma.chatMessage.updateMany({ where: { fileId: { in: ids } }, data: { fileId: null, mediaGoneAt: new Date(), mediaError: null, mediaAskedAt: null } })
  await deleteChatFiles(ids)
  return { files: ids.length, messages: res.count }
}

/** Чи час для щоденної чистки (відмітка в базі, щоб кілька екземплярів сервера не робили її одночасно) */
let purgeCheckedAt = 0
export async function purgeDue() {
  if (Date.now() - purgeCheckedAt < 3600_000) return false
  purgeCheckedAt = Date.now()
  const key = 'chat.media-purge', day = new Date().toISOString().slice(0, 10)
  const row = await prisma.chatSetting.findUnique({ where: { key } })
  if (row?.value === day) return false
  await prisma.chatSetting.upsert({ where: { key }, create: { key, value: day }, update: { value: day } })
  return true
}
