import { NextRequest, NextResponse } from 'next/server'
import { resolveThread, workerAuthorized, SERVICE_PEERS } from '@/lib/messenger/chat'
import { ensureChatSchema } from '@/lib/messenger/schema'

// Сервіс питає, чи є співрозмовник у CRM (лід із таким телефоном / ніком або розмова з картки), перш ніж завантажувати його файл
// чи стару переписку: особисте листування до CRM не передається взагалі.
export async function POST(req: NextRequest) {
  if (!workerAuthorized(req.headers.get('authorization'))) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  await ensureChatSchema()
  const b = await req.json().catch(() => ({}))
  if (!b.accountId || !b.peer) return NextResponse.json({ known: false })
  if (b.group || SERVICE_PEERS.has(String(b.peer))) return NextResponse.json({ known: false })
  const thread = await resolveThread(String(b.accountId), { peer: String(b.peer), username: b.username ?? null, phone: b.phone ?? null })
  if (!thread) return NextResponse.json({ known: false })
  return NextResponse.json({ known: true })
}
