import { SMALL_FILE_BYTES } from './limits'
import { shareUrl } from './files'
import { db as prisma } from '@/lib/db'
import { cached, invalidate } from './ttl-cache'
import { normPhone, normTelegram, normInstagram } from './contacts'
import { leadIdsByPhone } from './phone-search'
import { canSeeDeal, dealScope, touchDeal, onManagerReply, addDealHistory, type Access } from './adapter'

// ───────── Хто бачить переписку й дзвінки ─────────
// Переписку угоди бачить той, хто бачить саму угоду (правило — у crm-adapter.ts); без обмежень — адміністратор.

/** Чи відкрита співробітнику переписка цієї угоди. */
export async function canSeeDealChat(access: Access, dealId: string): Promise<boolean> {
  if (access.isBot) return false
  return canSeeDeal(access, dealId)
}

/** З переданих угод — ті, які співробітник бачить. null — без обмеження. */
export async function visibleDealIds(access: Access, ids: string[]): Promise<Set<string> | null> {
  if (access.isAdmin) return null
  if (access.isBot || !ids.length) return new Set()
  const rows = await prisma.lead.findMany({ where: { AND: [{ id: { in: [...new Set(ids)] } }, dealScope(access)] }, select: { id: true } })
  return new Set(rows.map(r => r.id))
}

/**
 * Які повідомлення показувати в картці ліда: усі повідомлення цього ліда, крім переписки особистих акаунтів,
 * закритих від цього користувача. (Окремих контактів у нас немає — Contact каркаса = поля самого ліда.)
 */
export async function dealChatWhere(access: Access, dealId: string) {
  const hidden = await hiddenAccountIds(access.userId)
  return hidden.length ? { dealId, accountId: { notIn: hidden } } : { dealId }
}

// Переписка з клієнтом у картці угоди (Telegram / WhatsApp та інші через сервіс worker).
// Приватність: зберігаємо лише розмови з людьми, які є в угодах чи контактах CRM, або які менеджер почав із CRM.

// Зараз лише Telegram і WhatsApp. Instagram: код лишився (worker, ig-bridge.py), але з переліку каналів і налаштувань прибраний. Viber прибрано.
export const CHANNELS = ['telegram', 'whatsapp'] as const
export type Channel = typeof CHANNELS[number]
export const CHANNEL_LABELS: Record<string, string> = { telegram: 'Telegram', whatsapp: 'WhatsApp', instagram: 'Instagram' }
export const WORKER_SEEN_KEY = 'chat.workerSeenAt'
export const TG_APP_KEY = 'chat.telegramApp'

const arr = (raw: string): string[] => { try { const v = JSON.parse(raw); return Array.isArray(v) ? v.map(String) : [] } catch { return [] } }

// ───────── Особисті акаунти ─────────
// Якщо в налаштуваннях акаунта галочками обрано, хто з нього пише, акаунт стає особистим.
// І сам акаунт, і всю переписку, що ведеться з нього, бачать лише позначені люди. Для решти — зокрема й для адміністратора,
// якщо його не позначено, — акаунта ніби не існує: його немає ні в угоді, ні в «Повідомленнях», ні в лічильниках, ні в налаштуваннях.
// «Усі» (жодної галочки) — звичайний робочий акаунт: діють загальні правила видимості угод.
export function canUseAccount(acc: { userIds: string }, userId: string) {
  const ids = arr(acc.userIds)
  return ids.length === 0 || ids.includes(userId)
}
const ACC_OWNERS = 'chat:acc-owners'
const accountOwners = () => cached(ACC_OWNERS, 5_000, async () => (await prisma.chatAccount.findMany({ select: { id: true, userIds: true } })).map(a => ({ id: a.id, ids: arr(a.userIds) })))
/** Галочки акаунта змінили — нові права діють одразу */
export function accountOwnersChanged() { invalidate(ACC_OWNERS) }
/** Особисті акаунти, закриті від цього співробітника: їх і їхню переписку йому не показуємо ніде */
export async function hiddenAccountIds(userId: string): Promise<string[]> {
  return (await accountOwners()).filter(a => a.ids.length > 0 && !a.ids.includes(userId)).map(a => a.id)
}
/** Чи акаунт особистий (видимий лише позначеним людям) */
export async function isPrivateAccount(accountId: string): Promise<boolean> {
  return (await accountOwners()).some(a => a.id === accountId && a.ids.length > 0)
}
/** Чи бачить співробітник цей акаунт і його переписку */
export async function canSeeAccount(userId: string, accountId: string): Promise<boolean> {
  return !(await hiddenAccountIds(userId)).includes(accountId)
}

export interface PeerInfo { peer: string; username?: string | null; phone?: string | null; name?: string | null }

/** Чи цю розмову почали з CRM (у ній є повідомлення, написане в картці ліда). */
export async function startedFromCrm(accountId: string, peer: string, thread: { dealId: string | null; contactId: string | null } | null): Promise<boolean> {
  const row = await prisma.chatMessage.findFirst({
    where: { accountId, direction: 'out', authorId: { not: null }, OR: [{ peer }, ...(thread?.dealId ? [{ dealId: thread.dealId }] : []), ...(thread?.contactId ? [{ contactId: thread.contactId }] : [])] },
    select: { id: true },
  })
  return !!row
}

