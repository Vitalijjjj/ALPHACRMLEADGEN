import { NextResponse, type NextRequest } from 'next/server'
import { canPage } from '@/lib/access'
import { db as prisma } from '@/lib/db'
import { requireAccess, dealScope } from '@/lib/messenger/adapter'
import { unreadForAccess, hiddenAccountIds } from '@/lib/messenger/chat'

// Сторінка «Повідомлення»: усі розмови з клієнтами одним списком. Співробітник бачить розмови лише своїх угод.
// ?limit=50 (сторінка; «Показати ще» просить більше), ?q= — пошук по всіх розмовах, не лише по завантажених
export async function GET(req?: NextRequest) {
  const { access, error } = await requireAccess()
  if (error) return error
  if (access.isBot) return NextResponse.json({ threads: [], total: 0 })
  // Сторінка «Повідомлення» — поки лише власник; іншим ролям її відкриває галочка «Повідомлення» в Доступах
  if (!access.isAdmin && !canPage(access.crm, 'messages')) return NextResponse.json({ error: 'Немає доступу' }, { status: 403 })
  const hidden = await hiddenAccountIds(access.userId)
  // Обмеження за угодами застосовуємо в базі, а не після вибірки: інакше свої розмови могли б не потрапити в перші N
  const mine = access.isAdmin ? null : (await prisma.lead.findMany({ where: dealScope(access), select: { id: true } })).map(d => d.id)
  // Останнє повідомлення кожної розмови (акаунт + співрозмовник)
  const last = (await prisma.$queryRaw<{ accountId: string; channel: string; peer: string; peerName: string | null; direction: string; text: string; fileName: string | null; dealId: string; createdAt: Date; reaction: string | null }[]>`
    SELECT DISTINCT ON (m."accountId", m."peer") m."accountId", m."channel", m."peer", m."peerName", m."direction", m."text", m."fileName", m."dealId", m."createdAt", m."reaction"
    FROM "ChatMessage" m
    WHERE m."dealId" IS NOT NULL AND m."status" NOT IN ('scheduled', 'failed', 'preparing')
      AND NOT (m."accountId" = ANY(${hidden}::text[])) AND (${mine === null} OR m."dealId" = ANY(${mine ?? []}::text[]))
    ORDER BY m."accountId", m."peer", m."createdAt" DESC`)
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, 1000)
  const sp = req?.nextUrl.searchParams
  const limit = Math.min(1000, Math.max(1, Number(sp?.get('limit')) || 50))
  const q = (sp?.get('q') ?? '').trim().toLowerCase().slice(0, 100)
  const [unread, deals, accounts] = await Promise.all([
    unreadForAccess(access),
    prisma.lead.findMany({ where: { id: { in: [...new Set(last.map(l => l.dealId))] } }, select: { id: true, name: true, projectName: true } }),
    prisma.chatAccount.findMany({ where: { id: { notIn: hidden } }, select: { id: true, title: true } }),
  ])
  const dealById = new Map(deals.map(d => [d.id, d]))
  const accById = new Map(accounts.map(a => [a.id, a]))
  const unreadBy = new Map(unread.map(u => [`${u.accountId}:${u.peer}`, u.count]))
  const all = last.flatMap(l => {
    const d = dealById.get(l.dealId)
    if (!d) return []
    return [{
      key: `${l.accountId}:${l.peer}`, dealId: d.id, dealName: d.projectName || d.name, client: d.name || l.peerName || 'Клієнт', manager: null,
      channel: l.channel, account: accById.get(l.accountId)?.title ?? '',
      lastText: l.text || (l.fileName ? `📎 ${l.fileName}` : ''), lastOut: l.direction === 'out', lastAt: l.createdAt.toISOString(),
      // Розмова світиться, доки останнє слово за клієнтом: відкрити її — ще не відповісти. Реакція теж відповідь
      unread: l.direction === 'in' && !l.reaction ? Math.max(1, unreadBy.get(`${l.accountId}:${l.peer}`) ?? 0) : 0,
    }]
  }).sort((a, b) => (Number(b.unread > 0) - Number(a.unread > 0)) || b.lastAt.localeCompare(a.lastAt))
  const found = q ? all.filter(t => `${t.client} ${t.dealName} ${t.lastText}`.toLowerCase().includes(q)) : all
  return NextResponse.json({ threads: found.slice(0, limit), total: found.length, unreadTotal: all.filter(t => t.unread > 0).length })
}
