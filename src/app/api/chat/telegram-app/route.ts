import { NextRequest, NextResponse } from 'next/server'
import { db as prisma } from '@/lib/db'
import { requireAccess, logAudit } from '@/lib/messenger/adapter'
import { TG_APP_KEY } from '@/lib/messenger/chat'
import { seal, open, secretBoxReady } from '@/lib/messenger/secret-box'

// Ключі застосунку Telegram (api_id / api_hash з my.telegram.org). Вводить власник; api_hash назад у браузер не віддається.
export async function GET() {
  const { error } = await requireAccess({ admin: true })
  if (error) return error
  const row = await prisma.chatSetting.findUnique({ where: { key: TG_APP_KEY } })
  let apiId: string | null = null
  try { const v = open(row?.value); apiId = v ? String(JSON.parse(v).apiId) : null } catch {}
  return NextResponse.json({ set: !!apiId, apiId })
}

export async function PUT(req: NextRequest) {
  const { access, error } = await requireAccess({ admin: true })
  if (error) return error
  const b = await req.json().catch(() => ({}))
  const apiId = String(b.apiId ?? '').trim()
  const apiHash = String(b.apiHash ?? '').trim().toLowerCase()
  if (!/^\d{4,12}$/.test(apiId)) return NextResponse.json({ error: 'api_id — це число, наприклад 12345678' }, { status: 400 })
  if (!/^[a-f0-9]{32}$/.test(apiHash)) return NextResponse.json({ error: 'api_hash — це 32 символи (цифри й літери a–f)' }, { status: 400 })
  if (!secretBoxReady()) return NextResponse.json({ error: 'На сервері CRM немає CHAT_SECRET_KEY — ключі не можна зберегти зашифрованими' }, { status: 500 })
  const value = seal(JSON.stringify({ apiId: Number(apiId), apiHash }))
  await prisma.chatSetting.upsert({ where: { key: TG_APP_KEY }, create: { key: TG_APP_KEY, value }, update: { value } })
  // Акаунти Telegram, які чекали на ключі, пробуємо підключити знову
  await prisma.chatAccount.updateMany({ where: { channel: 'telegram', status: 'error' }, data: { status: 'pairing', error: null } })
  await logAudit(access!.userId, 'Оновлено ключі застосунку Telegram для месенджерів')
  return NextResponse.json({ ok: true })
}