export async function resolveThread(accountId: string, p: PeerInfo, channel?: string): Promise<{ dealId: string | null; contactId: string | null } | null> {
  const known = await prisma.chatMessage.findFirst({
    where: { accountId, peer: p.peer, dealId: { not: null } },
    orderBy: { createdAt: 'desc' }, select: { dealId: true },
  })
  // Розмова вже відома і її лід існує — туди ж (навіть закритий: це та сама людина й та сама історія)
  if (known?.dealId && (await prisma.lead.count({ where: { id: known.dealId } }))) return { dealId: known.dealId, contactId: null }

  // Інакше — збіг із лідом CRM: нік Instagram ↔ Lead.instagram, у решті каналів нік ↔ Lead.telegram; телефон ↔ Lead.phone (WhatsApp = телефон)
  channel ??= (await prisma.chatAccount.findUnique({ where: { id: accountId }, select: { channel: true } }))?.channel
  const ig = channel === 'instagram' ? normInstagram(p.username) : ''
  const tg = channel === 'instagram' ? '' : normTelegram(p.username)
  const phone = normPhone(p.phone)
  const or: Record<string, unknown>[] = []
  if (ig) {
    // Нік у картці буває записаний по-різному (@нік, посилання з «хвостом») — порівнюємо вже очищені значення
    const rows = await prisma.lead.findMany({ where: { instagram: { contains: ig, mode: 'insensitive' } }, select: { id: true, instagram: true }, take: 200 })
    const ids = rows.filter(r => normInstagram(r.instagram) === ig).map(r => r.id)
    if (ids.length) or.push({ id: { in: ids } })
  }
  if (tg) for (const v of [tg, `@${tg}`, `t.me/${tg}`, `https://t.me/${tg}`]) or.push({ telegram: { equals: v, mode: 'insensitive' } })
  if (phone) {
    const ids = await leadIdsByPhone(phone.slice(-9), 'endsWith')
    if (ids.length) or.push({ id: { in: ids } })
  }
  if (!or.length) return null
  // Відкритий лід має перевагу над закритим, новіший — над старішим
  const leads = await prisma.lead.findMany({ where: { OR: or }, select: { id: true, closedAt: true }, orderBy: { createdAt: 'desc' }, take: 20 })
  const lead = leads.find(d => !d.closedAt) ?? leads[0]
  return lead ? { dealId: lead.id, contactId: null } : null
}

// Службові співрозмовники Telegram (коди входу, сповіщення) — не клієнти
// Їхні повідомлення (зокрема коди входу) не зберігаються ніколи
export const SERVICE_PEERS = new Set(['777000', '42777', '93372553'])

export interface WorkerEvent {
  type: 'message' | 'status' | 'edit' | 'media' | 'react' | 'delete'
  accountId: string
  // message
  externalId?: string; peer?: string; peerName?: string | null; peerUsername?: string | null; peerPhone?: string | null
  direction?: 'in' | 'out'; text?: string; at?: string
  // Груповий чат (прив'язаний до ліда або акаунт із «Включно з групами і гілками»): хто написав, тема супергрупи
  group?: boolean; senderName?: string | null; senderOwn?: boolean; topicId?: string | number | null; topicTitle?: string | null
  // Відповідь на повідомлення (його номер у месенджері)
  replyTo?: string | null
  fileId?: string | null; fileName?: string | null; fileMime?: string | null; fileSize?: number | null
  // status: messageId — id повідомлення CRM з черги
  messageId?: string; status?: string; error?: string | null
  // edit: чи вдалося змінити повідомлення в месенджері
  ok?: boolean
  // react: яку реакцію сервіс ставив у месенджері ('' — знімав)
  emoji?: string
  // Дзвінок у месенджері: у розмову лягає рядком, далі його можна записати у свій журнал дзвінків
  call?: { id?: string; status?: string; durationSec?: number; video?: boolean } | null
  // Стара переписка, яку сервіс дочитав із месенджера після підключення: без нових заявок, сповіщень і позначок «непрочитане»
  history?: boolean
  // Історію підтягнули кнопкою з картки угоди: повідомлення кладемо саме в цю угоду
  forDeal?: string
}

// ───────── Редагування надісланого повідомлення ─────────
// Як у месенджерах: автор може виправити свій текст, доки це дозволяє сам месенджер: Telegram — 48 годин, WhatsApp — 15 хвилин.
// Instagram змінювати надіслане ззовні не дає — там «зміна» прибирає старе повідомлення у клієнта й надсилає нове (15 хвилин).
const EDIT_WINDOWS: Record<string, number> = { telegram: 47 * 3600_000, whatsapp: 14 * 60_000, instagram: 15 * 60_000 }
export const editWindowMs = (channel: string) => EDIT_WINDOWS[channel] ?? 0
export const editWindowLabel = (channel: string) => channel === 'telegram' ? '48 годин' : '15 хвилин'
export const EDIT_CHANNELS = ['telegram', 'whatsapp', 'instagram']
// Що вміє сервіс месенджерів (він сам повідомляє про це під час обміну): стара версія сервісу правок не виконує — кнопку не показуємо
export const WORKER_CAPS_KEY = 'chat.worker.caps'
function workerCaps(): Promise<string[]> {
  return cached('chat:worker-caps', 30_000, async () => {
    const row = await prisma.chatSetting.findUnique({ where: { key: WORKER_CAPS_KEY } })
    try { return JSON.parse(row?.value ?? '[]') as string[] } catch { return [] }
  })
}
/** Чи вміє сервіс довантажувати вкладення з месенджера на вимогу */
export async function workerCanMedia(): Promise<boolean> { return (await workerCaps()).includes('media') }
export async function workerCanEdit(): Promise<boolean> { return (await workerCaps()).includes('edit') }
/** Канали, де сервіс месенджерів зараз уміє змінювати надіслане */
export async function editChannels(): Promise<string[]> {
  const caps = await workerCaps()
  return caps.includes('edit') ? ['telegram', 'whatsapp', ...(caps.includes('edit-instagram') ? ['instagram'] : [])] : []
}
export function canEditSent(m: { direction: string; status: string; channel: string; externalId: string | null; fileId: string | null; authorId: string | null; createdAt: Date; editAskedAt: Date | null }, userId: string) {
  return m.direction === 'out' && ['sent', 'delivered', 'read'].includes(m.status) && EDIT_CHANNELS.includes(m.channel)
    && !!m.externalId && !m.externalId.startsWith('call-') && (m.channel !== 'instagram' || /^\d+$/.test(m.externalId)) && !m.fileId && m.authorId === userId && !m.editAskedAt
    && Date.now() - m.createdAt.getTime() < editWindowMs(m.channel)
}

