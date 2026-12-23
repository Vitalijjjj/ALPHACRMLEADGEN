import { NextRequest } from 'next/server'
import { db as prisma } from '@/lib/db'
import { requireAccess } from '@/lib/messenger/adapter'
import { canSeeDealChat, dealChatWhere } from '@/lib/messenger/chat'
import { avatarResponse } from '@/lib/messenger/avatar'
import { dealPeople } from '@/lib/messenger/people'

type Params = { params: Promise<{ id: string }> }

// Фото профілю клієнта з месенджера — за останньою розмовою угоди. ?contact= — фото конкретної людини угоди (її розмови)
export async function GET(req: NextRequest, { params }: Params) {
  const { access, error } = await requireAccess()
  if (error) return error
  const { id } = await params
  if (access!.isBot || !(await canSeeDealChat(access!, id))) return new Response(null, { status: 404 })
  // contact= (порожній) — основний контакт, коли в угоді кілька людей
  const who = req.nextUrl.searchParams.get('contact')
  let where: object
  if (who !== null) {
    const deal = await prisma.lead.findUnique({ where: { id }, select: { id: true, name: true, phone: true, telegram: true, instagram: true } })
    const person = deal ? (await dealPeople(access!, deal)).pick(who) : null
    if (!person) return new Response(null, { status: 404 })
    where = person.where
  } else {
    where = await dealChatWhere(access!, id)
  }
  const rows = await prisma.chatMessage.findMany({ where, orderBy: { createdAt: 'desc' }, take: 60, select: { accountId: true, peer: true } })
  const threads = [...new Map(rows.map(r => [`${r.accountId}:${r.peer}`, r])).values()]
  return avatarResponse(access!.userId, threads)
}
