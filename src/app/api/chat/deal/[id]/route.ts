import { mediaInfo } from '@/lib/messenger/media'
import { NextRequest, NextResponse } from 'next/server'
import { db as prisma } from '@/lib/db'
import { requireAccess, touchDeal, onManagerReply, userNames, type Access } from '@/lib/messenger/adapter'
import { NEW_CHATS_PER_DAY, newChatsToday } from '@/lib/messenger/send'
import { CHANNELS, awaitingReply, canUseAccount, workerOnline, cleanFileName, blockedFileName, MAX_FILE_BYTES, unreadForDeal, markRead, canSeeDealChat, dealChatWhere, canEditSent, editChannels, canDeleteSent, deleteChannels, workerCanMedia, canReact, reactChannels, reactGoesOut, hiddenAccountIds } from '@/lib/messenger/chat'
import { normPhone, normTelegram, normInstagram } from '@/lib/messenger/contacts'
import { shareUrl } from '@/lib/messenger/files'
import { limited } from '@/lib/messenger/rate-limit'
import { threadView, resolveReply } from '@/lib/messenger/thread'
import { dealPeople, peopleStatus, type PersonView } from '@/lib/messenger/people'

type Params = { params: Promise<{ id: string }> }

async function loadDeal(access: Access, id: string) {
  // «Угода» каркаса = наш лід; його контакти — поля самого ліда (WhatsApp = телефон)
  const deal = await prisma.lead.findUnique({ where: { id }, select: { id: true, name: true, phone: true, telegram: true, instagram: true } })
  if (!deal) return { error: NextResponse.json({ error: 'Not found' }, { status: 404 }) }
  if (!(await canSeeDealChat(access, id))) return { error: NextResponse.json({ error: 'Немає доступу до цього ліда' }, { status: 403 }) }
  return { deal }
}

// Куди писати клієнту в кожному каналі: нікнейм Telegram / номер телефону
function targets(v: PersonView) {
  const tg = normTelegram(v.telegram)
  const phone = normPhone(v.phone)
  const wa = normPhone(v.whatsapp) || phone
  const ig = normInstagram(v.instagram)
  return {
    telegram: tg ? { username: tg, phone: phone || null } : phone ? { username: null, phone } : null,
    whatsapp: wa ? { username: null, phone: wa } : null,
    instagram: ig ? { username: ig, phone: null as string | null } : null,
  }
}