/** Правки, які чекають на сервіс месенджерів. Якщо сервіс не відповів за півтори хвилини — правку знімаємо й показуємо причину. */
export async function takeEdits(hasPending: boolean) {
  if (!hasPending) return []
  const rows = await prisma.chatMessage.findMany({ where: { editAskedAt: { not: null } }, orderBy: { editAskedAt: 'asc' }, take: 20,
    select: { id: true, accountId: true, peer: true, externalId: true, editText: true, editAskedAt: true } })
  const stale = rows.filter(r => !r.editText || !r.externalId || Date.now() - r.editAskedAt!.getTime() > 90_000)
  if (stale.length) await prisma.chatMessage.updateMany({ where: { id: { in: stale.map(r => r.id) } }, data: { editText: null, editAskedAt: null, error: 'Не вдалося змінити: служба месенджерів не відповіла' } })
  return rows.filter(r => !stale.includes(r)).map(r => ({ id: r.id, accountId: r.accountId, peer: r.peer, externalId: r.externalId!, text: r.editText! }))
}

// ───────── Видалення надісланого повідомлення ─────────
// Повідомлення прибирається і в CRM, і в месенджері клієнта («видалити у всіх»): Telegram, Instagram — будь-коли,
// WhatsApp — протягом двох діб (далі сам WhatsApp не дає).
// Видалити може автор, керівник, а автоматичне повідомлення (без автора) — будь-хто, хто бачить розмову.
const DELETE_WINDOWS: Record<string, number> = { whatsapp: 47 * 3600_000 }
export const DELETE_CHANNELS = ['telegram', 'whatsapp', 'instagram']
/** Канали, де сервіс месенджерів зараз уміє видаляти надіслане */
export async function deleteChannels(): Promise<string[]> {
  const caps = await workerCaps()
  return caps.includes('delete') ? ['telegram', 'whatsapp', 'instagram'] : []
}
export function canDeleteSent(m: { direction: string; status: string; channel: string; externalId: string | null; peer: string; authorId: string | null; createdAt: Date; deleteAskedAt: Date | null; deletedAt: Date | null }, viewer: { userId: string; isFull: boolean }) {
  if (m.direction !== 'out' || m.deletedAt || m.deleteAskedAt || !['sent', 'delivered', 'read'].includes(m.status) || !DELETE_CHANNELS.includes(m.channel)) return false
  if (!m.externalId || m.externalId.startsWith('call-') || m.externalId.startsWith('crm-')) return false
  if (m.channel === 'instagram' && !/^\d+$/.test(m.externalId ?? '')) return false
  if (DELETE_WINDOWS[m.channel] && Date.now() - m.createdAt.getTime() > DELETE_WINDOWS[m.channel]) return false
  return m.authorId === viewer.userId || viewer.isFull || !m.authorId
}
/** Чому це повідомлення не можна видалити в месенджері — пояснення для людини. */
export function deleteBlockReason(m: { channel: string; externalId: string | null; createdAt: Date }) {
  if (!DELETE_CHANNELS.includes(m.channel)) return 'У цьому каналі надіслане повідомлення видалити не можна'
  if (!m.externalId || m.externalId.startsWith('crm-')) return 'CRM не знає адреси цього повідомлення в месенджері — видаліть його в самому месенджері'
  if (DELETE_WINDOWS[m.channel] && Date.now() - m.createdAt.getTime() > DELETE_WINDOWS[m.channel]) return 'WhatsApp дозволяє видаляти повідомлення у клієнта лише протягом двох діб'
  return 'Це повідомлення видалити не можна'
}
/** Видалення, які чекають на сервіс месенджерів. Без відповіді за півтори хвилини запит знімається. */
export async function takeDeletes(hasPending: boolean) {
  if (!hasPending) return []
  const rows = await prisma.chatMessage.findMany({ where: { deleteAskedAt: { not: null }, deletedAt: null }, orderBy: { deleteAskedAt: 'asc' }, take: 20,
    select: { id: true, accountId: true, channel: true, peer: true, externalId: true, deleteAskedAt: true } })
  const stale = rows.filter(r => !r.externalId || Date.now() - r.deleteAskedAt!.getTime() > 90_000)
  if (stale.length) await prisma.chatMessage.updateMany({ where: { id: { in: stale.map(r => r.id) } }, data: { deleteAskedAt: null, error: 'Не вдалося видалити: служба месенджерів не відповіла' } })
  return rows.filter(r => !stale.includes(r)).map(r => ({ id: r.id, accountId: r.accountId, peer: r.peer, externalId: r.externalId! }))
}

// ───────── Реакція на повідомлення клієнта ─────────
// Менеджер ставить емодзі на вхідне повідомлення — як у месенджері. Це теж відповідь: коли на останнє слово клієнта («дякую», «і вам гарного дня»)
// писати вже нічого, реакція знімає з угоди позначку «чекає реакції».
// У Telegram і WhatsApp клієнт бачить реакцію; в інших каналах вона лишається позначкою в CRM.
export const REACTIONS = ['👍', '❤️', '🙏', '🤝', '👌', '🔥']
export const REACT_CHANNELS = ['telegram', 'whatsapp']
/** Канали, де сервіс месенджерів зараз уміє ставити реакції клієнту */
export async function reactChannels(): Promise<string[]> { return (await workerCaps()).includes('react') ? REACT_CHANNELS : [] }
/** Чи можна поставити реакцію на це повідомлення взагалі (у CRM) */
export function canReact(m: { direction: string; channel: string; dealId: string | null }) {
  return m.direction === 'in' && !!m.dealId
}
/** Чи реакцію на це повідомлення можна передати в месенджер (не дзвінок, не груповий чат WhatsApp) */
export function reactGoesOut(m: { channel: string; externalId: string | null; peer: string }, channels: string[]) {
  return channels.includes(m.channel) && !!m.externalId && !m.externalId.startsWith('call-') && !m.peer.endsWith('@g.us')
}
/** Реакції, які чекають на сервіс месенджерів. Сервіс не відповів за півтори хвилини — реакція лишається в CRM із приміткою. */
export async function takeReacts(hasPending: boolean) {
  if (!hasPending) return []
  const rows = await prisma.chatMessage.findMany({ where: { reactAskedAt: { not: null } }, orderBy: { reactAskedAt: 'asc' }, take: 20,
    select: { id: true, accountId: true, peer: true, externalId: true, reaction: true, reactAskedAt: true } })
  const stale = rows.filter(r => !r.externalId || Date.now() - r.reactAskedAt!.getTime() > 90_000)
  if (stale.length) await prisma.chatMessage.updateMany({ where: { id: { in: stale.map(r => r.id) } }, data: { reactAskedAt: null, reactError: 'Клієнт реакцію не побачить: служба месенджерів не відповіла' } })
  return rows.filter(r => !stale.includes(r)).map(r => ({ id: r.id, accountId: r.accountId, peer: r.peer, externalId: r.externalId!, emoji: r.reaction ?? '' }))
}

