// «Без ліда»: особисті розмови 1:1 акаунта з увімкненим «Зберігати всі особисті чати» (ChatAccount.saveAll).
// Ліда не створюють; бачить лише власник; «Створити лід» / «Прив'язати до ліда» переносять усю розмову в картку.
// У журнал змін — лише кількості, без вмісту.
import { db as prisma } from '@/lib/db'
import { writeAudit } from '@/lib/auditLogServer'

export const IMPORT_KEY = (accountId: string) => `chat.import.${accountId}`

export type ImportState = { state: 'running' | 'flood' | 'paused' | 'done' | 'error'; chats: number; total: number; messages: number; waitUntil?: string; gen: number; at: string }

export interface UnlinkedThread {
  accountId: string; account: string; channel: string; peer: string
  name: string | null; username: string | null; phone: string | null
  /** група / тема групи: topic '' — уся група без тем або «Загальна» */
  group: boolean; topic: string; topicTitle: string | null
  count: number; lastText: string; lastOut: boolean; lastAt: string
}

/** Усі розмови «Без ліда» (усіх акаунтів — і тих, де перемикач уже вимкнули: їх можна видалити). */
export async function listUnlinked(): Promise<UnlinkedThread[]> {
  const rows = await prisma.$queryRaw<{ accountId: string; channel: string; peer: string; peerName: string | null; peerUsername: string | null; peerPhone: string | null; isGroup: boolean; topic: string; topicTitle: string | null; senderName: string | null; direction: string; text: string; createdAt: Date; n: bigint }[]>`
    SELECT DISTINCT ON (m."accountId", m."peer", COALESCE(m."topicId", '')) m."accountId", m."channel", m."peer", m."peerName", m."peerUsername", m."peerPhone",
      m."isGroup", COALESCE(m."topicId", '') AS "topic", m."topicTitle", m."senderName", m."direction", left(m."text", 140) AS "text", m."createdAt",
      (SELECT count(*) FROM "ChatMessage" x WHERE x."accountId" = m."accountId" AND x."peer" = m."peer" AND COALESCE(x."topicId", '') = COALESCE(m."topicId", '') AND x."dealId" IS NULL) AS n
    FROM "ChatMessage" m
    WHERE m."dealId" IS NULL AND m."contactId" IS NULL AND m."deletedAt" IS NULL
    ORDER BY m."accountId", m."peer", COALESCE(m."topicId", ''), m."createdAt" DESC`
  if (!rows.length) return []
  // Ім'я / нік / номер — з будь-якого вхідного повідомлення розмови (у вихідних їх може не бути)
  const meta = await prisma.$queryRaw<{ accountId: string; peer: string; peerName: string | null; peerUsername: string | null; peerPhone: string | null }[]>`
    SELECT DISTINCT ON ("accountId", "peer") "accountId", "peer", "peerName", "peerUsername", "peerPhone"
    FROM "ChatMessage" WHERE "dealId" IS NULL AND "contactId" IS NULL AND NOT "isGroup" AND ("peerName" IS NOT NULL OR "peerUsername" IS NOT NULL OR "peerPhone" IS NOT NULL)
    ORDER BY "accountId", "peer", "createdAt" DESC`
  const accounts = await prisma.chatAccount.findMany({ select: { id: true, title: true } })
  return rows.map((r) => {
    const m = meta.find((x) => x.accountId === r.accountId && x.peer === r.peer)
    return {
      accountId: r.accountId, account: accounts.find((a) => a.id === r.accountId)?.title ?? '', channel: r.channel, peer: r.peer,
      name: r.isGroup ? r.peerName : m?.peerName ?? r.peerName, username: r.isGroup ? null : m?.peerUsername ?? r.peerUsername, phone: r.isGroup ? null : m?.peerPhone ?? r.peerPhone,
      group: r.isGroup, topic: r.topic, topicTitle: r.topicTitle,
      count: Number(r.n), lastText: r.isGroup && r.senderName && r.direction === 'in' ? `${r.senderName}: ${r.text}` : r.text, lastOut: r.direction === 'out', lastAt: r.createdAt.toISOString(),
    }
  }).sort((a, b) => b.lastAt.localeCompare(a.lastAt))
}

/** topic: undefined — особиста розмова; '' — уся група без тем / «Загальна»; інакше — тема */
const topicWhere = (topic?: string | null) => (topic === undefined || topic === null ? {} : { topicId: topic || null })

export async function unlinkedMessages(accountId: string, peer: string, topic?: string | null) {
  return prisma.chatMessage.findMany({
    where: { accountId, peer, dealId: null, contactId: null, deletedAt: null, ...topicWhere(topic) },
    orderBy: { createdAt: 'desc' }, take: 300,
    select: { id: true, direction: true, text: true, fileName: true, createdAt: true, senderName: true },
  })
}

/** Розмову «Без ліда» — у картку ліда: уся історія переходить туди, далі вона живе як звичайна розмова ліда. */
/**
 * scope: 'chat' — особиста розмова; 'group' — уся група (усі її теми, крім уже прив'язаних окремо); 'topic' — одна тема групи.
 * Для групи / теми прив'язка запам'ятовується: нові повідомлення одразу йдуть у картку ліда.
 */
