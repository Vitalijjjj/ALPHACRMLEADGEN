import { db as prisma } from '@/lib/db'
import type { Access } from './adapter'
import { dealChatWhere } from './chat'
import { normPhone, normTelegram, normInstagram } from './contacts'
import { groupLabel } from './groups'

// З ким ведеться розмова в ліді. Людей може бути кілька:
//  • основний — контакти з картки ліда (телефон, Telegram; WhatsApp = телефон);
//  • люди, яких CRM розпізнала сама: у переписці угоди з'явився інший номер, нік Telegram чи нік Instagram
//    (наприклад, телефон у картці — однієї людини, а Telegram — іншої). Кожен такий співрозмовник — окрема розмова.
// Розмова з кожним окрема: свої повідомлення, свій адресат.

/** Лід як «угода» каркаса: лише його власні контакти (окремих Contact / DealContact у нас немає) */
export interface PeopleDeal { id: string; name: string; phone: string | null; telegram: string | null; instagram: string | null }
/** Адреси людини для відправки */
export interface PersonView { phone: string | null; telegram: string | null; whatsapp: string | null; instagram: string | null }
export interface Person {
  /** '' — основний; 'k:…' — співрозмовник, розпізнаний за номером чи ніком */
  id: string
  name: string
  /** номер / нік, за яким людину розпізнано (для підпису вкладки) */
  sub: string
  kind: 'primary' | 'peer' | 'group'
  /** повідомлення цієї розмови, які бачить співробітник */
  where: object
  /** та сама розмова без урахування прав — щоб знайти останнє повідомлення з конкретного акаунта */
  scope: object
  view: PersonView
  /** яким контактом позначати нові повідомлення */
  contactId: string | null
}

const phoneKey = (v: string | null | undefined) => { const p = normPhone(v); return p ? `p:${p.slice(-9)}` : '' }
const SPLIT_CHANNELS = ['telegram', 'whatsapp', 'instagram']

interface Thread { accountId: string; peer: string; channel: string; inKeys: Set<string>; outKeys: Set<string>; name: string }

