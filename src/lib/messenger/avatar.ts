import { db as prisma } from '@/lib/db'
import { hiddenAccountIds } from './chat'

// Аватарки співрозмовників. CRM сама в месенджери не ходить: кладе запит, сервіс месенджерів за кілька секунд надсилає фото,
// воно зберігається в базі й далі віддається звідти. Оновлюємо раз на два тижні; «фото немає» перепитуємо раз на три дні.
export const AQ_PREFIX = 'chat.dq.a.'
type Thread = { accountId: string; peer: string }
const FRESH_MS = 14 * 86400_000, MISSING_MS = 3 * 86400_000

async function ask(t: Thread) {
  const key = `${AQ_PREFIX}${t.accountId}.${t.peer}`
  const value = JSON.stringify({ ...t, at: Date.now() })
  await prisma.chatSetting.upsert({ where: { key }, create: { key, value }, update: {} }).catch(() => {})
}

/** Фото для розмови: перше знайдене серед її гілок. Немає — ставимо запит сервісу й відповідаємо 404 (браузер покаже ініціали). */
export async function avatarResponse(userId: string, threads: Thread[]): Promise<Response> {
  const hidden = await hiddenAccountIds(userId)
  const list = threads.filter(t => !hidden.includes(t.accountId) && !t.peer.startsWith('pending:')).slice(0, 3).map(t => ({ accountId: t.accountId, peer: t.peer }))
  let found: { mime: string | null; data: Uint8Array } | null = null
  for (const t of list) {
    const row = await prisma.chatAvatar.findUnique({ where: { accountId_peer: t } })
    const age = row ? Date.now() - row.updatedAt.getTime() : Infinity
    if (!row || age > (row.data ? FRESH_MS : MISSING_MS)) await ask(t)
    if (row?.data && !found) found = { mime: row.mime, data: row.data }
    if (found) break
  }
  if (!found) return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } })
  return new Response(Buffer.from(found.data), { headers: { 'Content-Type': found.mime || 'image/jpeg', 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' } })
}

/** Сервіс прислав фото (або повідомив, що його немає) */
export async function saveAvatars(list: unknown) {
  for (const a of (Array.isArray(list) ? list : []).slice(0, 10)) {
    const accountId = String(a?.accountId ?? ''), peer = String(a?.peer ?? '')
    if (!accountId || !peer) continue
    let data: Buffer | null = null
    try { if (typeof a.data === 'string' && a.data.length < 700_000) data = Buffer.from(a.data, 'base64') } catch {}
    // Лише справжні картинки: JPEG, PNG або WebP за першими байтами
    const mime = !data || data.length < 100 ? null : data[0] === 0xff && data[1] === 0xd8 ? 'image/jpeg' : data[0] === 0x89 && data[1] === 0x50 ? 'image/png' : data.subarray(8, 12).toString() === 'WEBP' ? 'image/webp' : null
    if (!mime) data = null
    const bytes = data ? new Uint8Array(data) : null
    if (!(await prisma.chatAccount.findUnique({ where: { id: accountId }, select: { id: true } }))) continue
    await prisma.chatAvatar.upsert({ where: { accountId_peer: { accountId, peer } }, create: { accountId, peer, mime, data: bytes }, update: { mime, data: bytes, updatedAt: new Date() } }).catch(() => {})
  }
}
