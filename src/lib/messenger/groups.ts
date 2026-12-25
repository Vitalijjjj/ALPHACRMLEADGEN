// Групи й гілки (теми супергруп Telegram) акаунта з «Включно з групами і гілками» (ChatAccount.saveGroups, лише разом із saveAll).
// Розмова групи = (акаунт, група, тема): тема — окрема гілка; '' — уся група / звичайна група без тем / «Загальна» тема.
// Прив'язка до ліда — для всієї групи або для окремої теми. Вона пам'ятається (ChatSetting), тож нові повідомлення цієї
// групи / теми одразу лягають у картку ліда; прив'язана група читається й тоді, коли перемикачі вимкнуто.
import { db as prisma } from '@/lib/db'

const KEY_PREFIX = 'chat.glink.'
const key = (accountId: string, peer: string) => `${KEY_PREFIX}${accountId}|${peer}`

/** all — лід усієї групи; topics — лід окремої теми (має перевагу) */
export type GroupLink = { all?: string; topics?: Record<string, string> }

export async function readGroupLink(accountId: string, peer: string): Promise<GroupLink | null> {
  const row = await prisma.chatSetting.findUnique({ where: { key: key(accountId, peer) } })
  try { return row ? (JSON.parse(row.value) as GroupLink) : null } catch { return null }
}

async function writeGroupLink(accountId: string, peer: string, v: GroupLink) {
  const value = JSON.stringify(v)
  await prisma.chatSetting.upsert({ where: { key: key(accountId, peer) }, create: { key: key(accountId, peer), value }, update: { value } })
}

/** Лід, якому належить повідомлення групи / теми (null — «Без ліда») */
export async function groupDealFor(accountId: string, peer: string, topicId: string): Promise<string | null> {
  const l = await readGroupLink(accountId, peer)
  return (topicId && l?.topics?.[topicId]) || l?.all || null
}

/** Запам'ятати прив'язку: topicId === null — уся група (теми, прив'язані окремо, лишаються за своїми лідами) */
export async function setGroupLink(accountId: string, peer: string, topicId: string | null, leadId: string) {
  const l = (await readGroupLink(accountId, peer)) ?? {}
  if (topicId === null) l.all = leadId
  else l.topics = { ...(l.topics ?? {}), [topicId]: leadId }
  await writeGroupLink(accountId, peer, l)
}

/** Групи, які сервіс має слухати незалежно від перемикачів: прив'язані до лідів */
export async function linkedGroupChats(): Promise<{ accountId: string; peer: string }[]> {
  const rows = await prisma.chatSetting.findMany({ where: { key: { startsWith: KEY_PREFIX } }, select: { key: true } })
  return rows.map((r) => { const [accountId, peer] = r.key.slice(KEY_PREFIX.length).split('|'); return { accountId, peer } }).filter((x) => x.accountId && x.peer)
}

/** Підпис розмови групи: «Назва групи · тема» */
export const groupLabel = (title: string | null, topicTitle: string | null) => [title || 'Група', topicTitle].filter(Boolean).join(' · ')
