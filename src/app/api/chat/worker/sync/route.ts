import { linkedGroupChats } from '@/lib/messenger/groups'
import { NextRequest, NextResponse, after } from 'next/server'
import { db as prisma } from '@/lib/db'
import { ensureChatSchema } from '@/lib/messenger/schema'
import { takeWorkerQueries } from '@/lib/messenger/queue'
import { purgeChatMedia, purgeDue, takeMedia } from '@/lib/messenger/media'
import { ingestEvent, takeOutbox, takeEdits, takeReacts, takeDeletes, WORKER_CAPS_KEY, addAccountAlert, WORKER_SEEN_KEY, TG_APP_KEY, workerAuthorized, takePairingInputs, type WorkerEvent } from '@/lib/messenger/chat'
import { open } from '@/lib/messenger/secret-box'
import { saveImportReport } from '@/lib/messenger/unlinked'

// Обмін із сервісом месенджерів (messenger-kit/worker): він опитує цю адресу кожні 5 с з Bearer CHAT_WORKER_SECRET.
// Сервіс надсилає стан акаунтів і нові повідомлення, отримує команди підключення й чергу на відправку.
// Протокол — як у каркасі (не змінюємо). Відмінність одна: код / пароль входу віддаємо ОДИН раз і стираємо в тому самому запиті.

let seenWrittenAt = 0
let capsWritten: string | null = null
let tgAppCache: { at: number; value: { apiId: number; apiHash: string } | null } | null = null
const lastState = new Map<string, string>()

const STATUSES = ['pairing', 'code', 'password', 'qr', 'ready', 'error', 'disabled', 'new']