// Переписка угоди: повідомлення всіх каналів + акаунти, з яких можна писати
export async function GET(req: NextRequest, { params }: Params) {
  const { access, error } = await requireAccess()
  if (error) return error
  const { id } = await params
  const { deal, error: e2 } = await loadDeal(access!, id)
  if (e2) return e2

  // Розмова ведеться з людиною, тому її видно в усіх угодах цього контакту
  // ?peek=1 — лише позначка непрочитаного по всій угоді
  if (req.nextUrl.searchParams.get('peek')) {
    const whereAll = await dealChatWhere(access!, id)
    // Позначка на вкладці тримається й після прочитання — доки клієнту не відповіли
    const [mine, waiting] = await Promise.all([
      access!.isBot ? 0 : unreadForDeal(access!.userId, whereAll),
      hiddenAccountIds(access!.userId).then(h => awaitingReply([id], h)).then(m => m.get(id)?.count ?? 0),
    ])
    return NextResponse.json({ unread: Math.max(mine, waiting) })
  }
  // З ким в угоді ведеться розмова: основний контакт, додаткові контакти й люди, розпізнані за новим номером чи ніком
  const crowd = await dealPeople(access!, deal!)
  // ?people=1 — лише перелік людей для вкладок чату
  if (req.nextUrl.searchParams.get('people')) return NextResponse.json({ people: crowd.list.length > 1 ? await peopleStatus(crowd.list) : [] })
  // Людини вже немає серед розмов угоди (контакт прибрали) — показуємо основного, панель чату це помітить за полем person
  const person = crowd.pick(req.nextUrl.searchParams.get('contact')) ?? crowd.list[0]
  // Сторінками по 50 (опитування кожні 4 с бере лише свіжі 50); ?before=<ISO> — попередні 50 для «Показати попередні»
  const limit = Math.min(300, Math.max(1, Number(req.nextUrl.searchParams.get('limit')) || 50))
  const beforeRaw = req.nextUrl.searchParams.get('before')
  const before = beforeRaw && !Number.isNaN(Date.parse(beforeRaw)) ? new Date(beforeRaw) : null
  // курсор (час, id): повідомлення з однаковою секундою на межі сторінки (Telegram дає час до секунди) не губляться й не дублюються
  const beforeId = req.nextUrl.searchParams.get('beforeId')?.slice(0, 64) || null
  const older = before && beforeId ? { OR: [{ createdAt: { lt: before } }, { createdAt: before, id: { lt: beforeId } }] } : before ? { createdAt: { lt: before } } : null
  const where = older ? { AND: [person.where, older] } : person.where
  const [page, accounts, online] = await Promise.all([
    prisma.chatMessage.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: limit + 1 }),
    prisma.chatAccount.findMany({ where: { status: 'ready' }, orderBy: { createdAt: 'asc' }, select: { id: true, channel: true, title: true, phone: true, userIds: true } }),
    workerOnline(),
  ])
  const hasMore = page.length > limit
  const messages = page.slice(0, limit)
  // Прочитано — лише для того, хто відкрив: відповідальний побачить розмову непрочитаною, доки не відкриє сам
  const authorIds = [...new Set(messages.map(m => m.authorId).filter(Boolean))] as string[]
  // Незалежні довідкові запити йдуть разом, а не один за одним (панель чату оновлюється кожні кілька секунд)
  const [, authors] = await Promise.all([
    markRead(access!.userId, messages.map(m => ({ accountId: m.accountId, peer: m.peer }))),
    authorIds.length ? userNames(authorIds) : [],
  ])
  const t = targets(person.view)
  const people = crowd.list.length > 1 ? await peopleStatus(crowd.list) : []
  const [canEdit, canDelete, canMedia, reactOut] = await Promise.all([editChannels(), deleteChannels(), workerCanMedia(), reactChannels()])
  const thread = threadView(messages, m => authors.find(a => a.id === m.authorId)?.name ?? null)
  // З якого акаунта писати: де вже йде розмова з клієнтом; якщо її ще немає — перший акаунт того месенджера, контакт якого є в картці
  const usable = accounts.filter(a => canUseAccount(a, access!.userId))
  const lastOk = messages.find(m => m.status !== 'failed' && usable.some(a => a.id === m.accountId))
  const reachable = (ch: string) => !!(t as Record<string, unknown>)[ch]
  const first = [...CHANNELS].map(ch => usable.find(a => a.channel === ch && reachable(ch))).find(Boolean)
  const recommended = lastOk?.accountId ?? first?.id ?? null
  return NextResponse.json({
    recommended, recommendedWhy: lastOk ? 'тут уже йде розмова з клієнтом' : recommended ? 'є контакт у картці' : null,
    workerOnline: online, hasMore,
    // Контакти угоди для перемикача «з ким розмова» (лише коли їх кілька) і той, чия розмова зараз відкрита
    people, person: person.id,
    vars: { name: person.name, manager: access!.name, service: '' },
    targets: { telegram: t.telegram ? (t.telegram.username ? `@${t.telegram.username}` : `+${t.telegram.phone}`) : null, whatsapp: t.whatsapp ? `+${t.whatsapp.phone}` : null },
    accounts: usable.filter(a => (CHANNELS as readonly string[]).includes(a.channel)).map(a => ({ id: a.id, channel: a.channel, title: a.title, phone: a.phone })),
    messages: messages.reverse().map(m => ({
      id: m.id, accountId: m.accountId, channel: m.channel, direction: m.direction, ...mediaInfo(m, canMedia), status: m.status, error: m.error,
      createdAt: (m.status === 'scheduled' && m.sendAt ? m.sendAt : m.createdAt).toISOString(), sendAt: m.sendAt?.toISOString() ?? null,
      canCancel: m.status === 'scheduled' && (m.authorId === access!.userId || access!.isFull),
      canEdit: !m.deletedAt && !m.deleteAskedAt && canEdit.includes(m.channel) && canEditSent(m, access!.userId),
      // Видалити: надіслане — разом із месенджером клієнта; не надіслане — лише з розмови в CRM
      canDelete: (canDelete.includes(m.channel) && canDeleteSent(m, access!)) || (m.direction === 'out' && m.status === 'failed' && (!m.authorId || m.authorId === access!.userId || access!.isFull)),
      deleted: !!m.deletedAt, deletePending: !!m.deleteAskedAt && !m.deletedAt, edited: !!m.editedAt, editPending: m.editAskedAt ? m.editText : null,
      // У групі біля кожного повідомлення — хто написав
      peerName: m.isGroup ? (m.senderName ?? 'учасник групи') : m.peerName, group: m.isGroup, author: authors.find(a => a.id === m.authorId)?.name ?? null,
      ...thread(m),
      // Реакція менеджера на повідомлення клієнта; reactSeen — чи побачить її клієнт (Telegram, WhatsApp), інакше це позначка лише в CRM
      reaction: m.reaction, reactPending: !!m.reactAskedAt, reactError: m.reactError, canReact: canReact(m), reactSeen: reactGoesOut(m, reactOut),
      // Туди, де месенджер не приймає сам файл, клієнт отримав посилання — менеджер може скопіювати його й надіслати ще раз
      file: m.fileId ? { id: m.fileId, name: m.fileName ?? 'файл', mime: m.fileMime ?? '', size: m.fileSize ?? 0,
        link: m.direction === 'out' && (m.channel === 'instagram' && !(/^image\/(jpeg|jpg|png|webp)$/.test(m.fileMime ?? '') && (m.fileSize ?? 0) <= 8 * 1024 * 1024)) ? shareUrl(m.fileId, req.nextUrl.origin) : null } : null,
    })),
  })
}

