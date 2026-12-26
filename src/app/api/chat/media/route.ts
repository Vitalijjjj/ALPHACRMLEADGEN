import { NextRequest, NextResponse } from 'next/server'
import { db as prisma } from '@/lib/db'
import { requireAccess } from '@/lib/messenger/adapter'
import { visibleDealIds, hiddenAccountIds, workerCanMedia, workerOnline } from '@/lib/messenger/chat'
import { mediaInfo } from '@/lib/messenger/media'

// Довантажити вкладення з месенджера: { ids: [id повідомлень] }. Сервіс месенджерів забере чергу і покладе файли в переписку.
export async function POST(req: NextRequest) {
  const { access, error } = await requireAccess()
  if (error) return error
  if (access!.isBot) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const b = await req.json().catch(() => ({}))
  const ids = [...new Set((Array.isArray(b.ids) ? b.ids : []).filter((x: unknown): x is string => typeof x === 'string'))].slice(0, 40) as string[]
  if (!ids.length) return NextResponse.json({ error: 'Не вказано повідомлення' }, { status: 400 })
  if (!(await workerCanMedia())) return NextResponse.json({ error: 'Сервіс месенджерів ще не вміє довантажувати файли' }, { status: 409 })
  if (!(await workerOnline())) return NextResponse.json({ error: 'Сервіс месенджерів зараз не на зв\'язку — спробуйте за хвилину' }, { status: 503 })
  const hiddenAcc = await hiddenAccountIds(access!.userId)
  const msgs = await prisma.chatMessage.findMany({ where: { id: { in: ids }, ...(hiddenAcc.length ? { accountId: { notIn: hiddenAcc } } : {}) } })
  // Доступ — як до самої переписки: угода, яку бачить співробітник
  const visible = await visibleDealIds(access!, msgs.map(m => m.dealId).filter((x): x is string => !!x))
  const ok = msgs.filter(m => (m.dealId ? !visible || visible.has(m.dealId) : access!.isAdmin))
    .filter(m => { const s = mediaInfo(m, true).media?.state; return s === 'ask' || s === 'error' || s === 'gone' })
  if (!ok.length) return NextResponse.json({ error: 'Ці файли завантажити не можна' }, { status: 400 })
  // Ставимо в чергу з кроком у часі, щоб сервіс брав їх у тому порядку, в якому вони йдуть у переписці
  const now = Date.now()
  await prisma.$transaction(ok.map((m, i) => prisma.chatMessage.update({ where: { id: m.id }, data: { mediaAskedAt: new Date(now + i), mediaError: null } })))
  return NextResponse.json({ asked: ok.length })
}