export async function POST(req: NextRequest) {
  if (!workerAuthorized(req.headers.get('authorization'))) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  await ensureChatSchema()
  const body = await req.json().catch(() => ({}))

  // 1. Стан акаунтів від сервісу
  for (const a of Array.isArray(body.accounts) ? body.accounts : []) {
    if (!a?.id || !STATUSES.includes(a.status)) continue
    const sig = JSON.stringify([a.status, a.pairingData ?? null, a.error ?? null, a.phone ?? null, !!a.loggedOut])
    const prev = lastState.get(String(a.id))
    const minute = Math.floor(Date.now() / 60_000)
    if (prev === `${minute}|${sig}`) continue
    lastState.set(String(a.id), `${minute}|${sig}`)
    // Працював — і перестав: попереджаємо власника
    if (['password', 'code', 'error', 'disabled'].includes(a.status) && !a.loggedOut) {
      const was = await prisma.chatAccount.findUnique({ where: { id: String(a.id) }, select: { id: true, title: true, channel: true, status: true, wantLogout: true } })
      if (was?.status === 'ready' && !was.wantLogout) await addAccountAlert(was, a.status, a.error ? String(a.error) : null).catch(() => {})
    }
    await prisma.chatAccount.updateMany({
      where: { id: String(a.id), status: { not: 'removed' } },
      data: {
        status: a.status, pairingData: a.pairingData ? String(a.pairingData).slice(0, 20000) : null, error: a.error ? String(a.error).slice(0, 500) : null, lastSeenAt: new Date(),
        ...(a.phone ? { phone: String(a.phone).slice(0, 40) } : {}),
        ...(a.loggedOut ? { wantLogout: false } : {}),
      },
    })
  }
  // Прогрес імпорту «усіх особистих чатів» (лише числа)
  for (const a of Array.isArray(body.accounts) ? body.accounts : []) if (a?.id && a.import) await saveImportReport(String(a.id), a.import).catch(() => {})

  if (Array.isArray(body.avatars) && body.avatars.length) await (await import('@/lib/messenger/avatar')).saveAvatars(body.avatars).catch(() => {})

  // 2. Нові повідомлення й статуси доставки
  const incoming = (Array.isArray(body.events) ? body.events : []).slice(0, 200) as WorkerEvent[]
  const known = new Set(incoming.length ? (await prisma.chatAccount.findMany({ select: { id: true } })).map(a => a.id) : [])
  const rejected: number[] = []
  for (let i = 0; i < incoming.length; i++) {
    const e = incoming[i]
    if (!e || !known.has(e.accountId)) continue
    // У журнал — лише код помилки, без тексту повідомлення й даних запиту
    await ingestEvent(e).catch(err => { console.error('chat ingest failed:', (err as { code?: string })?.code ?? (err as Error)?.name ?? 'error'); rejected.push(i) })
  }

  const caps = JSON.stringify(Array.isArray(body.caps) ? body.caps.filter((c: unknown) => typeof c === 'string').slice(0, 20) : [])
  if (caps !== capsWritten) {
    const row = await prisma.chatSetting.findUnique({ where: { key: WORKER_CAPS_KEY } })
    if (row?.value !== caps) await prisma.chatSetting.upsert({ where: { key: WORKER_CAPS_KEY }, create: { key: WORKER_CAPS_KEY, value: caps }, update: { value: caps } })
    capsWritten = caps
  }

  // «Сервіс на зв'язку» вважається 60 с — позначку досить оновлювати раз на 20 с
  if (Date.now() - seenWrittenAt > 20_000) {
    seenWrittenAt = Date.now()
    await prisma.chatSetting.upsert({ where: { key: WORKER_SEEN_KEY }, create: { key: WORKER_SEEN_KEY, value: new Date().toISOString() }, update: { value: new Date().toISOString() } })
  }

  // 3. Команди сервісу
  const [snap] = await prisma.$queryRaw<{ accounts: { id: string; channel: string; phone: string | null; status: string; wantLogout: boolean; saveAll: boolean; saveGroups: boolean; importGen: number }[]; queued: bigint; dq: bigint; edits: bigint; media: bigint; reacts: bigint; deletes: bigint }[]>`
    SELECT
      (SELECT coalesce(json_agg(json_build_object('id', a."id", 'channel', a."channel", 'phone', a."phone", 'status', a."status", 'wantLogout', a."wantLogout", 'saveAll', a."saveAll", 'saveGroups', a."saveAll" AND a."saveGroups",
        'importGen', coalesce((SELECT (s."value"::json->>'gen')::int FROM "ChatSetting" s WHERE s."key" = 'chat.import.' || a."id"), 0))), '[]'::json) FROM "ChatAccount" a WHERE a."status" <> 'removed') AS accounts,
      (SELECT count(*) FROM "ChatMessage" m WHERE m."status" = 'queued') AS queued,
      (SELECT count(*) FROM "ChatSetting" s WHERE s."key" LIKE 'chat.dq.%') AS dq,
      (SELECT count(*) FROM "ChatMessage" m WHERE m."editAskedAt" IS NOT NULL) AS edits,
      (SELECT count(*) FROM "ChatMessage" m WHERE m."mediaAskedAt" IS NOT NULL) AS media,
      (SELECT count(*) FROM "ChatMessage" m WHERE m."reactAskedAt" IS NOT NULL) AS reacts,
      (SELECT count(*) FROM "ChatMessage" m WHERE m."deleteAskedAt" IS NOT NULL) AS deletes`
  // Код / пароль входу: забираємо й стираємо одним запитом — у базі він після цього вже не лежить
  const inputs = await takePairingInputs()
  const accounts = snap.accounts.map(a => ({ ...a, pairingInput: inputs.get(a.id) ?? null }))
  let telegramApp: { apiId: number; apiHash: string } | null = null
  if (accounts.some(a => a.channel === 'telegram')) {
    if (!tgAppCache || Date.now() - tgAppCache.at > 60_000) {
      const row = await prisma.chatSetting.findUnique({ where: { key: TG_APP_KEY } })
      let value = null
      try { const v = open(row?.value); value = v ? JSON.parse(v) : null } catch {}
      tgAppCache = { at: Date.now(), value }
    }
    telegramApp = tgAppCache.value
  }
  const queries = await takeWorkerQueries(Number(snap.dq) > 0).catch(() => ({ avatarQueries: [], dealHistory: [] }))
  // Раз на добу прибираємо файли Telegram, старші за 7 днів (їх можна довантажити знову)
  try { after(async () => { if (await purgeDue()) await purgeChatMedia().catch(() => console.error('chat purge failed')) }) } catch { /* поза запитом Next (тести) */ }
  // Instagram вимкнено: ніків для старої переписки не віддаємо
  return NextResponse.json({
    accounts, outbox: await takeOutbox(Number(snap.queued) > 0, req.nextUrl.origin), edits: await takeEdits(Number(snap.edits) > 0), reacts: await takeReacts(Number(snap.reacts) > 0),
    deletes: await takeDeletes(Number(snap.deletes) > 0), media: await takeMedia(Number(snap.media) > 0), telegramApp, linkedChats: await linkedGroupChats(), ...queries, accepted: incoming.length, rejected,
    ...(body.wantIgNicks ? { igNicks: [] } : {}),
  }, { headers: { 'Cache-Control': 'no-store' } })
}