export async function ingestEvent(e: WorkerEvent) {
  if (e.type === 'react') {
    if (!e.messageId) return
    const msg = await prisma.chatMessage.findUnique({ where: { id: e.messageId }, select: { id: true, accountId: true, reaction: true, reactAskedAt: true } })
    // Результат стосується саме тієї реакції, що зараз у CRM (її могли вже змінити — тоді чекаємо наступного)
    if (!msg || msg.accountId !== e.accountId || (msg.reaction ?? '') !== (e.emoji ?? '')) return
    // Підтвердження прийшло пізніше, ніж CRM перестала чекати: реакція таки дійшла — прибираємо примітку «клієнт не побачить»
    if (!msg.reactAskedAt) { if (e.ok) await prisma.chatMessage.update({ where: { id: msg.id }, data: { reactError: null } }); return }
    await prisma.chatMessage.update({ where: { id: msg.id }, data: { reactAskedAt: null, reactError: e.ok ? null : `Клієнт реакцію не побачить: ${String(e.error ?? 'месенджер відмовив').slice(0, 200)}` } })
    return
  }
  if (e.type === 'media') { const { ingestMedia } = await import('./media'); await ingestMedia(e); return }
  if (e.type === 'delete') {
    if (!e.messageId) return
    const msg = await prisma.chatMessage.findUnique({ where: { id: e.messageId }, select: { id: true, accountId: true, deleteAskedAt: true, deletedAt: true, dealId: true, deletedById: true, channel: true, text: true } })
    if (!msg || msg.accountId !== e.accountId || msg.deletedAt) return
    if (e.ok) {
      await prisma.chatMessage.update({ where: { id: msg.id }, data: { deletedAt: new Date(), deleteAskedAt: null, error: null, editText: null, editAskedAt: null } })
      if (msg.dealId) await addDealHistory(msg.dealId, `Повідомлення клієнту видалено в ${CHANNEL_LABELS[msg.channel] ?? msg.channel} і в CRM: «${msg.text.slice(0, 200)}»`, msg.deletedById)
    } else if (msg.deleteAskedAt) {
      await prisma.chatMessage.update({ where: { id: msg.id }, data: { deleteAskedAt: null, error: `Не вдалося видалити: ${String(e.error ?? 'месенджер відмовив').slice(0, 200)}` } })
    }
    return
  }
  if (e.type === 'edit') {
    if (!e.messageId) return
    const msg = await prisma.chatMessage.findUnique({ where: { id: e.messageId }, select: { id: true, accountId: true, editText: true, editAskedAt: true } })
    if (!msg || msg.accountId !== e.accountId) return
    // Сервіс повертає текст, який він застосував: результат може прийти із запізненням, коли CRM уже зняла або замінила правку
    const applied = typeof e.text === 'string' && e.text ? e.text.slice(0, 4000) : msg.editText
    const same = !!msg.editAskedAt && (typeof e.text !== 'string' || e.text === msg.editText)
    if (e.ok && applied) {
      // У месенджері текст уже новий — CRM має показувати те саме; очікування знімаємо лише для цієї самої правки
      await prisma.chatMessage.update({ where: { id: msg.id }, data: { text: applied, editedAt: new Date(), ...(typeof e.externalId === 'string' && e.externalId ? { externalId: e.externalId.slice(0, 200) } : {}), ...(same ? { editText: null, editAskedAt: null } : {}), ...(same || !msg.editAskedAt ? { error: null } : {}) } })
    } else if (same) {
      await prisma.chatMessage.update({ where: { id: msg.id }, data: { editText: null, editAskedAt: null, error: `Не вдалося змінити: ${String(e.error ?? 'месенджер відмовив').slice(0, 200)}` } })
    }
    return
  }
  if (e.type === 'status' && e.messageId) {
    const msg = await prisma.chatMessage.findUnique({ where: { id: e.messageId } })
    if (!msg) return
    const status = ['sent', 'delivered', 'read', 'failed'].includes(e.status ?? '') ? e.status! : 'sent'
    await prisma.chatMessage.update({
      where: { id: msg.id },
      data: { status, error: e.error ?? null, ...(e.externalId ? { externalId: e.externalId } : {}), ...(e.peer ? { peer: e.peer } : {}) },
    }).catch(() => {})
    // Повідомлення справді пішло клієнту — це фактичний контакт
    // Автоматичні повідомлення (роботи, автовідповідь, нагадування — без автора) контактом менеджера не вважаються
    if (status !== 'failed' && msg.dealId && msg.direction === 'out' && msg.authorId) await onManagerReply(msg.dealId, msg.authorId)
    // Розмову почали з CRM за нікнеймом / номером — тепер відомий справжній співрозмовник
    if (e.peer && msg.peer !== e.peer) {
      await prisma.chatMessage.updateMany({ where: { accountId: msg.accountId, peer: msg.peer }, data: { peer: e.peer } })
      await prisma.chatRead.updateMany({ where: { accountId: msg.accountId, peer: msg.peer }, data: { peer: e.peer } }).catch(() => {})
    }
    return
  }
  if (e.type !== 'message' || !e.peer || !e.externalId) return
  if (SERVICE_PEERS.has(e.peer)) return
  const text = (e.text ?? '').slice(0, 8000)
  if (!text && !e.fileId) return
  const exists = await prisma.chatMessage.findUnique({ where: { accountId_externalId: { accountId: e.accountId, externalId: e.externalId } }, select: { id: true } })
  if (exists) { await topicTitleFor(e); return }
  // Те саме повідомлення Instagram уже збережене під видаленим акаунтом — отже, це той самий акаунт, підключений заново:
  // усю його стару переписку переводимо на новий запис (номери повідомлень Instagram унікальні)
  if (/^\d{15,}$/.test(e.externalId)) {
    const old = await prisma.chatMessage.findFirst({ where: { externalId: e.externalId, channel: 'instagram', accountId: { not: e.accountId }, account: { status: 'removed' } }, select: { accountId: true } })
    if (old) {
      await prisma.$executeRaw`UPDATE "ChatMessage" m SET "accountId" = ${e.accountId} WHERE m."accountId" = ${old.accountId}
        AND (m."externalId" IS NULL OR NOT EXISTS (SELECT 1 FROM "ChatMessage" x WHERE x."accountId" = ${e.accountId} AND x."externalId" = m."externalId"))`
      return
    }
  }
  const account = await prisma.chatAccount.findUnique({ where: { id: e.accountId }, select: { channel: true, title: true, saveAll: true, saveGroups: true } })
  if (!account) return
  // Групові чати: лише прив'язані до ліда або акаунт Telegram із «Включно з групами і гілками» (тоді — «Без ліда»)
  if (e.group) return ingestGroup(e, account, text)
  let thread = await resolveThread(e.accountId, { peer: e.peer, username: e.peerUsername, phone: e.peerPhone, name: e.peerName }, account.channel)
  // Історію попросили з картки угоди — розмова належить цій угоді, навіть якщо акаунт особистий і нік у картці записано інакше
  if (e.history && e.forDeal) {
    const d = await prisma.lead.findUnique({ where: { id: String(e.forDeal) }, select: { id: true } })
    if (d) thread = { dealId: d.id, contactId: null }
  }
  // Незнайомі люди лідів не створюють (createLeads вимкнено назавжди). Зберігаємо лише розмови з людьми, які вже є в CRM
  // (збіг за телефоном / ніком Telegram), і розмови, які почали з картки ліда. Решта — особисте листування, у CRM не потрапляє.
  // Розмова, почата з картки ліда, теж має лід (resolveThread знаходить її за попередніми повідомленнями). Лід видалено — зберігати нікуди
  // Виняток — акаунт із «Зберігати всі особисті чати» (вмикає власник): розмова 1:1 без ліда зберігається як «Без ліда»
  // (dealId = null, бачить лише власник, ліда не створює). Групи сюди не потрапляють (вище), службові чати — теж.
  if (!thread && !account.saveAll) return
  const direction = e.direction === 'out' ? 'out' : 'in'
  const created = await prisma.chatMessage.create({
    data: {
      accountId: e.accountId, channel: account.channel, peer: e.peer, peerName: e.peerName ?? null,
      peerUsername: e.peerUsername ?? null, peerPhone: e.peerPhone ?? null, direction, text, externalId: e.externalId,
      status: direction === 'out' ? 'sent' : 'received', dealId: thread?.dealId ?? null, contactId: thread?.contactId ?? null,
      readAt: direction === 'out' || e.history ? new Date() : null, createdAt: e.at ? new Date(e.at) : new Date(),
      fileId: e.fileId ?? null, fileName: e.fileName ?? null, fileMime: e.fileMime ?? null, fileSize: e.fileSize ?? null,
      replyToExt: typeof e.replyTo === 'string' && e.replyTo ? e.replyTo.slice(0, 120) : null,
    },
    // Дубль (те саме повідомлення прийшло вдруге) — не помилка; будь-який інший збій має дійти до сервісу, щоб він надіслав ще раз
    select: { id: true },
  }).catch(err => { if ((err as { code?: string })?.code !== 'P2002') throw err; return null })
  // Людина з «Без ліда» стала лідом (телефон / нік додали в картку): її попередня переписка переходить у картку
  if (created && thread?.dealId) await prisma.chatMessage.updateMany({ where: { accountId: e.accountId, peer: e.peer, dealId: null }, data: { dealId: thread.dealId } })
  // Відновлена стара переписка угоду не «оживляє»: ні дати останньої дії, ні позначки першої відповіді
  if (e.history) return
  if (thread?.dealId) await touchDeal(thread.dealId).catch(() => {})
  // Дзвінок у месенджері (e.call) уже лежить у розмові рядком; тут можна додати запис у власний журнал дзвінків
  // Менеджер написав клієнту з телефона — теж відповідь на заявку
  if (thread?.dealId && direction === 'out' && !e.call) await onManagerReply(thread.dealId, null)
  // Клієнт написав — пуш власнику через бота (тихі години 22:00–08:00, крім гарячих стадій; повтор того самого повідомлення — без пушу)
  if (created && thread?.dealId && direction === 'in' && !e.call) {
    const { notifyChatIncoming } = await import('@/lib/chatNotifyServer')
    await notifyChatIncoming({ dealId: thread.dealId, channel: account.channel, text, fileName: e.fileName ?? null, messageId: created.id })
  }
}

