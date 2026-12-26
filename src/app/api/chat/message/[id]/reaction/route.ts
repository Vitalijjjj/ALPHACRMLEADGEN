import { NextRequest, NextResponse } from 'next/server'
import { db as prisma } from '@/lib/db'
import { requireAccess } from '@/lib/messenger/adapter'
import { canSeeDealChat, canUseAccount, canReact, reactChannels, reactGoesOut, workerOnline, REACTIONS } from '@/lib/messenger/chat'

// Реакція на повідомлення клієнта: { emoji } — поставити або замінити, { emoji: '' } — зняти.
// Реакція вважається відповіддю: угода перестає світитись як «чекає реакції».
// У Telegram і WhatsApp її бачить клієнт; в інших каналах це позначка лише в CRM.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { access, error } = await requireAccess()
  if (error) return error
  const { id } = await params
  const b = await req.json().catch(() => ({}))
  const emoji = typeof b.emoji === 'string' ? b.emoji : ''
  if (emoji && !REACTIONS.includes(emoji)) return NextResponse.json({ error: 'Такої реакції немає' }, { status: 400 })
  const msg = await prisma.chatMessage.findUnique({ where: { id }, include: { account: { select: { status: true, userIds: true } } } })
  if (!msg || !canUseAccount(msg.account, access!.userId)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (!canReact(msg)) return NextResponse.json({ error: 'Реакцію можна поставити лише на повідомлення клієнта' }, { status: 400 })
  if (!(await canSeeDealChat(access!, msg.dealId!))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  if ((msg.reaction ?? '') === emoji) return NextResponse.json({ ok: true })
  // У месенджер реакція йде з того ж акаунта, на який писав клієнт, — тож лише якщо менеджер має право з нього писати.
  // Інакше (чи коли акаунт або служба не на зв'язку) реакція лишається позначкою в CRM.
  const goes = reactGoesOut(msg, await reactChannels()) && msg.account.status === 'ready' && canUseAccount(msg.account, access!.userId) && (await workerOnline())
  // Зняти реакцію в месенджері треба лише тоді, коли вона туди потрапила
  const wasOut = !!msg.reaction && !msg.reactError
  const ask = emoji ? goes : goes && wasOut
  await prisma.chatMessage.update({
    where: { id },
    data: {
      reaction: emoji || null, reactedAt: emoji ? new Date() : null, reactAskedAt: ask ? new Date() : null,
      reactError: emoji && !goes && reactGoesOut(msg, ['telegram', 'whatsapp']) ? 'Клієнт реакцію не побачить: акаунт або служба месенджерів зараз не на зв’язку' : null,
    },
  })
  return NextResponse.json({ ok: true, pending: ask })
}