// { accountId, text } — надіслати клієнту з обраного акаунта
export async function POST(req: NextRequest, { params }: Params) {
  const { access, error } = await requireAccess()
  if (error) return error
  const { id } = await params
  const { deal, error: e2 } = await loadDeal(access!, id)
  if (e2) return e2
  // Повідомлення з файлом приходить як форма (multipart), без файла — як JSON
  let b: Record<string, unknown> = {}
  let upload: File | null = null
  if ((req.headers.get('content-type') ?? '').includes('multipart/form-data')) {
    const form = await req.formData().catch(() => null)
    if (!form) return NextResponse.json({ error: 'Файл завеликий: до 4 МБ' }, { status: 413 })
    b = { text: form.get('text'), accountId: form.get('accountId'), sendAt: form.get('sendAt'), replyTo: form.get('replyTo'), contactId: form.get('contactId') }
    const f = form.get('file')
    if (f instanceof File && f.size > 0) upload = f
  } else {
    b = await req.json().catch(() => ({}))
  }
  const text = String(b.text ?? '').trim()
  if (!text && !upload) return NextResponse.json({ error: 'Порожнє повідомлення' }, { status: 400 })
  if (upload && upload.size > MAX_FILE_BYTES) return NextResponse.json({ error: `Файл завеликий (${(upload.size / 1048576).toFixed(1)} МБ). Можна до 4 МБ` }, { status: 413 })
  if (text.length > 4000) return NextResponse.json({ error: 'Повідомлення задовге (до 4000 символів)' }, { status: 400 })
  if (upload && blockedFileName(upload.name)) return NextResponse.json({ error: 'Програми й скрипти (.exe, .js, .apk …) надсилати не можна — запакуйте в архів або дайте посилання' }, { status: 415 })
  // частота: 30 повідомлень за хвилину і 60 файлів за годину на менеджера — захист від зациклення й випадкових масових розсилок
  if (await limited(`send:${access!.userId}`, 30, 60_000)) return NextResponse.json({ error: 'Забагато повідомлень за хвилину — зачекайте трохи' }, { status: 429 })
  if (upload && (await limited(`upload:${access!.userId}`, 60, 3600_000))) return NextResponse.json({ error: 'Забагато файлів за годину — зачекайте трохи' }, { status: 429 })
  const account = await prisma.chatAccount.findUnique({ where: { id: String(b.accountId ?? '') } })
  if (!account || account.status !== 'ready' || !(CHANNELS as readonly string[]).includes(account.channel)) return NextResponse.json({ error: 'Акаунт не підключено' }, { status: 400 })
  if (!canUseAccount(account, access!.userId)) return NextResponse.json({ error: 'Немає доступу до цього акаунта' }, { status: 403 })

  // В угоді кілька людей — розмова лише з обраною (без вибору — з основним контактом)
  const person = (await dealPeople(access!, deal!)).pick(b.contactId)
  if (!person) return NextResponse.json({ error: 'Цієї людини вже немає серед розмов угоди — оновіть сторінку' }, { status: 400 })
  // Розмова з цією людиною з цього акаунта вже є — пишемо туди ж; інакше починаємо за нікнеймом / номером
  const last = await prisma.chatMessage.findFirst({ where: { AND: [{ accountId: account.id }, person.scope] }, orderBy: { createdAt: 'desc' } })
  const t = targets(person.view)[account.channel as 'telegram' | 'whatsapp']
  // Група / тема: відповідь іде лише в неї і лише з акаунта, який у цій групі
  if (person.kind === 'group' && !last) return NextResponse.json({ error: 'У цю групу можна писати лише з акаунта Telegram, у якому вона є — оберіть його в полі «Від кого»' }, { status: 400 })
  if (!last && !t) {
    return NextResponse.json({ error: account.channel === 'telegram' ? 'У ліда не вказано ні Telegram, ні телефону' : 'У ліда не вказано телефон (WhatsApp пишемо за номером)' }, { status: 400 })
  }
  // Перша розмова з людиною (адресата ще не знайдено) — не більше NEW_CHATS_PER_DAY на акаунт за добу: це не розсилка
  const prevOk = last && (!last.peer.startsWith('pending:') || !t)
  if (!prevOk && (await newChatsToday(account.id)) >= NEW_CHATS_PER_DAY) return NextResponse.json({ error: `З акаунта «${account.title}» за добу вже почато ${NEW_CHATS_PER_DAY} нових розмов — це межа, щоб месенджер не обмежив акаунт. Продовжте завтра` }, { status: 429 })
  const file = upload
    ? await prisma.chatFile.create({
        data: { accountId: account.id, name: cleanFileName(upload.name), mime: (upload.type || 'application/octet-stream').slice(0, 100), size: upload.size, data: Buffer.from(await upload.arrayBuffer()) },
        select: { id: true, name: true, mime: true, size: true },
      })
    : null
  // Відкладена відправка: повідомлення чекає свого часу зі статусом scheduled
  const rp = await resolveReply(b, account.id, last?.peer ?? null)
  if ('error' in rp && rp.error) return NextResponse.json({ error: rp.error }, { status: 400 })
  const when = typeof b.sendAt === 'string' && b.sendAt ? new Date(b.sendAt) : null
  const scheduled = !!when && !isNaN(when.getTime()) && when.getTime() > Date.now() + 30_000
  if (scheduled && when!.getTime() > Date.now() + 60 * 86400_000) return NextResponse.json({ error: 'Запланувати можна не далі ніж на 60 днів' }, { status: 400 })
  // Попереднє повідомлення ще не знайшло адресата (нік чи номер виявився хибним) — адресу беремо з картки заново, а не тягнемо помилку далі
  const prev = prevOk ? last : null
  const msg = await prisma.chatMessage.create({
    data: {
      sendAt: scheduled ? when : null,
      fileId: file?.id ?? null, fileName: file?.name ?? null, fileMime: file?.mime ?? null, fileSize: file?.size ?? null,
      accountId: account.id, channel: account.channel, direction: 'out', text, status: scheduled ? 'scheduled' : 'queued',
      peer: prev?.peer ?? `pending:${t!.username ?? t!.phone}`,
      peerUsername: prev ? prev.peerUsername : t?.username ?? null, peerPhone: prev ? prev.peerPhone : t?.phone ?? null,
      peerName: last?.peerName ?? person.name,
      dealId: id, contactId: person.contactId, authorId: access!.userId, readAt: new Date(), replyToExt: rp.replyToExt,
      ...(prev?.isGroup ? { isGroup: true, topicId: prev.topicId, topicTitle: prev.topicTitle } : {}),
    },
  })
  await touchDeal(id)
  if (!scheduled) await onManagerReply(id, access!.userId)
  // Написали на новий нік чи номер — це окрема людина зі своєю вкладкою: кажемо панелі чату, куди потрапило повідомлення
  let landed = person.id
  if (!prev) {
    const now = await dealPeople(access!, deal!)
    for (const p of now.list) if (await prisma.chatMessage.count({ where: { AND: [{ id: msg.id }, p.scope] } })) { landed = p.id; break }
  }
  return NextResponse.json({ id: msg.id, person: landed }, { status: 201 })
}