const topicKey = (e: WorkerEvent) => e.topicId != null && String(e.topicId) !== '' && String(e.topicId) !== '1' ? String(e.topicId).slice(0, 40) : ''
/** Назва теми (нова або перейменована) — для всієї гілки, зокрема для вже збережених повідомлень */
async function topicTitleFor(e: WorkerEvent) {
  const topicId = topicKey(e)
  if (!e.group || !e.peer || !topicId || !e.topicTitle) return
  const title = e.topicTitle.slice(0, 200)
  await prisma.chatMessage.updateMany({ where: { accountId: e.accountId, peer: e.peer, topicId, OR: [{ topicTitle: null }, { NOT: { topicTitle: title } }] }, data: { topicTitle: title } })
}

async function ingestGroup(e: WorkerEvent, account: { channel: string; saveAll: boolean; saveGroups: boolean }, text: string) {
  if (account.channel !== 'telegram' || !e.peer || !e.externalId) return
  const topicId = topicKey(e)
  const { groupDealFor } = await import('./groups')
  const dealId = await groupDealFor(e.accountId, e.peer, topicId)
  if (!dealId && !(account.saveAll && account.saveGroups)) return
  if (dealId && !(await prisma.lead.findUnique({ where: { id: dealId }, select: { id: true } }))) return
  // Написав наш акаунт (з телефона чи інший підключений) — для CRM це наше повідомлення
  const direction = e.direction === 'out' || e.senderOwn ? 'out' : 'in'
  const created = await prisma.chatMessage.create({
    data: {
      accountId: e.accountId, channel: account.channel, peer: e.peer, peerName: e.peerName ?? null, peerUsername: null, peerPhone: null,
      isGroup: true, topicId: topicId || null, topicTitle: topicId ? (e.topicTitle ?? null)?.slice(0, 200) ?? null : null,
      senderName: (e.senderName ?? null)?.slice(0, 200) ?? null,
      direction, text, externalId: e.externalId, status: direction === 'out' ? 'sent' : 'received', dealId, contactId: null,
      readAt: direction === 'out' || e.history ? new Date() : null, createdAt: e.at ? new Date(e.at) : new Date(),
      fileId: e.fileId ?? null, fileName: e.fileName ?? null, fileMime: e.fileMime ?? null, fileSize: e.fileSize ?? null,
      replyToExt: typeof e.replyTo === 'string' && e.replyTo ? e.replyTo.slice(0, 120) : null,
    },
    select: { id: true },
  }).catch(err => { if ((err as { code?: string })?.code !== 'P2002') throw err; return null })
  await topicTitleFor(e)
  if (e.history || !dealId) return
  await touchDeal(dealId).catch(() => {})
  if (created && direction === 'in') {
    const { notifyChatIncoming } = await import('@/lib/chatNotifyServer')
    await notifyChatIncoming({ dealId, channel: account.channel, text, fileName: e.fileName ?? null, messageId: created.id })
  }
}

