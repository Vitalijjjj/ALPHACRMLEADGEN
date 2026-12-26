import { NextRequest, NextResponse } from 'next/server'
import { db as prisma } from '@/lib/db'
import { workerAuthorized } from '@/lib/messenger/chat'
import { ensureChatSchema } from '@/lib/messenger/schema'

// Сервіс забирає файл, який менеджер прикріпив до повідомлення (лише з бази, до 4 МБ)
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!workerAuthorized(req.headers.get('authorization'))) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  await ensureChatSchema()
  const { id } = await params
  const file = await prisma.chatFile.findUnique({ where: { id } })
  if (!file?.data) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  return new NextResponse(new Uint8Array(file.data), { headers: { 'Content-Type': file.mime, 'Content-Length': String(file.size), 'Cache-Control': 'no-store' } })
}
