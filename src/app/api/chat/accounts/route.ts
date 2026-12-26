import { NextRequest, NextResponse } from 'next/server'
import { db as prisma } from '@/lib/db'
import { requireAccess, logAudit } from '@/lib/messenger/adapter'
import { CHANNELS, workerOnline, canUseAccount, accountOwnersChanged, wipeStalePairingInputs } from '@/lib/messenger/chat'
import { OWNER_ID } from '@/lib/messenger/adapter'
import { readImport } from '@/lib/messenger/unlinked'

// Підключені акаунти месенджерів (керує лише власник)
export async function GET() {
  const { access, error } = await requireAccess({ admin: true })
  if (error) return error
  await wipeStalePairingInputs()
  // Особисті акаунти (з галочками «хто може писати») видно лише позначеним людям — навіть у налаштуваннях
  const accounts = (await prisma.chatAccount.findMany({
    where: { status: { not: 'removed' } },
    orderBy: { createdAt: 'asc' },
    select: { id: true, channel: true, title: true, phone: true, status: true, pairingData: true, error: true, userIds: true, lastSeenAt: true, pairingInput: true, saveAll: true, saveGroups: true },
  })).filter(a => canUseAccount(a, access!.userId))
  return NextResponse.json({
    workerOnline: await workerOnline(),
    secretSet: (process.env.CHAT_WORKER_SECRET ?? '').length >= 16,
    // Сам код / пароль у браузер не віддаємо ніколи — лише позначку «чекає сервіс»
    accounts: await Promise.all(accounts.map(async ({ pairingInput, ...a }) => ({
      ...a, inputPending: !!pairingInput,
      // «Без ліда»: прогрес імпорту (лише числа) і скільки вже збережено
      import: await readImport(a.id),
      unlinked: await prisma.chatMessage.count({ where: { accountId: a.id, dealId: null, contactId: null } }),
    }))),
  })
}

export async function POST(req: NextRequest) {
  const { access, error } = await requireAccess({ admin: true })
  if (error) return error
  const b = await req.json().catch(() => ({}))
  if (!CHANNELS.includes(b.channel)) return NextResponse.json({ error: 'Оберіть Telegram або WhatsApp' }, { status: 400 })
  const title = String(b.title ?? '').trim()
  if (!title) return NextResponse.json({ error: 'Вкажіть назву акаунта' }, { status: 400 })
  const phone = b.channel === 'instagram' ? String(b.phone ?? '').trim() : String(b.phone ?? '').replace(/[^\d+]/g, '')
  // Для Instagram у полі «phone» зберігається логін акаунта (нік без @)
  if (b.channel === 'instagram' && !/^@?[A-Za-z0-9._]{1,30}$/.test(phone)) return NextResponse.json({ error: 'Вкажіть нік акаунта Instagram (латиницею, без пробілів)' }, { status: 400 })
  if (b.channel === 'telegram' && phone.replace(/\D/g, '').length < 9) return NextResponse.json({ error: 'Для Telegram потрібен номер телефону акаунта у форматі +код країни…' }, { status: 400 })
  // За замовчуванням акаунт бачить лише власник. Інших людей власник додає галочками; сам власник лишається завжди — інакше акаунтом ніхто не керуватиме
  const owners = [...new Set([OWNER_ID, ...(Array.isArray(b.userIds) ? b.userIds : []).map(String)])] as string[]
  const acc = await prisma.chatAccount.create({
    data: { channel: b.channel, title, phone: (b.channel === 'instagram' ? phone.replace(/^@/, '').toLowerCase() : phone) || null, status: 'pairing', userIds: JSON.stringify(owners) },
  })
  accountOwnersChanged()
  await logAudit(access!.userId, `Додано акаунт месенджера «${title}» (${b.channel})`)
  return NextResponse.json({ id: acc.id }, { status: 201 })
}