// ───────── Угода чекає реакції: клієнт написав або дзвонив ─────────
export interface DealAttention { kind: 'message' | 'call' | 'missed'; count: number; at: string; text: string }
const isCallText = (t: string) => /^(📞|📹)/.test(t)
/**
 * Угоди, де клієнт написав (або дзвонив у месенджері) останнім і відповіді ще немає.
 * dealIds = null — по всіх угодах. Дивимось лише останні 60 днів; заплановані й ненадіслані наші повідомлення відповіддю не вважаються.
 * Реакція менеджера на повідомлення клієнта — теж відповідь.
 * hidden — особисті акаунти, закриті від того, хто дивиться: їхня переписка в розрахунок не йде.
 */
export async function awaitingReply(dealIds: string[] | null, hidden: string[] = []): Promise<Map<string, { at: Date; text: string; count: number }>> {
  const out = new Map<string, { at: Date; text: string; count: number }>()
  if (dealIds && !dealIds.length) return out
  const all = !dealIds
  const ids = dealIds ?? []
  const rows = await prisma.$queryRaw<{ dealId: string; text: string | null; fileName: string | null; createdAt: Date; n: bigint }[]>`
    SELECT l."dealId", l."text", l."fileName", l."createdAt",
      (SELECT count(*) FROM "ChatMessage" x WHERE x."dealId" = l."dealId" AND x."direction" = 'in' AND x."createdAt" > now() - interval '60 days' AND NOT (x."accountId" = ANY(${hidden}::text[]))
         AND x."createdAt" > COALESCE((SELECT max(o."createdAt") FROM "ChatMessage" o WHERE o."dealId" = l."dealId" AND (o."direction" = 'out' OR o."reaction" IS NOT NULL) AND o."status" NOT IN ('scheduled', 'failed', 'preparing') AND NOT (o."accountId" = ANY(${hidden}::text[]))), 'epoch'::timestamp)) AS n
    FROM (
      -- останнє повідомлення кожної розмови угоди: з основним контактом (who = '') і окремо з кожним додатковим —
      -- відповідь одній людині не знімає «чекає відповіді» з іншої
      SELECT DISTINCT ON (q."dealId", q."who") q.*
      FROM (
        SELECT m."dealId", m."direction", m."reaction", left(m."text", 140) AS "text", m."fileName", m."createdAt", m."accountId", m."peer", m."readAt",
          '' AS "who"
        FROM "ChatMessage" m
        WHERE m."dealId" IS NOT NULL AND (${all} OR m."dealId" = ANY(${ids}::text[])) AND m."createdAt" > now() - interval '60 days'
          AND m."status" NOT IN ('scheduled', 'failed', 'preparing') AND NOT (m."accountId" = ANY(${hidden}::text[]))) q
      ORDER BY q."dealId", q."who", q."createdAt" DESC) l
    WHERE l."direction" = 'in' AND l."reaction" IS NULL
      -- підтягнута стара історія (її одразу позначено прочитаною) — не «клієнт щойно написав»
      AND l."readAt" IS NULL
      -- цій людині вже відповіли з картки іншої її угоди: розмова та сама, відповідь лише записана під іншою угодою
      AND NOT EXISTS (SELECT 1 FROM "ChatMessage" o WHERE o."accountId" = l."accountId" AND o."peer" = l."peer" AND o."direction" = 'out'
        AND o."status" NOT IN ('scheduled', 'failed', 'preparing') AND o."createdAt" > l."createdAt")`
  // Чекає кілька людей з однієї угоди — показуємо найсвіжіше повідомлення
  rows.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
  for (const r of rows) out.set(r.dealId, { at: r.createdAt, text: r.text || (r.fileName ? `📎 ${r.fileName}` : 'файл'), count: Math.max(1, Number(r.n)) })
  return out
}

/**
 * Які з угод чекають реакції менеджера: є непрочитане повідомлення клієнта (або дзвінок у месенджері), на яке ще не відповіли,
 * — саме за цим картку на дошці можна підсвітити.
 */
export async function dealAttention(access: Access, dealIds: string[]): Promise<Map<string, DealAttention>> {
  const out = new Map<string, DealAttention>()
  if (!dealIds.length || access.isBot) return out
  // Останнє слово в переписці за клієнтом — угода світиться, доки йому не відповіли (з CRM чи з телефона).
  // Від того, чи хтось уже відкривав переписку, це не залежить: відкрити — ще не відповісти
  const [visible, hidden] = await Promise.all([visibleDealIds(access, dealIds), hiddenAccountIds(access.userId)])
  const waiting = await awaitingReply(visible ? dealIds.filter(i => visible.has(i)) : dealIds, hidden)
  for (const [dealId, w] of waiting) {
    out.set(dealId, { kind: isCallText(w.text) ? (/Пропущений/.test(w.text) ? 'missed' : 'call') : 'message', count: w.count, at: w.at.toISOString(), text: w.text.slice(0, 140) })
  }
  return out
}

// ───────── Сповіщення адміністратору: акаунт месенджера відключився ─────────
export const ACCOUNT_ALERTS_KEY = 'chat.account-alerts'
export interface AccountAlert { id: string; at: string; title: string; text: string }

