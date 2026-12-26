import { NextRequest, NextResponse } from 'next/server'
import { db as prisma } from '@/lib/db'
import { requireAccess, logAudit } from '@/lib/messenger/adapter'
import { canUseAccount, accountOwnersChanged } from '@/lib/messenger/chat'
import { OWNER_ID } from '@/lib/messenger/adapter'

type Params = { params: Promise<{ id: string }> }

// { input } — код із Telegram або пароль двоетапної перевірки; { title, userIds }; { action: 'reconnect' | 'logout' }
export async function PATCH(req: NextRequest, { params }: Params) {
  const { access, error } = await requireAccess({ admin: true })
  if (error) return error
  const { id } = await params
  const acc = await prisma.chatAccount.findUnique({ where: { id } })
  // Чужий особистий акаунт для адміністратора не існує
  if (!acc || acc.status === 'removed' || !canUseAccount(acc, access!.userId)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const b = await req.json().catch(() => ({}))
  const data: Record<string, unknown> = {}
  // Код / пароль: лише поки сервіс його чекає; забирається й стирається найближчим обміном (до 2 хв)
  if (typeof b.input === 'string' && b.input.trim() && ['code', 'password'].includes(acc.status)) Object.assign(data, { pairingInput: b.input.trim().slice(0, 200), pairingInputAt: new Date() })
  if (typeof b.title === 'string' && b.title.trim()) data.title = b.title.trim().slice(0, 60)
  if (Array.isArray(b.userIds)) {
    // Власник лишається серед позначених завжди: налаштування месенджерів відкриті лише йому
    const ids = [...new Set([OWNER_ID, ...b.userIds.map(String)])] as string[]
    data.userIds = JSON.stringify(ids)
  }
  if (b.action === 'reconnect') Object.assign(data, { status: 'pairing', error: null, pairingData: null, pairingInput: null, pairingInputAt: null, wantLogout: false })
  // Надіслати код входу Telegram ще раз (наступним способом: SMS або дзвінок)
  if (b.action === 'resend' && acc.status === 'code') Object.assign(data, { pairingInput: '__resend__', pairingInputAt: new Date() })
  // Telegram: увійти кодом замість QR
  if (b.action === 'usecode' && acc.channel === 'telegram' && acc.status === 'qr') Object.assign(data, { pairingInput: '__code__', pairingInputAt: new Date() })
  if (b.action === 'logout') Object.assign(data, { wantLogout: true })
  // «Зберігати всі особисті чати» — лише Telegram (повний імпорт історії вміє лише він); за замовчуванням вимкнено
  if (typeof b.saveAll === 'boolean') {
    if (acc.channel !== 'telegram') return NextResponse.json({ error: 'Лише для Telegram' }, { status: 400 })
    data.saveAll = b.saveAll
    // Без «усіх особистих» груп теж не збираємо
    if (!b.saveAll) data.saveGroups = false
  }
  // «Включно з групами і гілками» — лише Telegram і лише разом з «Зберігати всі особисті чати»; за замовчуванням вимкнено
  if (typeof b.saveGroups === 'boolean') {
    if (acc.channel !== 'telegram') return NextResponse.json({ error: 'Лише для Telegram' }, { status: 400 })
    const allOn = typeof b.saveAll === 'boolean' ? b.saveAll : acc.saveAll
    if (b.saveGroups && !allOn) return NextResponse.json({ error: 'Спершу увімкніть «Зберігати всі особисті чати»' }, { status: 400 })
    data.saveGroups = b.saveGroups
  }
  await prisma.chatAccount.update({ where: { id }, data })
  if ('userIds' in data) accountOwnersChanged()
  if (typeof data.saveGroups === 'boolean' && data.saveGroups !== acc.saveGroups) await logAudit(access!.userId, `Акаунт месенджера «${acc.title}»: «Включно з групами і гілками» ${data.saveGroups ? 'увімкнено' : 'вимкнено'}`)
  if (typeof b.saveAll === 'boolean' && b.saveAll !== acc.saveAll) await logAudit(access!.userId, `Акаунт месенджера «${acc.title}»: «Зберігати всі особисті чати» ${b.saveAll ? 'увімкнено' : 'вимкнено'}`)
  if (b.action && b.action !== 'resend' && b.action !== 'usecode') await logAudit(access!.userId, `Акаунт месенджера «${acc.title}»: ${b.action === 'logout' ? 'вихід' : 'перепідключення'}`)
  return NextResponse.json({ ok: true })
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  const { access, error } = await requireAccess({ admin: true })
  if (error) return error
  const { id } = await params
  const acc = await prisma.chatAccount.findUnique({ where: { id } })
  // Чужий особистий акаунт для адміністратора не існує
  if (!acc || acc.status === 'removed' || !canUseAccount(acc, access!.userId)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  // Спершу сервіс має вийти з акаунта; запис прибираємо, коли він уже вимкнений
  if (acc.status === 'ready' || acc.status === 'qr' || acc.status === 'code' || acc.status === 'password') {
    await prisma.chatAccount.update({ where: { id }, data: { wantLogout: true } })
    return NextResponse.json({ ok: true, pending: true })
  }
  // Сам запис лишається прихованим: переписка з клієнтами належить угодам і не має зникати разом з акаунтом
  await prisma.chatAccount.update({ where: { id }, data: { status: 'removed', wantLogout: false, pairingData: null, pairingInput: null, pairingInputAt: null, error: null } })
  // Те, що ще чекало відправки з цього акаунта, уже не піде — показуємо це в розмові, а не лишаємо «в черзі»
  await prisma.chatMessage.updateMany({ where: { accountId: id, status: { in: ['queued', 'scheduled', 'sending', 'preparing'] } }, data: { status: 'failed', error: 'Акаунт месенджера видалено — повідомлення не надіслано' } })
  await logAudit(access!.userId, `Видалено акаунт месенджера «${acc.title}»; переписку з клієнтами збережено`)
  return NextResponse.json({ ok: true })
}