export async function dealPeople(access: Access, deal: PeopleDeal): Promise<{ whereAll: object; list: Person[]; pick: (want: unknown) => Person | null }> {
  const whereAll = await dealChatWhere(access, deal.id)
  // Групи й теми — окремі вкладки (нижче); у визначенні людей за номером / ніком вони участі не беруть
  const notExtras: object[] = [{ isGroup: false }]
  const baseScope = { dealId: deal.id }

  // ── Розмови угоди за співрозмовниками: хто насправді по той бік (номер, нік) ──
  const rows = await prisma.chatMessage.findMany({
    where: { AND: [whereAll, ...notExtras, { channel: { in: SPLIT_CHANNELS } }] },
    distinct: ['accountId', 'peer', 'direction', 'peerUsername', 'peerPhone', 'peerName'],
    select: { accountId: true, peer: true, channel: true, direction: true, peerUsername: true, peerPhone: true, peerName: true },
    orderBy: { createdAt: 'asc' }, take: 400,
  })
  const raw = new Map<string, string>()   // ключ → значення для показу й відправки (повний номер, нік)
  const threads = new Map<string, Thread>()
  for (const r of rows) {
    const id = `${r.accountId}\n${r.peer}`
    const t = threads.get(id) ?? { accountId: r.accountId, peer: r.peer, channel: r.channel, inKeys: new Set<string>(), outKeys: new Set<string>(), name: '' }
    threads.set(id, t)
    const keys = r.direction === 'in' ? t.inKeys : t.outKeys
    const pk = phoneKey(r.peerPhone)
    if (pk) { keys.add(pk); raw.set(pk, normPhone(r.peerPhone)) }
    const nick = r.channel === 'instagram' ? normInstagram(r.peerUsername) : r.channel === 'telegram' ? normTelegram(r.peerUsername) : ''
    if (nick) { const k = `${r.channel === 'instagram' ? 'i' : 't'}:${nick.toLowerCase()}`; keys.add(k); raw.set(k, nick) }
    // Ім'я з месенджера (лише з вхідних: у вихідних воно взяте з картки). Однакове ім'я в різних месенджерах — та сама людина
    if (r.direction === 'in' && r.peerName?.trim()) { t.name = r.peerName.trim(); if (t.name.length >= 3) keys.add(`n:${t.name.toLowerCase()}`) }
  }
  const parent = new Map<string, string>()
  const find = (x: string): string => { const p = parent.get(x) ?? x; if (p === x) return x; const r = find(p); parent.set(x, r); return r }
  const union = (a: string, b: string) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(rb, ra) }
  const all = [...threads.values()]
  // Спершу розмови, де людина нам писала: її номер і нік відомі точно — від самого месенджера
  const strong = all.filter(t => t.inKeys.size > 0)
  for (const t of strong) { const [first, ...rest] = [...t.inKeys]; for (const k of rest) union(first, k) }
  const groupOf = new Map<Thread, string>()
  for (const t of strong) groupOf.set(t, find([...t.inKeys][0]))
  // Розмови, де писали лише ми: номер у них узято з картки, тому людину визначає лише «рідний» для месенджера контакт —
  // нік у Telegram та Instagram, номер у WhatsApp і Viber. Новий нік чи номер — нова людина, доки месенджер не покаже, що це той самий співрозмовник
  for (const t of all.filter(x => x.inKeys.size === 0 && x.outKeys.size > 0)) {
    const keys = [...t.outKeys]
    const native = keys.find(k => k.startsWith(t.channel === 'telegram' ? 't:' : t.channel === 'instagram' ? 'i:' : 'p:')) ?? keys[0]
    groupOf.set(t, find(native))
  }
  const groups = new Map<string, Thread[]>()
  for (const [t, g] of groupOf) { const r = find(g); groups.set(r, [...(groups.get(r) ?? []), t]) }

  const card = { phone: deal.phone, telegram: deal.telegram, whatsapp: deal.phone, instagram: deal.instagram }
  const cardKeys = { phone: phoneKey(card.phone), whatsapp: phoneKey(card.whatsapp), telegram: normTelegram(card.telegram) ? `t:${normTelegram(card.telegram).toLowerCase()}` : '', instagram: normInstagram(card.instagram) ? `i:${normInstagram(card.instagram).toLowerCase()}` : '' }
  // Основний — той, чий номер (далі Telegram, Instagram) стоїть у картці; інакше той, з ким розмова почалась раніше
  const roots = [...groups.keys()]
  const mainRoot = [cardKeys.phone, cardKeys.whatsapp, cardKeys.telegram, cardKeys.instagram].filter(Boolean).map(find).find(r => groups.has(r)) ?? roots[0] ?? null
  const others = roots.filter(r => r !== mainRoot)
  const threadOr = (ts: Thread[]) => ({ OR: ts.map(t => ({ accountId: t.accountId, peer: t.peer })) })
  const otherThreads = others.flatMap(r => groups.get(r)!)
  const notOthers = otherThreads.length ? [{ NOT: threadOr(otherThreads) }] : []
  // Контакт із картки, який належить іншій людині, основному не пропонуємо
  const mine = (k: string) => !k || !others.includes(find(k))

  const list: Person[] = [{
    id: '', kind: 'primary', name: deal.name, sub: '',
    where: notExtras.length || notOthers.length ? { AND: [whereAll, ...notExtras, ...notOthers] } : whereAll,
    scope: { AND: [baseScope, ...notExtras, ...notOthers] },
    view: others.length
      ? { phone: mine(cardKeys.phone) ? card.phone ?? null : null, telegram: mine(cardKeys.telegram) ? card.telegram ?? null : null, whatsapp: mine(cardKeys.whatsapp) ? card.whatsapp ?? null : null, instagram: mine(cardKeys.instagram) ? card.instagram ?? null : null }
      : card,
    contactId: null,
  }]
  for (const r of others) {
    const ts = groups.get(r)!
    // Вихідні розмови дають лише свій «рідний» контакт: решта в них — з картки й може належати іншій людині
    const keys = [...new Set(ts.flatMap(t => t.inKeys.size ? [...t.inKeys] : [...t.outKeys].filter(k => find(k) === r)))]
    const val = (p: string) => { const k = keys.find(x => x.startsWith(p)); return k ? raw.get(k) ?? null : null }
    const phone = val('p:'), tg = val('t:'), ig = val('i:')
    const sub = [tg && `@${tg}`, phone && `+${phone}`, ig && `Instagram @${ig}`].filter(Boolean).join(' · ')
    const idKey = keys.filter(k => !k.startsWith('n:')).sort()[0] ?? keys[0]
    list.push({
      id: `k:${idKey}`, kind: 'peer', name: [...ts].reverse().find(t => t.name)?.name || sub || 'Співрозмовник', sub,
      where: { AND: [whereAll, ...notExtras, threadOr(ts)] },
      scope: { AND: [baseScope, ...notExtras, threadOr(ts)] },
      view: { phone: phone ? `+${phone}` : null, telegram: tg, whatsapp: null, instagram: ig },
      contactId: null,
    })
  }
  // Прив'язані групи й теми групи: кожна — своя розмова, писати в неї можна лише з того акаунта, що в групі
  const groupRows = await prisma.chatMessage.findMany({
    where: { AND: [whereAll, { isGroup: true }] }, distinct: ['accountId', 'peer', 'topicId'],
    select: { accountId: true, peer: true, topicId: true, topicTitle: true, peerName: true }, orderBy: { createdAt: 'desc' }, take: 50,
  })
  for (const g of groupRows) {
    const scope = { accountId: g.accountId, peer: g.peer, isGroup: true, topicId: g.topicId }
    list.push({
      id: `g:${g.accountId}|${g.peer}|${g.topicId ?? ''}`, kind: 'group', name: groupLabel(g.peerName, g.topicTitle), sub: g.topicId ? 'Група · тема' : 'Група',
      where: { AND: [whereAll, scope] }, scope: { AND: [baseScope, scope] },
      view: { phone: null, telegram: null, whatsapp: null, instagram: null }, contactId: null,
    })
  }
  return {
    whereAll, list,
    pick: want => {
      const id = typeof want === 'string' ? want : ''
      if (!id) return list[0]
      return list.find(p => p.id === id) ?? null
    },
  }
}

/** Хто з людей угоди чекає відповіді: останнє повідомлення в розмові з ним — вхідне. */
export async function peopleStatus(list: Person[]) {
  return Promise.all(list.map(async p => {
    const last = await prisma.chatMessage.findFirst({ where: { AND: [p.where, { status: { notIn: ['failed', 'scheduled', 'preparing'] }, deletedAt: null }] }, orderBy: { createdAt: 'desc' }, select: { direction: true, reaction: true } })
    return { id: p.id, name: p.name, sub: p.sub, primary: p.kind === 'primary', kind: p.kind, waiting: last?.direction === 'in' && !last.reaction }
  }))
}
