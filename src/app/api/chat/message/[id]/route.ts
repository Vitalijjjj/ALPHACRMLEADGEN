import { NextRequest, NextResponse } from 'next/server'
import { db as prisma } from '@/lib/db'
import { requireAccess } from '@/lib/messenger/adapter'
import { canSeeDealChat, canSeeAccount, canEditSent, EDIT_CHANNELS, editWindowMs, editWindowLabel, workerOnline, editChannels, canDeleteSent, deleteBlockReason, deleteChannels } from '@/lib/messenger/chat'

// Скасувати відкладене повідомлення, поки воно не відправлене; прибрати невідправлене; видалити надіслане — у CRM і в месенджері клієнта
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { access, error } = await requireAccess()
  if (error) return error
  const { id } = await params
  const msg = await prisma.chatMessage.findUnique({ where: { id } })
  if (!msg || !(await canSeeAccount(access!.userId, msg.accountId))) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (msg.direction === 'out' && (msg.status === 'failed' || ['sent', 'delivered', 'read'].includes(msg.status))) {
    if (msg.dealId && !(await canSeeDealChat(access!, msg.dealId))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    if (msg.authorId && msg.authorId !== access!.userId && !access!.isFull) return NextResponse.json({ error: 'Видалити може автор або керівник' }, { status: 403 })
    // Не надіслане клієнт не отримував — просто прибираємо з розмови
    if (msg.status === 'failed') { await prisma.chatMessage.deleteMany({ where: { id, status: 'failed' } }); return NextResponse.json({ ok: true }) }
    if (msg.deletedAt) return NextResponse.json({ ok: true })
    if (msg.deleteAskedAt) return NextResponse.json({ error: 'Повідомлення вже видаляється' }, { status: 409 })
    if (!canDeleteSent(msg, access!)) return NextResponse.json({ error: deleteBlockReason(msg) }, { status: 400 })
    if (!(await deleteChannels()).includes(msg.channel)) return NextResponse.json({ error: 'Служба месенджерів ще не оновлена — видаляти надіслане в цьому каналі поки не можна' }, { status: 503 })
    if (!(await workerOnline())) return NextResponse.json({ error: 'Служба месенджерів зараз не на зв’язку — спробуйте за хвилину' }, { status: 503 })
    const asked = await prisma.chatMessage.updateMany({ where: { id, deleteAskedAt: null, deletedAt: null, status: { in: ['sent', 'delivered', 'read'] } }, data: { deleteAskedAt: new Date(), deletedById: access!.userId, error: null } })
    if (!asked.count) return NextResponse.json({ error: 'Повідомлення вже видаляється' }, { status: 409 })
    return NextResponse.json({ ok: true, pending: true })
  }
  if (msg.status !== 'scheduled') return NextResponse.json({ error: 'Повідомлення ще надсилається — видалити можна буде за хвилину' }, { status: 409 })
  if (msg.authorId !== access!.userId && !access!.isFull) return NextResponse.json({ error: 'Скасувати може автор або керівник' }, { status: 403 })
  if (msg.authorId !== access!.userId && msg.dealId && !(await canSeeDealChat(access!, msg.dealId))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const res = await prisma.chatMessage.deleteMany({ where: { id, status: 'scheduled' } })
  if (!res.count) return NextResponse.json({ error: 'Повідомлення вже відправлене' }, { status: 409 })
  return NextResponse.json({ ok: true })
}

// Змінити текст або час відкладеного повідомлення: { text?, sendAt? }.
// Уже надіслане автор може виправити, доки дозволяє месенджер (Telegram — 48 годин, WhatsApp — 15 хвилин): { text }
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { access, error } = await requireAccess()
  if (error) return error
  const { id } = await params
  const msg = await prisma.chatMessage.findUnique({ where: { id } })
  if (!msg || !(await canSeeAccount(access!.userId, msg.accountId))) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (msg.direction === 'out' && ['sent', 'delivered', 'read'].includes(msg.status)) {
    const b = await req.json().catch(() => ({}))
    const text = typeof b.text === 'string' ? b.text.trim().slice(0, 4000) : ''
    // Зберігали правку відкладеного, а воно вже пішло — надіслане мовчки не переписуємо
    if (typeof b.sendAt === 'string') return NextResponse.json({ error: 'Повідомлення вже відправлене' }, { status: 409 })
    if (msg.authorId !== access!.userId) return NextResponse.json({ error: 'Змінити надіслане може лише автор' }, { status: 403 })
    if (msg.dealId && !(await canSeeDealChat(access!, msg.dealId))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    if (!EDIT_CHANNELS.includes(msg.channel)) return NextResponse.json({ error: 'У цьому каналі надіслане повідомлення змінити не можна' }, { status: 400 })
    if (msg.fileId) return NextResponse.json({ error: 'Повідомлення з файлом змінити не можна' }, { status: 400 })
    if (msg.editAskedAt) return NextResponse.json({ error: 'Попередня правка ще застосовується' }, { status: 409 })
    if (Date.now() - msg.createdAt.getTime() >= editWindowMs(msg.channel)) return NextResponse.json({ error: `Змінити можна протягом ${editWindowLabel(msg.channel)} після відправки` }, { status: 409 })
    if (!canEditSent(msg, access!.userId)) return NextResponse.json({ error: 'Це повідомлення змінити не можна' }, { status: 400 })
    if (!text) return NextResponse.json({ error: 'Порожнє повідомлення' }, { status: 400 })
    if (text === msg.text) return NextResponse.json({ ok: true })
    if (!(await editChannels()).includes(msg.channel)) return NextResponse.json({ error: 'Служба месенджерів ще не оновлена — змінювати надіслане поки не можна' }, { status: 503 })
    if (!(await workerOnline())) return NextResponse.json({ error: 'Служба месенджерів зараз не на зв’язку — спробуйте за хвилину' }, { status: 503 })
    const res = await prisma.chatMessage.updateMany({ where: { id, editAskedAt: null, status: { in: ['sent', 'delivered', 'read'] } }, data: { editText: text, editAskedAt: new Date(), error: null } })
    if (!res.count) return NextResponse.json({ error: 'Попередня правка ще застосовується' }, { status: 409 })
    return NextResponse.json({ ok: true, pending: true })
  }
  if (msg.status !== 'scheduled') return NextResponse.json({ error: 'Повідомлення вже відправлене' }, { status: 409 })
  if (msg.authorId !== access!.userId && !access!.isFull) return NextResponse.json({ error: 'Змінити може автор або керівник' }, { status: 403 })
  if (msg.authorId !== access!.userId && msg.dealId && !(await canSeeDealChat(access!, msg.dealId))) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const b = await req.json().catch(() => ({}))
  const data: Record<string, unknown> = {}
  if (typeof b.text === 'string') {
    const text = b.text.trim().slice(0, 4000)
    if (!text && !msg.fileId) return NextResponse.json({ error: 'Порожнє повідомлення' }, { status: 400 })
    data.text = text
  }
  if (typeof b.sendAt === 'string') {
    const when = new Date(b.sendAt)
    if (isNaN(when.getTime()) || when.getTime() < Date.now() + 30_000) return NextResponse.json({ error: 'Час відправки має бути в майбутньому' }, { status: 400 })
    if (when.getTime() > Date.now() + 60 * 86400_000) return NextResponse.json({ error: 'Запланувати можна не далі ніж на 60 днів' }, { status: 400 })
    data.sendAt = when
  }
  const res = await prisma.chatMessage.updateMany({ where: { id, status: 'scheduled' }, data })
  if (!res.count) return NextResponse.json({ error: 'Повідомлення вже відправлене' }, { status: 409 })
  return NextResponse.json({ ok: true })
}