export async function readAccountAlerts(): Promise<AccountAlert[]> {
  const row = await prisma.chatSetting.findUnique({ where: { key: ACCOUNT_ALERTS_KEY } })
  try { const v = JSON.parse(row?.value ?? '[]'); return Array.isArray(v) ? v : [] } catch { return [] }
}

/** Акаунт щойно перестав працювати (був підключений, а тепер просить вхід або впав з помилкою). */
export async function addAccountAlert(account: { id: string; title: string; channel: string }, status: string, error: string | null) {
  const why = status === 'password' || status === 'code' ? 'просить увійти заново' : status === 'disabled' ? 'сеанс завершено' : 'помилка підключення'
  const alert: AccountAlert = {
    id: `${account.id}:${Date.now()}`, at: new Date().toISOString(),
    title: `Відключився ${CHANNEL_LABELS[account.channel] ?? account.channel}: ${account.title}`,
    text: `${why}${error ? ` — ${error.slice(0, 160)}` : ''}. Повідомлення з цього акаунта не надсилаються й не приходять.`,
  }
  const list = [...(await readAccountAlerts()).filter(a => Date.now() - new Date(a.at).getTime() < 72 * 3600_000), alert].slice(-30)
  await prisma.chatSetting.upsert({ where: { key: ACCOUNT_ALERTS_KEY }, create: { key: ACCOUNT_ALERTS_KEY, value: JSON.stringify(list) }, update: { value: JSON.stringify(list) } })
}

// Черга на відправку: віддаємо сервісу й позначаємо, щоб не надіслати двічі.
// Службове прибирання (завислі й відкладені) — не частіше ніж раз на 20 с: сервіс опитує CRM кожні кілька секунд,
// і кожен зайвий запит до бази множиться на десятки тисяч на добу.
let outboxSweepAt = 0
/** Наступний обмін одразу виконає службове прибирання (failed через 2 хв тощо) — для тестів і ручної перевірки */
export function sweepOutboxNow() { outboxSweepAt = 0 }
export async function takeOutbox(hasQueued = true, origin = '') {
  const now = new Date()
  const sweep = Date.now() - outboxSweepAt > 20_000
  if (!sweep && !hasQueued) return []
  if (sweep) {
    outboxSweepAt = Date.now()
    // Сервіс забрав повідомлення (sending), але за 2 хвилини не підтвердив — failed. Рахуємо від моменту, коли забрав (takenAt):
    // повідомлення, що довго чекало в черзі, поки сервіс був вимкнений, не падає одразу після того, як його нарешті забрали
    const stuck = new Date(Date.now() - 120_000)
    await prisma.chatMessage.updateMany({
      where: { status: 'sending', OR: [{ takenAt: { lt: stuck } }, { takenAt: null, createdAt: { lt: stuck } }] },
      data: { status: 'failed', error: 'Сервіс месенджерів не підтвердив відправку' },
    })
    // Відкладені повідомлення, час яких настав, стають у чергу (час створення = час відправки, щоб лягли в кінець розмови)
    await prisma.chatMessage.updateMany({ where: { status: 'scheduled', sendAt: { lte: now } }, data: { status: 'queued', createdAt: now } })
  }
  // queued → sending одним запитом (FOR UPDATE SKIP LOCKED): два одночасні обміни не віддадуть те саме повідомлення двічі
  const taken = await prisma.$queryRaw<{ id: string }[]>`
    UPDATE "ChatMessage" SET "status" = 'sending', "takenAt" = NOW()
    WHERE "id" IN (SELECT "id" FROM "ChatMessage" WHERE "status" = 'queued' ORDER BY "createdAt" ASC LIMIT 20 FOR UPDATE SKIP LOCKED)
    RETURNING "id"`
  if (!taken.length) return []
  const queued = await prisma.chatMessage.findMany({ where: { id: { in: taken.map(t => t.id) } }, orderBy: { createdAt: 'asc' } })
  // Відповідь на повідомлення: сервісу потрібні його номер у месенджері, текст і чиє воно (WhatsApp цитує за цими даними)
  const replies = queued.filter(q => q.replyToExt)
  const quoted = replies.length ? await prisma.chatMessage.findMany({ where: { OR: replies.map(q => (q.peer.startsWith('-') ? { peer: q.peer, externalId: q.replyToExt } : { accountId: q.accountId, externalId: q.replyToExt })) }, select: { accountId: true, externalId: true, text: true, direction: true } }) : []
  // У груповому чаті номери повідомлень спільні для всіх наших акаунтів-учасників
  const quoteOf = (q: { accountId: string; peer: string; replyToExt: string | null }) => { const t = q.replyToExt ? quoted.find(x => x.externalId === q.replyToExt && (q.peer.startsWith('-') || x.accountId === q.accountId)) : null; return t ? { replyTo: { externalId: t.externalId, text: t.text.slice(0, 300), out: t.direction === 'out' } } : {} }
  return queued.map(q => ({ id: q.id, accountId: q.accountId, peer: q.peer, username: q.peerUsername, phone: q.peerPhone, name: q.peerName, text: q.text,
    // Відповідь у групу з темами — у ту саму тему
    ...(q.isGroup && q.topicId ? { topicId: Number(q.topicId) } : {}),
    ...quoteOf(q),
    // link — посилання на файл для клієнта: туди, де месенджер не приймає сам файл
    file: q.fileId ? { id: q.fileId, name: q.fileName ?? 'файл', mime: q.fileMime ?? 'application/octet-stream', size: q.fileSize ?? 0, link: shareUrl(q.fileId, origin) } : null }))
}

// ───────── Код / пароль входу (Telegram) ─────────
// Пароль двоетапної перевірки й код входу живуть у базі якомога менше: сервіс забирає їх у відповіді sync, і той самий
// SQL-запит стирає колонку (UPDATE … RETURNING старе значення). Не забране за 2 хвилини теж стирається. У браузер не віддається ніколи.
export const PAIRING_INPUT_TTL_MS = 120_000

