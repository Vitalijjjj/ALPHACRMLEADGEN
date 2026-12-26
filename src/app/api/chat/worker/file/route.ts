import { NextRequest, NextResponse } from 'next/server'
import { db as prisma } from '@/lib/db'
import { cleanFileName, MAX_FILE_BYTES, workerAuthorized } from '@/lib/messenger/chat'
import { ensureChatSchema } from '@/lib/messenger/schema'

// Сервіс передає файл, який надіслав клієнт. Тіло запиту — сам файл (до 4 МБ, лежить у базі); назва й акаунт — у заголовках.
// Великих файлів (сховище Vercel Blob) немає: такий запит відхиляється.
export async function POST(req: NextRequest) {
  if (!workerAuthorized(req.headers.get('authorization'))) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  await ensureChatSchema()
  if (req.headers.get('x-blob-path')) return NextResponse.json({ error: 'Файли понад 4 МБ CRM не приймає' }, { status: 413 })
  if (Number(req.headers.get('content-length') ?? 0) > MAX_FILE_BYTES) return NextResponse.json({ error: 'Файл завеликий: до 4 МБ' }, { status: 413 })
  const buf = Buffer.from(await req.arrayBuffer())
  if (!buf.length) return NextResponse.json({ error: 'Порожній файл' }, { status: 400 })
  if (buf.length > MAX_FILE_BYTES) return NextResponse.json({ error: 'Файл завеликий: до 4 МБ' }, { status: 413 })
  const name = cleanFileName(decodeURIComponent(req.headers.get('x-file-name') ?? ''))
  const mime = (req.headers.get('content-type') ?? 'application/octet-stream').split(';')[0].slice(0, 100)
  const accountId = req.headers.get('x-account-id')
  if (accountId && !(await prisma.chatAccount.count({ where: { id: accountId } }))) return NextResponse.json({ error: 'Невідомий акаунт' }, { status: 400 })
  const file = await prisma.chatFile.create({ data: { accountId, name, mime, size: buf.length, data: buf }, select: { id: true } })
  return NextResponse.json({ fileId: file.id, name, mime, size: buf.length }, { status: 201 })
}
