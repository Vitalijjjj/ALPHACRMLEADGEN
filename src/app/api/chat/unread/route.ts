import { NextResponse } from 'next/server'
import { canPage } from '@/lib/access'
import { requireAccess } from '@/lib/messenger/adapter'
import { unreadForAccess } from '@/lib/messenger/chat'

// Лічильник непрочитаних: меню «Повідомлення» (усього) і картки в списку лідів (по угодах). Лише ті розмови, які співробітник бачить.
export async function GET() {
  const { access, error } = await requireAccess()
  if (error) return error
  if (access.isBot || (!access.isAdmin && !canPage(access.crm, 'messages'))) return NextResponse.json({ total: 0, deals: {} })
  const deals: Record<string, number> = {}
  let total = 0
  for (const r of await unreadForAccess(access)) {
    total += r.count
    if (r.dealId) deals[r.dealId] = (deals[r.dealId] ?? 0) + r.count
  }
  return NextResponse.json({ total, deals }, { headers: { 'Cache-Control': 'no-store' } })
}
