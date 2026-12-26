import { NextRequest, NextResponse } from 'next/server'
import { db as prisma } from '@/lib/db'
import { requireAccess } from '@/lib/messenger/adapter'
import { visibleDealIds, hiddenAccountIds } from '@/lib/messenger/chat'

// Файл із переписки: бачить лише той, хто має доступ до угоди (або до будь-якої угоди цього контакту)
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { access, error } = await requireAccess()
  if (error) return error
  const { id } = await params
  // Один файл (наприклад, із шаблону) може бути в сотнях розмов — беремо всі угоди, а не перші-ліпші
  // Файли з переписки особистих акаунтів — лише тим, кого позначено в акаунті
  const hiddenAcc = await hiddenAccountIds(access!.userId)
  const msgs = await prisma.chatMessage.findMany({ where: { fileId: id, ...(hiddenAcc.length ? { accountId: { notIn: hiddenAcc } } : {}) }, select: { dealId: true, accountId: true, peer: true }, distinct: ['dealId', 'accountId', 'peer'] })
  if (!msgs.length) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  // Файл бачить той, хто бачить хоча б одну угоду, в переписці якої він є
  if (access!.isBot) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const visible = await visibleDealIds(access!, msgs.map(m => m.dealId).filter((x): x is string => !!x))
  const allowed = !visible || msgs.some(m => m.dealId && visible.has(m.dealId))
  if (!allowed) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const file = await prisma.chatFile.findUnique({ where: { id } })
  if (!file) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (!file.data) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  // Картинки й PDF відкриваються у вкладці, решта завантажується; активний вміст (HTML, SVG) — лише як завантаження
  // Тип порівнюємо цілком: рядок на кшталт «image/png, text/html» не має пройти як картинка
  const mime = file.mime.split(/[;,]/)[0].trim().toLowerCase()
  const inline = /^(image\/(png|jpeg|gif|webp)|application\/pdf|video\/(mp4|webm)|audio\/[a-z0-9.+-]+)$/.test(mime) && !req.nextUrl.searchParams.get('download')
  return new NextResponse(new Uint8Array(file.data), {
    headers: {
      'Content-Type': inline ? mime : 'application/octet-stream',
      'Content-Length': String(file.size),
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      'X-Content-Type-Options': 'nosniff',
      // навіть відкритий у вкладці файл не виконує скриптів від імені CRM
      'Content-Security-Policy': "sandbox; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'",
      'Cache-Control': 'private, max-age=3600',
    },
  })
}
