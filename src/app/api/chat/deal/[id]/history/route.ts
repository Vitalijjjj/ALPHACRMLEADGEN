import { NextRequest, NextResponse } from 'next/server'
import { db as prisma } from '@/lib/db'
import { requireAccess } from '@/lib/messenger/adapter'
import { limited } from '@/lib/messenger/rate-limit'
import { canSeeDealChat, canUseAccount, workerOnline } from '@/lib/messenger/chat'
import { DEAL_HISTORY_PREFIX } from '@/lib/messenger/queue'
import { normPhone, normTelegram } from '@/lib/messenger/contacts'

// Позначка «для цієї угоди з цього акаунта історію вже шукали автоматично» — щоб не питати Telegram щоразу, коли відкривають угоду
const AUTO_PREFIX = 'chat.dqa.'

type Params = { params: Promise<{ id: string }> }

// «Підтягнути історію чату»: лід додали, а з цією людиною вже спілкувались у Telegram з нашого акаунта.
// CRM просить сервіс месенджерів дочитати цю розмову; нічого клієнту не надсилається.
export async function POST(req: NextRequest, { params }: Params) {
  const { access, error } = await requireAccess()
  if (error) return error
  if (access!.isBot) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const { id } = await params
  if (!(await canSeeDealChat(access!, id))) return NextResponse.json({ error: 'Переписку бачить лише відповідальний за угоду' }, { status: 403 })
  const body = await req.json().catch(() => ({}))
  // Автоматично при відкритті порожньої розмови: шукаємо стару переписку в усіх доступних акаунтах Telegram, один раз на угоду й акаунт
  if (body.auto === true) {
    const d = await prisma.lead.findUnique({ where: { id }, select: { phone: true, telegram: true } })
    if (!d) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const username = normTelegram(d.telegram) || null
    const phone = normPhone(d.phone) || null
    if ((!username && !phone) || !(await workerOnline())) return NextResponse.json({ asked: 0 })
    if (await prisma.chatMessage.count({ where: { dealId: id } })) return NextResponse.json({ asked: 0 })
    const all = (await prisma.chatAccount.findMany({ where: { status: 'ready', channel: 'telegram' }, orderBy: { createdAt: 'asc' }, select: { id: true, userIds: true } })).filter(a => canUseAccount(a, access!.userId))
    const done = new Set((await prisma.chatSetting.findMany({ where: { key: { in: all.map(a => `${AUTO_PREFIX}${a.id}.${id}`) } }, select: { key: true } })).map(r => r.key))
    const todo = all.filter(a => !done.has(`${AUTO_PREFIX}${a.id}.${id}`)).slice(0, 4)
    if (!todo.length || await limited(`dealhistauto:${access!.userId}`, 40, 3600_000)) return NextResponse.json({ asked: 0 })
    for (const a of todo) {
      const value = JSON.stringify({ accountId: a.id, dealId: id, username, phone, at: Date.now() })
      await prisma.chatSetting.upsert({ where: { key: `${DEAL_HISTORY_PREFIX}${a.id}.${id}` }, create: { key: `${DEAL_HISTORY_PREFIX}${a.id}.${id}`, value }, update: { value } })
      await prisma.chatSetting.upsert({ where: { key: `${AUTO_PREFIX}${a.id}.${id}` }, create: { key: `${AUTO_PREFIX}${a.id}.${id}`, value: String(Date.now()) }, update: {} })
    }
    return NextResponse.json({ asked: todo.length })
  }
  const account = await prisma.chatAccount.findUnique({ where: { id: String(body.accountId ?? '') }, select: { id: true, channel: true, status: true, userIds: true } })
  if (!account || account.status !== 'ready') return NextResponse.json({ error: 'Акаунт не підключено' }, { status: 400 })
  if (!canUseAccount(account, access!.userId)) return NextResponse.json({ error: 'Немає доступу до цього акаунта' }, { status: 403 })
  if (account.channel !== 'telegram') return NextResponse.json({ error: 'Історію можна підтягнути лише з Telegram' }, { status: 400 })
  const deal = await prisma.lead.findUnique({ where: { id }, select: { phone: true, telegram: true } })
  if (!deal) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const username = normTelegram(deal.telegram) || null
  const phone = normPhone(deal.phone) || null
  if (!username && !phone) return NextResponse.json({ error: 'У клієнта не вказано Telegram чи телефон' }, { status: 400 })
  if (!(await workerOnline())) return NextResponse.json({ error: 'Сервіс месенджерів зараз не на зв\'язку — спробуйте за хвилину' }, { status: 503 })
  if (await limited(`dealhist:${access!.userId}`, 20, 3600_000)) return NextResponse.json({ error: 'Забагато запитів за годину — спробуйте трохи згодом' }, { status: 429 })
  const key = `${DEAL_HISTORY_PREFIX}${account.id}.${id}`
  const value = JSON.stringify({ accountId: account.id, dealId: id, username, phone, at: Date.now() })
  await prisma.chatSetting.upsert({ where: { key }, create: { key, value }, update: { value } })
  return NextResponse.json({ ok: true })
}