export async function wipeStalePairingInputs() {
  await prisma.$executeRaw`UPDATE "ChatAccount" SET "pairingInput" = NULL, "pairingInputAt" = NULL
    WHERE "pairingInput" IS NOT NULL AND ("pairingInputAt" IS NULL OR "pairingInputAt" < NOW() - make_interval(secs => ${PAIRING_INPUT_TTL_MS / 1000}))`
}

/** Забрати введені коди / паролі для сервісу: повертає їх один раз і в тому самому запиті стирає в базі. */
export async function takePairingInputs(): Promise<Map<string, string>> {
  await wipeStalePairingInputs()
  const rows = await prisma.$queryRaw<{ id: string; input: string }[]>`
    UPDATE "ChatAccount" a SET "pairingInput" = NULL, "pairingInputAt" = NULL
    FROM (SELECT "id", "pairingInput" AS input FROM "ChatAccount" WHERE "pairingInput" IS NOT NULL AND "status" <> 'removed' FOR UPDATE) old
    WHERE a."id" = old."id"
    RETURNING a."id", old.input`
  return new Map(rows.map(r => [r.id, r.input]))
}

export async function workerOnline() {
  const row = await prisma.chatSetting.findUnique({ where: { key: WORKER_SEEN_KEY } })
  return !!row && Date.now() - new Date(row.value).getTime() < 60_000
}

// ───────── Файли в переписці ─────────
export const MAX_FILE_BYTES = SMALL_FILE_BYTES

export function cleanFileName(raw: string | null | undefined) {
  const n = String(raw ?? '').replace(/[\\/\u0000-\u001f]/g, '').trim().slice(0, 150)
  return n || 'файл'
}

// Програми й скрипти клієнтам не надсилаємо: месенджери їх часто блокують, а з CRM-акаунта це виглядає як злам
const BLOCKED_EXT = /\.(exe|com|bat|cmd|scr|pif|msi|msp|dll|vbs|vbe|js|jse|wsf|wsh|hta|ps1|psm1|jar|apk|app|sh|lnk|reg|cpl|iso|img)$/i
export function blockedFileName(name: string) { return BLOCKED_EXT.test(name.trim().replace(/[.\s]+$/, '')) }

export function workerAuthorized(header: string | null) {
  const secret = process.env.CHAT_WORKER_SECRET
  if (!secret || secret.length < 16) return false
  const got = (header ?? '').replace(/^Bearer\s+/i, '')
  if (got.length !== secret.length) return false
  let diff = 0
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ secret.charCodeAt(i)
  return diff === 0
}

export function fileLabel(mime: string | null | undefined) {
  const m = mime ?? ''
  return m.startsWith('image/') ? '[фото]' : m.startsWith('video/') ? '[відео]' : m.startsWith('audio/') ? '[аудіо]' : '[файл]'
}

// ───────── «Прочитано» для кожного співробітника окремо ─────────
// Непрочитані вхідні за останні 60 днів: по розмовах (акаунт + співрозмовник) для конкретного співробітника
export async function unreadFor(userId: string) {
  const rows = await prisma.$queryRaw<{ accountId: string; peer: string; dealId: string | null; contactId: string | null; n: bigint; last: Date }[]>`
    SELECT m."accountId", m."peer", m."dealId", m."contactId", count(*) AS n, max(m."createdAt") AS last
    FROM "ChatMessage" m
    LEFT JOIN "ChatRead" r ON r."userId" = ${userId} AND r."accountId" = m."accountId" AND r."peer" = m."peer"
    WHERE m."direction" = 'in' AND m."readAt" IS NULL AND m."createdAt" > now() - interval '60 days' AND (r."readAt" IS NULL OR m."createdAt" > r."readAt")
      -- лічильники — лише розмови з лідами; особисті чати «Без ліда» їх не роздувають
      AND m."dealId" IS NOT NULL
    GROUP BY 1, 2, 3, 4`
  return rows.map(r => ({ accountId: r.accountId, peer: r.peer, dealId: r.dealId, contactId: r.contactId, count: Number(r.n), last: r.last }))
}

/** Непрочитані однієї угоди — для лічильника на вкладці, без перебору всієї скриньки. where — те саме, що бачить співробітник у переписці угоди (dealChatWhere). */
export async function unreadForDeal(userId: string, where: object) {
  const rows = await prisma.chatMessage.findMany({
    // readAt уже стоїть у відновленої старої переписки — вона не «нова»
    where: { AND: [where, { direction: 'in', readAt: null, createdAt: { gt: new Date(Date.now() - 60 * 86400_000) } }] },
    select: { accountId: true, peer: true, createdAt: true }, orderBy: { createdAt: 'desc' }, take: 500,
  })
  if (!rows.length) return 0
  const pairs = [...new Map(rows.map(r => [`${r.accountId}:${r.peer}`, { accountId: r.accountId, peer: r.peer }])).values()]
  const reads = await prisma.chatRead.findMany({ where: { userId, OR: pairs }, select: { accountId: true, peer: true, readAt: true } })
  const at = new Map(reads.map(r => [`${r.accountId}:${r.peer}`, r.readAt]))
  return rows.filter(r => { const t = at.get(`${r.accountId}:${r.peer}`); return !t || r.createdAt > t }).length
}

/** Непрочитані лише з тих розмов, які співробітник має право бачити. */
export async function unreadForAccess(access: Access) {
  if (access.isBot) return []
  const hidden = new Set(await hiddenAccountIds(access.userId))
  const rows = (await unreadFor(access.userId)).filter(r => !hidden.has(r.accountId))
  if (access.isAdmin) return rows
  const visible = await visibleDealIds(access, rows.map(r => r.dealId).filter((x): x is string => !!x))
  return rows.filter(r => !!r.dealId && visible!.has(r.dealId))
}

// Співробітник відкрив переписку угоди — усі її розмови для нього прочитані
export async function markRead(userId: string, threads: { accountId: string; peer: string }[]) {
  const seen = new Set<string>()
  for (const t of threads) {
    const k = `${t.accountId}:${t.peer}`
    if (seen.has(k)) continue
    seen.add(k)
    await prisma.chatRead.upsert({
      where: { userId_accountId_peer: { userId, accountId: t.accountId, peer: t.peer } },
      create: { userId, accountId: t.accountId, peer: t.peer }, update: { readAt: new Date() },
    }).catch(() => {})
  }
}