export async function linkUnlinked(o: { accountId: string; peer: string; leadId: string; actor: string; created?: boolean; scope?: 'chat' | 'group' | 'topic'; topic?: string }) {
  const lead = await prisma.lead.findUnique({ where: { id: o.leadId }, select: { id: true, number: true } })
  if (!lead) return { ok: false as const, status: 404, error: 'Ліда не знайдено' }
  const scope = o.scope ?? 'chat'
  const isGroup = o.peer.startsWith('-')
  if ((scope === 'chat') === isGroup) return { ok: false as const, status: 400, error: isGroup ? 'Оберіть: уся група чи ця тема' : 'Це особиста розмова' }
  const where = { accountId: o.accountId, peer: o.peer, dealId: null, contactId: null, ...(scope === 'topic' ? { topicId: o.topic || null } : {}) }
  const n = await prisma.chatMessage.updateMany({ where, data: { dealId: lead.id } })
  if (isGroup) {
    const { setGroupLink } = await import('./groups')
    await setGroupLink(o.accountId, o.peer, scope === 'topic' ? (o.topic ?? '') : null, lead.id)
  } else if (!n.count) return { ok: false as const, status: 404, error: 'Розмову вже прив’язано або видалено' }
  const acc = await prisma.chatAccount.findUnique({ where: { id: o.accountId }, select: { channel: true } })
  const what = scope === 'group' ? 'Групу' : scope === 'topic' ? 'Тему групи' : 'Переписку'
  await prisma.activity.create({ data: { leadId: lead.id, type: 'NOTE', content: `${what} ${acc?.channel === 'whatsapp' ? 'WhatsApp' : 'Telegram'} прив’язано до ліда: ${n.count} повідомлень (з «Без ліда»)` } }).catch(() => {})
  await writeAudit({ actor: o.actor, action: 'link', entity: 'lead', entityId: lead.id, leadId: lead.id, summary: `${what} з «Без ліда» прив’язано${o.created ? ' до нового ліда' : ''} #${lead.number}: ${n.count} повідомлень` })
  return { ok: true as const, moved: n.count, leadId: lead.id }
}

/** Видалити всі розмови «Без ліда» одного акаунта (одна кнопка після вимкнення перемикача). Розмови лідів не чіпає. */
export async function purgeUnlinked(accountId: string, actor: string) {
  const r = await prisma.$transaction(async (tx) => {
    const msgs = await tx.chatMessage.findMany({ where: { accountId, dealId: null, contactId: null }, select: { peer: true, fileId: true } })
    const peers = [...new Set(msgs.map((m) => m.peer))]
    const fileIds = [...new Set(msgs.map((m) => m.fileId).filter((x): x is string => !!x))]
    const del = await tx.chatMessage.deleteMany({ where: { accountId, dealId: null, contactId: null } })
    let files = 0
    if (fileIds.length) files = await tx.$executeRaw`DELETE FROM "ChatFile" f WHERE f."id" = ANY(${fileIds}) AND NOT EXISTS (SELECT 1 FROM "ChatMessage" m WHERE m."fileId" = f."id")`
    // Позначки «прочитано» й фото — лише тих людей, з ким не лишилося жодної розмови
    let extra = 0
    if (peers.length) {
      extra += await tx.$executeRaw`DELETE FROM "ChatRead" r WHERE r."accountId" = ${accountId} AND r."peer" = ANY(${peers}) AND NOT EXISTS (SELECT 1 FROM "ChatMessage" m WHERE m."accountId" = r."accountId" AND m."peer" = r."peer")`
      extra += await tx.$executeRaw`DELETE FROM "ChatAvatar" a WHERE a."accountId" = ${accountId} AND a."peer" = ANY(${peers}) AND NOT EXISTS (SELECT 1 FROM "ChatMessage" m WHERE m."accountId" = a."accountId" AND m."peer" = a."peer")`
    }
    return { messages: del.count, chats: peers.length, files, extra }
  })
  // Наступне ввімкнення імпортує історію заново: нове покоління прогресу для сервісу
  const prev = await readImport(accountId)
  await writeImport(accountId, { state: 'paused', chats: 0, total: prev?.total ?? 0, messages: 0, gen: (prev?.gen ?? 0) + 1, at: new Date().toISOString() })
  await writeAudit({ actor, action: 'delete', entity: 'chat', entityId: accountId, summary: `Видалено переписку «Без ліда» акаунта месенджера: розмов ${r.chats}, повідомлень ${r.messages}, файлів ${r.files}` })
  return r
}

export async function readImport(accountId: string): Promise<ImportState | null> {
  const row = await prisma.chatSetting.findUnique({ where: { key: IMPORT_KEY(accountId) } })
  try { return row ? (JSON.parse(row.value) as ImportState) : null } catch { return null }
}
export async function writeImport(accountId: string, v: ImportState) {
  const value = JSON.stringify(v)
  await prisma.chatSetting.upsert({ where: { key: IMPORT_KEY(accountId) }, create: { key: IMPORT_KEY(accountId), value }, update: { value } })
}

/** Прогрес від сервісу (лише числа й стан) — у ChatSetting; покоління (gen) веде CRM. */
export async function saveImportReport(accountId: string, raw: unknown) {
  if (!raw || typeof raw !== 'object') return
  const x = raw as Record<string, unknown>
  const state = ['running', 'flood', 'paused', 'done', 'error'].includes(String(x.state)) ? (String(x.state) as ImportState['state']) : null
  if (!state) return
  const num = (v: unknown) => (Number.isFinite(Number(v)) ? Math.max(0, Math.round(Number(v))) : 0)
  const prev = await readImport(accountId)
  await writeImport(accountId, {
    state, chats: num(x.chats), total: num(x.total), messages: num(x.messages), gen: prev?.gen ?? 0, at: new Date().toISOString(),
    ...(typeof x.waitUntil === 'string' ? { waitUntil: x.waitUntil.slice(0, 40) } : {}),
  })
}
