import { NextResponse } from 'next/server'
import { requireAccess, listChatUsers } from '@/lib/messenger/adapter'

// Хто увійшов; адміністратору — ще й перелік співробітників для галочок «Хто може писати»
export async function GET() {
  const { access, error } = await requireAccess()
  if (error) return error
  const users = access.isAdmin ? await listChatUsers() : []
  return NextResponse.json({ me: { id: access.userId, name: access.name, isAdmin: access.isAdmin }, users })
}
