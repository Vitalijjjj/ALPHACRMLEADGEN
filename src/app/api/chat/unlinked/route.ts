import { NextRequest, NextResponse } from 'next/server'
import { db as prisma } from '@/lib/db'
import { ensureChatSchema } from '@/lib/messenger/schema'
import { requireAccess } from '@/lib/messenger/adapter'
import { linkUnlinked, listUnlinked, purgeUnlinked, unlinkedMessages } from '@/lib/messenger/unlinked'

// «Без ліда» — особисті розмови акаунтів із «Зберігати всі особисті чати». ЛИШЕ власник (галочки «хто бачить акаунт» тут не діють).
// GET                          — перелік розмов
// GET ?accountId=…&peer=…[&topic=…] — переписка однієї розмови / групи / теми (лише читання)
// POST { action: 'link', accountId, peer, leadId, created?, scope?: 'group' | 'topic', topic? } — у картку ліда (вся історія)
// POST { action: 'purge', accountId }                       — видалити всі «Без ліда» акаунта (лише коли перемикач вимкнено)
async function owner() {
  const { access, error } = await requireAccess()
  if (error) return { error }
  if (!access.isAdmin || access.isBot) return { error: NextResponse.json({ error: 'Лише власник' }, { status: 403 }) }
  await ensureChatSchema()
  return { access }
}

export async function GET(req: NextRequest) {
  const g = await owner()
  if (g.error) return g.error
  const accountId = req.nextUrl.searchParams.get('accountId')
  const peer = req.nextUrl.searchParams.get('peer')
  const topic = req.nextUrl.searchParams.get('topic')
  if (accountId && peer) return NextResponse.json({ messages: (await unlinkedMessages(accountId, peer, peer.startsWith('-') ? topic ?? '' : undefined)).reverse() })
  return NextResponse.json({ threads: await listUnlinked() })
}

export async function POST(req: NextRequest) {
  const g = await owner()
  if (g.error) return g.error
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
  const accountId = typeof b.accountId === 'string' ? b.accountId : ''
  if (!accountId) return NextResponse.json({ error: 'accountId' }, { status: 400 })
  if (b.action === 'link') {
    if (typeof b.peer !== 'string' || typeof b.leadId !== 'string') return NextResponse.json({ error: 'peer, leadId' }, { status: 400 })
    const scope = b.scope === 'group' || b.scope === 'topic' ? b.scope : 'chat'
    const r = await linkUnlinked({ accountId, peer: b.peer, leadId: b.leadId, actor: g.access!.name, created: b.created === true, scope, topic: typeof b.topic === 'string' ? b.topic : '' })
    return r.ok ? NextResponse.json(r) : NextResponse.json({ error: r.error }, { status: r.status })
  }
  if (b.action === 'purge') {
    const acc = await prisma.chatAccount.findUnique({ where: { id: accountId }, select: { saveAll: true } })
    if (!acc) return NextResponse.json({ error: 'Акаунт не знайдено' }, { status: 404 })
    if (acc.saveAll) return NextResponse.json({ error: 'Спершу вимкніть «Зберігати всі особисті чати»' }, { status: 409 })
    return NextResponse.json({ ok: true, ...(await purgeUnlinked(accountId, g.access!.name)) })
  }
  return NextResponse.json({ error: 'action: link | purge' }, { status: 400 })
}
