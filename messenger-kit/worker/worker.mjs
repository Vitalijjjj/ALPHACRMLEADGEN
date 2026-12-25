// Сервіс месенджерів для CRM.
// Тримає вхід в акаунти Telegram і WhatsApp (код Instagram лишився, але в CRM канал вимкнено; третій канал із каркаса прибрано)
// і кожні 5 секунд обмінюється з CRM:
// надсилає нові повідомлення та стан акаунтів, отримує команди підключення й чергу на відправку.
// Вхідних портів не відкриває: усі з'єднання йдуть від сервісу назовні.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'
import bigInt from 'big-integer'
import pino from 'pino'
import QRCode from 'qrcode'
import { TelegramClient, Api } from 'telegram'
import { StringSession } from 'telegram/sessions/index.js'
import { NewMessage, Raw } from 'telegram/events/index.js'
import { CustomFile } from 'telegram/client/uploads.js'
import * as baileys from '@whiskeysockets/baileys'
import { spawn } from 'node:child_process'
import readline from 'node:readline'

const makeWASocket = baileys.default?.default ?? baileys.default ?? baileys.makeWASocket
const { useMultiFileAuthState: multiFileAuthState, DisconnectReason, fetchLatestBaileysVersion, downloadMediaMessage } = baileys

const HERE = path.dirname(fileURLToPath(import.meta.url))

// .env поруч із програмою (без сторонніх бібліотек)
const envFile = path.join(HERE, '.env')
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
}

const CRM_URL = (process.env.CRM_URL ?? '').replace(/\/$/, '')
const SECRET = process.env.CHAT_WORKER_SECRET ?? ''
// Назва, яку власник акаунта побачить у «Пристроях» Telegram і WhatsApp
const APP_NAME = process.env.APP_NAME || 'My CRM'
// Ключі застосунку Telegram: з .env або з CRM (Налаштування → Месенджери)
let TG_API_ID = Number(process.env.TG_API_ID ?? 0)
let TG_API_HASH = process.env.TG_API_HASH ?? ''
const DATA = path.resolve(HERE, process.env.DATA_DIR ?? 'data')
// Пауза між опитуваннями CRM, коли нічого не відбувається. Кожне опитування — запит до бази CRM, тому не частіше ніж раз на 5 с
const POLL_MS = Math.max(1500, Number(process.env.POLL_MS ?? 5000))

if (!CRM_URL || SECRET.length < 16) {
  console.error('Заповніть CRM_URL і CHAT_WORKER_SECRET (щонайменше 16 символів) у файлі .env — див. README.md')
  process.exit(1)
}
fs.mkdirSync(DATA, { recursive: true, mode: 0o700 })
// Тека з ключами входу — лише для власника процесу, навіть якщо її колись створили з іншими правами
try { fs.chmodSync(DATA, 0o700) } catch {}
// Один екземпляр: два сервіси з тими самими сеансами Telegram / WhatsApp викидали б один одного й дублювали відправку
const PIDFILE = path.join(DATA, 'worker.pid')
try {
  const old = Number(fs.readFileSync(PIDFILE, 'utf8'))
  if (old && old !== process.pid) { try { process.kill(old, 0); console.error(`Сервіс месенджерів уже працює (pid ${old}) — другий екземпляр не запускаю`); process.exit(1) } catch {} }
} catch {}
fs.writeFileSync(PIDFILE, String(process.pid), { mode: 0o600 })
process.on('exit', () => { try { if (Number(fs.readFileSync(PIDFILE, 'utf8')) === process.pid) fs.rmSync(PIDFILE) } catch {} })

// Журнал: ніколи не пишемо сюди секрети, рядки сеансів, коди / паролі входу, заголовки Authorization чи тексти повідомлень
const log = (...a) => console.log(new Date().toISOString().slice(0, 19).replace('T', ' '), ...a)
const sleep = ms => new Promise(r => setTimeout(r, ms))

/** @type {Map<string, any>} */
const runners = new Map()
let events = []

function pushEvent(e) { events.push(e); if (events.length > 2000) events = events.slice(-2000) }

// Стара переписка Instagram: у CRM ідуть лише розмови з людьми, чий нік є в угодах чи контактах (перелік дає CRM) —
// особисте листування акаунта туди не потрапляє, а база не перевіряє тисячі чужих повідомлень
let historyHold = []
let igNicks = null
let igNicksAt = 0
let igNicksAsked = 0
function pushHistory(e) { historyHold.push(e); if (historyHold.length > 30000) historyHold = historyHold.slice(-30000) }
// Розмови, для яких у CRM ще немає угоди з таким ніком, чекають на диску сервера (у CRM не йдуть):
// щойно нік з'явиться в картці угоди чи контакту — переписка сама ляже в цю картку, без нових запитів до Instagram
const PARKED = path.join(DATA, 'ig-history-parked.jsonl')
let parked = []
let parkedIds = new Set()
let parkedCheckAt = 0
const parkKey = e => `${e.accountId}|${e.externalId}`
function saveParked() {
  try { fs.writeFileSync(PARKED + '.tmp', parked.map(e => JSON.stringify(e)).join('\n') + (parked.length ? '\n' : ''), { mode: 0o600 }); fs.renameSync(PARKED + '.tmp', PARKED) } catch (e) { log('не вдалося зберегти відкладену переписку:', e?.message ?? e) }
}
function loadParked() {
  try { parked = fs.readFileSync(PARKED, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) } catch { parked = [] }
  parkedIds = new Set(parked.map(parkKey))
}
function dropParked(accountId) {
  const n = parked.length
  parked = parked.filter(e => e.accountId !== accountId)
  if (parked.length !== n) { parkedIds = new Set(parked.map(parkKey)); saveParked() }
}
function releaseHistory(all = false) {
  const known = e => all || igNicks.has(String(e.peerUsername ?? '').toLowerCase())
  let changed = false
  if (historyHold.length) {
    const keep = historyHold.filter(known)
    for (const e of historyHold) if (!known(e) && !parkedIds.has(parkKey(e))) { parked.push(e); parkedIds.add(parkKey(e)); changed = true }
    log(`стара переписка Instagram: прочитано ${historyHold.length}, до угод і контактів належить ${keep.length}`)
    historyHold = []
    for (const e of keep) events.push(e)
  }
  // У картках з'явились нові ніки — відкладені розмови з цими людьми йдуть у CRM
  const found = parked.filter(known)
  if (found.length) {
    parked = parked.filter(e => !known(e)); parkedIds = new Set(parked.map(parkKey)); changed = true
    for (const e of found) events.push(e)
    log(`стара переписка Instagram: для нових ніків у CRM знайдено відкладених повідомлень: ${found.length}`)
  }
  if (parked.length > 40000) { parked = parked.slice(-40000); parkedIds = new Set(parked.map(parkKey)); changed = true }
  if (changed) saveParked()
}

// Дзвінок у месенджері лягає в розмову окремим рядком — так його видно і в картці угоди, і в сповіщеннях
const callDur = s => (s >= 60 ? `${Math.floor(s / 60)} хв ${s % 60} с` : `${s} с`)
function callText({ out, status, durationSec, video, app }) {
  const icon = video ? '📹' : '📞'
  const kind = video ? 'відеодзвінок' : 'дзвінок'
  if (status === 'answered') return `${icon} ${out ? 'Вихідний' : 'Вхідний'} ${kind} у ${app} · розмова ${callDur(durationSec)}`
  if (out) return `${icon} Вихідний ${kind} у ${app} · ${status === 'busy' ? 'клієнт відхилив' : 'клієнт не відповів'}`
  if (status === 'busy') return `${icon} Вхідний ${kind} у ${app} · відхилено`
  if (status === 'missed') return `${icon} Пропущений ${kind} у ${app}`
  return `${icon} Вхідний ${kind} у ${app}`
}

// Групові чати, які CRM дозволила слухати (поле linkedChats у відповіді sync). Порожньо — групи ігноруються. Ключ — «акаунт:чат»
let linked = new Set()
const isLinked = (accountId, peer) => linked.has(`${accountId}:${peer}`)
// Фото профілів, які попросила CRM: віддаємо їй наступним зверненням
let avatarResults = []

// ───────── Файли ─────────
const MAX_FILE = 4 * 1024 * 1024
const auth = { Authorization: `Bearer ${SECRET}` }
const sizeMb = n => `${(Number(n) / 1048576).toFixed(1)} МБ`

// Чи є співрозмовник у CRM. Файли невідомих людей (особисті чати) не завантажуємо й нікуди не передаємо
const knownCache = new Map()
async function isKnown(accountId, peer, username, phone, group = false) {
  if (group) return isLinked(accountId, peer)
  const key = `${accountId}:${peer}`
  const hit = knownCache.get(key)
  if (hit && Date.now() - hit.at < (hit.known ? 3600_000 : 300_000)) return hit.known
  try {
    const res = await fetch(`${CRM_URL}/api/chat/worker/known`, {
      method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ accountId, peer, username, phone }), signal: AbortSignal.timeout(15_000),
    })
    const known = res.ok && !!(await res.json()).known
    knownCache.set(key, { known, at: Date.now() })
    if (knownCache.size > 5000) knownCache.clear()
    return known
  } catch { return false }
}

async function uploadToCrm(accountId, buffer, name, mime) {
  const res = await fetch(`${CRM_URL}/api/chat/worker/file`, {
    method: 'POST', body: buffer, signal: AbortSignal.timeout(60_000),
    headers: { ...auth, 'Content-Type': mime || 'application/octet-stream', 'x-file-name': encodeURIComponent(name), 'x-account-id': accountId },
  })
  if (!res.ok) throw new Error(`CRM не прийняла файл: ${res.status}`)
  return res.json()
}

async function downloadFromCrm(fileId) {
  const res = await fetch(`${CRM_URL}/api/chat/worker/file/${fileId}`, { headers: auth, signal: AbortSignal.timeout(60_000) })
  if (!res.ok) throw new Error(`Не вдалося отримати файл із CRM: ${res.status}`)
  return Buffer.from(await res.arrayBuffer())
}

// Великий файл (понад 4 МБ) не тримаємо в пам'яті: качаємо зі сховища CRM на диск і звідти вантажимо в месенджер
const TMP = path.join(DATA, 'tmp')
async function fileToDisk(m) {
  fs.mkdirSync(TMP, { recursive: true, mode: 0o700 })
  const dir = fs.mkdtempSync(path.join(TMP, 'f-'))
  const file = path.join(dir, String(m.file.name || 'file').replace(/[\\/\u0000-\u001f]/g, '_').slice(-120) || 'file')
  try {
    const res = await fetch(`${CRM_URL}/api/chat/worker/file/${m.file.id}`, { headers: auth, signal: AbortSignal.timeout(2 * 3600_000) })
    if (!res.ok || !res.body) throw new Error(`Не вдалося отримати файл із CRM: ${res.status}`)
    await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(file, { mode: 0o600 }))
    const got = fs.statSync(file).size
    if (m.file.size && got !== m.file.size) throw new Error(`Файл із CRM отримано не повністю (${sizeMb(got)} з ${sizeMb(m.file.size)})`)
    return { file, drop: () => fs.rmSync(dir, { recursive: true, force: true }) }
  } catch (e) { fs.rmSync(dir, { recursive: true, force: true }); throw e }
}
const isBig = m => Number(m.file?.size ?? 0) > MAX_FILE
// Стікер із набору CRM: так їх називає вікно стікерів у чаті
const isSticker = m => m.file?.mime === 'image/webp' && /^sticker-[a-z0-9]+-\d+\.webp$/.test(m.file?.name ?? '') && Number(m.file?.size ?? 0) <= 200_000
// Туди, де месенджер не приймає сам файл, клієнту йде посилання на нього
const withLink = m => [m.text, `📎 ${m.file.name} (${sizeMb(m.file.size)}): ${m.file.link}`].filter(Boolean).join('\n\n')
// Після перезапуску в тимчасовій теці можуть лишитись недокачані файли
try { fs.rmSync(TMP, { recursive: true, force: true }) } catch {}

const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'video/mp4': 'mp4', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'application/pdf': 'pdf' }

// ───────── Вкладення з Telegram: і для нових повідомлень, і на вимогу з CRM ─────────
// Довантаження на вимогу — теж лише до 4 МБ: великі файли з месенджера не завантажуємо взагалі
const MEDIA_MAX = MAX_FILE
// Файли понад 4 МБ у CRM не потрапляють (сховища великих файлів немає — лише база): чесна помилка замість спроби завантажити
async function uploadBigToCrm() {
  throw new Error('Файл понад 4 МБ — CRM приймає лише файли до 4 МБ. Подивіться його в самому месенджері')
}

// Файл повідомлення Telegram → у CRM. Анімований стікер (.tgs) браузер не покаже, тому беремо його картинку-прев'ю
async function tgMediaToCrm(r, m, maxBytes) {
  if (!(m.photo || m.document)) throw new Error('У цьому повідомленні немає файла')
  const kind = tgKind(m)
  const doc = m.document
  let mime = doc?.mimeType ?? 'image/jpeg'
  const size = doc ? Number(doc.size) : 0
  const named = doc?.attributes?.find(x => x.className === 'DocumentAttributeFilename')?.fileName
  if (mime === 'application/x-tgsticker') {
    const thumbs = doc.thumbs ?? []
    if (!thumbs.length) throw new Error('Анімований стікер без картинки — дивіться в Telegram')
    const buf = await r.client.downloadMedia(m, { thumb: thumbs.length - 1 })
    if (!buf?.length) throw new Error('Стікер не завантажився')
    const webp = buf.subarray(0, 4).toString('latin1') === 'RIFF'
    return uploadToCrm(r.id, Buffer.from(buf), `sticker-${m.id}.${webp ? 'webp' : 'jpg'}`, webp ? 'image/webp' : 'image/jpeg')
  }
  if (size > maxBytes || size > MAX_FILE) throw new Error(`Файл ${sizeMb(size)} — завеликий для CRM (до 4 МБ), дивіться в Telegram`)
  const name = named ?? `${kind}-${m.id}.${EXT[mime] ?? (mime.split('/')[1] || 'bin').replace(/[^a-z0-9]/gi, '').slice(0, 8)}`
  if (size <= MAX_FILE) {
    const buf = await r.client.downloadMedia(m, {})
    if (!buf?.length) throw new Error('Файл не завантажився з Telegram')
    if (buf.length <= MAX_FILE) return uploadToCrm(r.id, Buffer.from(buf), name, mime)
  }
  // Розмір невідомий заздалегідь і файл виявився понад 4 МБ — не вантажимо
  return uploadBigToCrm()
}

// Черга «довантажити файл»: по одному, з паузою — щоб Telegram не бачив сплеску запитів
const mediaBusy = new Set()
const mediaDone = new Map()
let mediaChain = Promise.resolve()
function queueMedia(list) {
  for (const q of list ?? []) {
    if (!q?.id || mediaBusy.has(q.id) || (mediaDone.get(q.id) ?? 0) > Date.now() - 120_000) continue
    mediaBusy.add(q.id)
    mediaChain = mediaChain.then(() => fetchMedia(q)).catch(() => {}).finally(() => {
      mediaBusy.delete(q.id); mediaDone.set(q.id, Date.now())
      if (mediaDone.size > 1000) mediaDone.clear()
    })
  }
}
async function fetchMedia(q) {
  const fail = error => pushEvent({ type: 'media', accountId: q.accountId, messageId: q.id, error })
  const r = runners.get(q.accountId)
  if (!r || r.status !== 'ready') return fail('Акаунт зараз не підключено')
  if (r.channel !== 'telegram') return fail('Із цього месенджера файли поки не довантажуються')
  try {
    const ext = String(q.externalId ?? '')
    const group = ext.includes('_')
    const peer = group ? ext.slice(0, ext.lastIndexOf('_')) : q.peer
    const id = Number(group ? ext.slice(ext.lastIndexOf('_') + 1) : ext)
    // Розмову шукаємо за id, далі за нікнеймом, далі в повному списку розмов акаунта (їх може бути більше, ніж тримаємо в пам'яті)
    let entity = await tgPeer(r, peer)
    if (!entity && q.username && !group) { try { entity = await r.client.getInputEntity(q.username) } catch {} }
    if (!entity) {
      if (!r.allDialogs || Date.now() - r.allDialogsAt > 10 * 60_000) { r.allDialogs = await r.client.getDialogs({}); r.allDialogsAt = Date.now() }
      entity = r.allDialogs.find(x => String(x.id) === String(peer))?.inputEntity ?? null
    }
    if (!entity) return fail('Цю розмову не знайдено в акаунті Telegram')
    const [m] = await r.client.getMessages(entity, { ids: [id] })
    if (!m || m.className !== 'Message') return fail('Цього повідомлення вже немає в Telegram')
    if (!(m.photo || m.document)) return fail('У цьому повідомленні Telegram немає файла')
    const f = await tgMediaToCrm(r, m, MEDIA_MAX)
    pushEvent({ type: 'media', accountId: q.accountId, messageId: q.id, fileId: f.fileId, fileName: f.name, fileMime: f.mime, fileSize: f.size })
  } catch (e) {
    const msg = String(e?.errorMessage ?? e?.message ?? e)
    const wait = /FLOOD_WAIT_(\d+)/.exec(msg) ?? /wait of (\d+) seconds/i.exec(msg)
    log(`tg ${q.accountId}: файл не довантажено —`, msg)
    fail(wait ? `Telegram просить зачекати ${wait[1]} с — спробуйте пізніше` : /FILE_REFERENCE/.test(msg) ? 'Telegram не віддав файл — спробуйте ще раз' : msg.slice(0, 200))
  }
  await sleep(1200)
}

function newRunner(acc) {
  return {
    id: acc.id, channel: acc.channel, phone: acc.phone ?? null,
    status: 'pairing', pairingData: null, error: null,
    consumedInput: false, loggedOut: false, stopped: false,
    inputResolve: null, pendingInput: null, pendingInputAt: 0, sentIds: new Set(), lastSendAt: 0,
  }
}

// Очікування коду / пароля, які адміністратор вводить у CRM
// Код / пароль, які прийшли раніше, ніж сервіс почав їх чекати, тримаємо лише в пам'яті й не довше 2 хвилин (CRM уже стерла їх у себе)
function waitInput(r, status) {
  r.status = status
  if (r.pendingInput && Date.now() - r.pendingInputAt < 120_000) {
    const v = r.pendingInput
    r.pendingInput = null; r.pendingInputAt = 0
    return Promise.resolve(v)
  }
  r.pendingInput = null; r.pendingInputAt = 0
  return new Promise(resolve => { r.inputResolve = resolve })
}

const TG_ERRORS = {
  PHONE_CODE_INVALID: 'Код неправильний — введіть ще раз',
  PHONE_CODE_EXPIRED: 'Код застарів — натисніть «Підключити знову»',
  PASSWORD_HASH_INVALID: 'Пароль двоетапної перевірки неправильний — введіть ще раз',
  PHONE_NUMBER_INVALID: 'Telegram не приймає цей номер телефону',
  PHONE_NUMBER_BANNED: 'Цей номер заблоковано в Telegram',
  API_ID_INVALID: 'Неправильні TG_API_ID / TG_API_HASH у файлі .env сервісу',
}
function tgError(e) {
  const msg = String(e?.errorMessage ?? e?.message ?? e)
  if (/FLOOD_WAIT/.test(msg) || e?.seconds) return `Telegram тимчасово обмежив спроби входу. Спробуйте через ${Math.ceil((e?.seconds ?? 60) / 60)} хв`
  for (const k of Object.keys(TG_ERRORS)) if (msg.includes(k)) return TG_ERRORS[k]
  return `Помилка Telegram: ${msg}`
}

const TG_SERVICE_PEERS = new Set(['777000', '42777', '93372553'])

function mediaLabel(kind) {
  return { photo: '[фото]', video: '[відео]', voice: '[голосове повідомлення]', audio: '[аудіо]', document: '[файл]', sticker: '[стікер]', location: '[геолокація]', contact: '[контакт]' }[kind] ?? '[вкладення]'
}

// ───────────────────────── Telegram ─────────────────────────

// Куди Telegram надіслав код входу — показуємо це в CRM, бо найчастіше код приходить у сам застосунок, а не в SMS
function codeHint(sent) {
  const t = sent?.type?.className ?? ''
  const next = sent?.nextType?.className ?? ''
  const where = t === 'auth.SentCodeTypeApp' ? 'Код надіслано в застосунок Telegram цього акаунта: відкрийте Telegram на телефоні або комп\'ютері, чат «Telegram» (службові сповіщення). SMS при цьому не надходить.'
    : t === 'auth.SentCodeTypeSms' ? 'Код надіслано в SMS на номер акаунта.'
    : t === 'auth.SentCodeTypeCall' ? 'Telegram зателефонує на номер акаунта і продиктує код.'
    : /FlashCall|MissedCall/.test(t) ? 'Telegram зробить пропущений дзвінок: код — останні цифри номера, з якого дзвонили.'
    : t === 'auth.SentCodeTypeEmailCode' ? `Код надіслано на пошту акаунта (${sent.type.emailPattern ?? 'email'}).`
    : t === 'auth.SentCodeTypeFragmentSms' ? 'Код надіслано через Fragment (для анонімних номерів).'
    : t === 'auth.SentCodeTypeSetUpEmailRequired' ? 'Telegram вимагає спершу прив\'язати email до цього акаунта в застосунку Telegram (Налаштування → Приватність → Email для входу). Зробіть це й натисніть «Надіслати код ще раз».'
    : `Код надіслано (${t.replace('auth.SentCodeType', '') || 'невідомий спосіб'}).`
  const again = next === 'auth.CodeTypeSms' ? ' Якщо коду немає, «Надіслати код ще раз» відправить його в SMS.'
    : next === 'auth.CodeTypeCall' ? ' Якщо коду немає, «Надіслати код ще раз» замовить дзвінок.' : ''
  return where + again
}

// Вхід в акаунт. Основний спосіб — QR-код: його сканують у застосунку Telegram, де акаунт уже відкритий.
// Коди входу Telegram часто не доставляє для нових застосунків і серверних адрес, тому вхід кодом — запасний.
async function tgLogin(r, client) {
  const creds = { apiId: TG_API_ID, apiHash: TG_API_HASH }
  r.qrAbort = false
  const switched = new Promise(resolve => { r.inputResolve = resolve })
  const qr = client.signInUserWithQrCode(creds, {
    qrCode: async ({ token }) => {
      if (r.qrAbort || r.stopped) throw new Error('зупинено')
      r.pairingData = await QRCode.toDataURL(`tg://login?token=${Buffer.from(token).toString('base64url')}`, { width: 320, margin: 1 })
      r.status = 'qr'; r.error = null
      if (!r.qrLogged) { r.qrLogged = true; log(`tg ${r.id}: Telegram просить відсканувати QR`) }
    },
    password: async () => {
      r.pairingData = 'На акаунті ввімкнено двоетапну перевірку — введіть її пароль (той, що ви самі задавали в Telegram).'
      return waitInput(r, 'password')
    },
    onError: async e => {
      const msg = String(e?.errorMessage ?? e?.message ?? '')
      if (/PASSWORD_HASH_INVALID/.test(msg)) { r.error = TG_ERRORS.PASSWORD_HASH_INVALID; return false }
      throw e
    },
  })
  qr.catch(() => {})
  log(`tg ${r.id}: показано QR для входу`)
  const first = await Promise.race([qr.then(() => 'ok'), switched])
  if (first === 'ok') return
  r.qrAbort = true
  if (r.stopped || first !== '__code__') throw new Error('зупинено')
  log(`tg ${r.id}: перехід на вхід кодом`)
  return tgLoginCode(r, client)
}

// Запасний вхід: код (у застосунок / SMS), за потреби пароль двоетапної перевірки
async function tgLoginCode(r, client) {
  const creds = { apiId: TG_API_ID, apiHash: TG_API_HASH }
  const sendCode = async () => {
    let sent
    for (let i = 0; ; i++) {
      try { sent = await client.invoke(new Api.auth.SendCode({ phoneNumber: r.phone, ...creds, settings: new Api.CodeSettings({}) })); break }
      catch (e) {
        // Акаунт живе в іншому дата-центрі Telegram: бібліотека вже перемкнулась, повторюємо запит
        if (i < 3 && /MIGRATE|AUTH_RESTART/.test(String(e?.errorMessage ?? e?.message ?? e?.constructor?.name ?? ''))) continue
        throw e
      }
    }
    log(`tg ${r.id}: код запитано, спосіб ${sent?.type?.className}, далі ${sent?.nextType?.className ?? '—'}`)
    return sent
  }
  let sent = await sendCode()
  for (;;) {
    if (r.stopped) throw new Error('зупинено')
    r.pairingData = codeHint(sent)
    const input = (await waitInput(r, 'code')).trim()
    if (r.stopped) throw new Error('зупинено')
    try {
      if (input === '__resend__') {
        sent = await client.invoke(new Api.auth.ResendCode({ phoneNumber: r.phone, phoneCodeHash: sent.phoneCodeHash }))
        log(`tg ${r.id}: код надіслано повторно, спосіб ${sent?.type?.className}`)
        r.error = null
        continue
      }
      const res = await client.invoke(new Api.auth.SignIn({ phoneNumber: r.phone, phoneCodeHash: sent.phoneCodeHash, phoneCode: input.replace(/\D/g, '') }))
      if (res.className === 'auth.AuthorizationSignUpRequired') throw new Error('На цей номер ще немає акаунта Telegram. Спершу зареєструйте його в застосунку Telegram')
      return
    } catch (e) {
      const msg = String(e?.errorMessage ?? e?.message ?? '')
      if (msg.includes('SESSION_PASSWORD_NEEDED')) break
      if (msg.includes('PHONE_CODE_INVALID')) { r.error = TG_ERRORS.PHONE_CODE_INVALID; continue }
      if (msg.includes('PHONE_CODE_EXPIRED')) { r.error = 'Код застарів — надіслано новий'; sent = await sendCode(); continue }
      if (/SEND_CODE_UNAVAILABLE|PHONE_CODE_EMPTY/.test(msg)) { r.error = 'Telegram не може надіслати код іншим способом. Дочекайтеся коду, який уже надіслано'; continue }
      throw e
    }
  }
  // Двоетапна перевірка
  r.error = null
  for (;;) {
    r.pairingData = 'На акаунті ввімкнено двоетапну перевірку — введіть її пароль (той, що ви самі задавали в Telegram).'
    let pwd = await waitInput(r, 'password')
    if (r.stopped) { pwd = null; throw new Error('зупинено') }
    let bad = false
    try {
      await client.signInWithPassword(creds, { password: async () => pwd, onError: async e => { bad = /PASSWORD_HASH_INVALID/.test(String(e?.errorMessage ?? e?.message ?? '')); if (!bad) throw e; return true } }).catch(e => { if (!bad) throw e })
    } finally { pwd = null }  // пароль більше ніде не лежить — ні в пам'яті сервісу, ні в CRM
    if (!bad && await client.checkAuthorization()) return
    r.error = TG_ERRORS.PASSWORD_HASH_INVALID
  }
}

async function startTelegram(r) {
  if (!TG_API_ID || !TG_API_HASH) { r.status = 'error'; r.needKeys = true; r.error = 'Не введено ключі застосунку Telegram. Додайте їх на сторінці «Месенджери» (блок «Ключі Telegram»)'; return }
  const file = path.join(DATA, `tg-${r.id}.session`)
  const saved = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim() : ''
  // Номер потрібен лише для нового входу; зі збереженим входом акаунт піднімається без нього
  if (!r.phone && !saved) { r.status = 'error'; r.error = 'Не вказано номер телефону акаунта'; return }
  const client = new TelegramClient(new StringSession(saved), TG_API_ID, TG_API_HASH, { connectionRetries: 10, deviceModel: APP_NAME, appVersion: '1.0' })
  client.setLogLevel('none')
  r.client = client
  try {
    await client.connect()
    if (!(await client.checkAuthorization())) await tgLogin(r, client)
  } catch (e) {
    if (r.stopped) return
    r.status = 'error'; r.error = tgError(e); r.pairingData = null
    log(`tg ${r.id}: ${r.error}`)
    try { await client.disconnect() } catch {}
    return
  }
  if (r.stopped) { try { await client.disconnect() } catch {}; return }
  fs.writeFileSync(file, client.session.save(), { mode: 0o600 })
  const me = await client.getMe()
  r.meId = String(me.id)
  r.phone = me.phone ? `+${me.phone}` : r.phone
  r.status = 'ready'; r.error = null; r.pairingData = null
  log(`tg ${r.id}: підключено ${me.username ? '@' + me.username : r.phone}`)
  // Раз на акаунт: стара переписка з клієнтами, які вже є в CRM
  setTimeout(() => tgHistory(r), 20_000)
  // Прогріваємо список розмов, щоб відповідати людям за їхнім id
  client.getDialogs({ limit: 200 }).catch(() => {})

  client.addEventHandler(async ev => {
    try {
      const m = ev.message
      if (!m) return
      // Групові чати: прив'язані до лідів (linkedChats) або всі групи акаунта з «Включно з групами і гілками»
      const group = !ev.isPrivate
      if (group && !isLinked(r.id, String(m.chatId)) && !r.saveGroups) return
      const chat = await m.getChat()
      if (!chat) return
      // Канали (лише трансляція, без обговорення) — ніколи
      if (group && chat.className === 'Channel' && chat.broadcast) return
      if (!group && (chat.className !== 'User' || chat.bot || chat.self)) return
      const peer = group ? String(m.chatId) : String(chat.id)
      // Службові чати Telegram (коди входу й сповіщення) у CRM не передаємо взагалі
      if (!group && TG_SERVICE_PEERS.has(peer)) return
      const extId = group ? `${peer}_${m.id}` : String(m.id)
      if (m.out) {
        // Власну відправку з CRM не дублюємо: чекаємо, поки вона потрапить у sentIds
        await sleep(1500)
        if (r.sentIds.has(extId)) return
      } else if (group && ownIds().has(String(m.senderId ?? ''))) {
        // Написав інший наш акаунт: якщо це відправка з CRM, вона вже є в розмові
        await sleep(2000)
        if (groupSent.has(extId)) return
      }
      const kind = m.photo ? 'photo' : m.voice ? 'voice' : m.video ? 'video' : m.audio ? 'audio' : m.sticker ? 'sticker' : m.document ? 'document' : m.geo ? 'location' : m.contact ? 'contact' : m.media ? 'other' : null
      let text = m.message ?? ''
      let file = null
      const hasFile = !!(m.photo || m.document)
      if (hasFile) {
        // Файл передаємо лише для розмов, які є в CRM. До 4 МБ — одразу; більші менеджер довантажує кнопкою в переписці
        const size = m.document ? Number(m.document.size) : 0
        if (size > MAX_FILE && m.document?.mimeType !== 'application/x-tgsticker') text = [`${mediaLabel(kind)} ${sizeMb(size)}`, text].filter(Boolean).join(' ')
        else if (await isKnown(r.id, peer, chat.username ?? null, chat.phone ?? null, group)) {
          try { file = await tgMediaToCrm(r, m, MAX_FILE) } catch (e) { log(`tg ${r.id}: файл не передано —`, e?.message ?? e) }
        }
        if (!file && !text.startsWith('[')) text = [mediaLabel(kind), text].filter(Boolean).join(' ')
      } else if (kind) {
        text = [mediaLabel(kind), text].filter(Boolean).join(' ')
      }
      if (!text && !file) return
      const thr = tgThread(m, group ? peer : null)
      const topicTitle = group && thr.topicId ? await tgTopicTitle(r, chat, peer, thr.topicId) : null
      pushEvent({
        type: 'message', accountId: r.id, externalId: extId, peer, ...thr, ...(topicTitle ? { topicTitle } : {}),
        peerName: group ? (chat.title ?? null) : ([chat.firstName, chat.lastName].filter(Boolean).join(' ') || null),
        peerUsername: group ? null : (chat.username ?? null), peerPhone: group ? null : (chat.phone ?? null),
        ...(group ? { group: true, senderName: m.out ? null : await tgSenderName(m), ...(!m.out && tgSenderOwn(m) ? { senderOwn: true } : {}) } : {}),
        direction: m.out ? 'out' : 'in', text, at: new Date(m.date * 1000).toISOString(),
        fileId: file?.fileId ?? null, fileName: file?.name ?? null, fileMime: file?.mime ?? null, fileSize: file?.size ?? null,
      })
    } catch (e) { log(`tg ${r.id}: помилка обробки повідомлення`, e?.message ?? e) }
  }, new NewMessage({}))

  // Дзвінки: після кожного дзвінка Telegram кладе в розмову службовий запис (хто дзвонив, чи відповіли, скільки говорили)
  client.addEventHandler(async upd => {
    try {
      const m = upd.message
      if (!m || m.className !== 'MessageService' || m.action?.className !== 'MessageActionPhoneCall') return
      if (m.peerId?.className !== 'PeerUser') return
      const chat = await client.getEntity(m.peerId).catch(() => null)
      if (chat && (chat.bot || chat.self)) return
      const a = m.action
      const durationSec = Number(a.duration ?? 0) || 0
      const reason = a.reason?.className ?? ''
      const status = durationSec > 0 ? 'answered' : /Busy/.test(reason) ? 'busy' : 'missed'
      const call = { id: String(a.callId ?? m.id), status, durationSec, video: !!a.video }
      pushEvent({
        type: 'message', accountId: r.id, externalId: String(m.id), peer: String(m.peerId.userId),
        peerName: chat ? ([chat.firstName, chat.lastName].filter(Boolean).join(' ') || null) : null,
        peerUsername: chat?.username ?? null, peerPhone: chat?.phone ?? null,
        direction: m.out ? 'out' : 'in', text: callText({ out: !!m.out, app: 'Telegram', ...call }),
        at: new Date(m.date * 1000).toISOString(), call,
      })
    } catch (e) { log(`tg ${r.id}: помилка обробки дзвінка`, e?.message ?? e) }
  }, new Raw({ types: [Api.UpdateNewMessage] }))
}

// Відповідь на повідомлення і гілка групи. У гілці без цитати Telegram ставить «відповідь» на перше повідомлення гілки —
// це не відповідь, а лише позначка гілки.
function tgThread(m, groupPeer) {
  const rt = m.replyTo
  if (!rt || rt.className !== 'MessageReplyHeader' || !rt.replyToMsgId) return {}
  const topicId = groupPeer && rt.forumTopic ? (rt.replyToTopId ?? rt.replyToMsgId) : null
  const replyId = rt.forumTopic && !rt.replyToTopId ? null : rt.replyToMsgId
  return { ...(replyId ? { replyTo: groupPeer ? `${groupPeer}_${replyId}` : String(replyId) } : {}), ...(topicId ? { topicId } : {}) }
}

// Повідомлення, надіслані з CRM у групові чати з будь-якого акаунта: інший наш акаунт у тій самій групі не дублює їх як вхідні
const groupSent = new Set()
const ownIds = () => new Set([...runners.values()].map(x => x.meId).filter(Boolean))

// Учасники групи — для відмітки через «@» з CRM. Список тримаємо 10 хвилин на кожен акаунт і чат.
const membersCache = new Map()
async function tgMembers(r, peer) {
  const key = `${r.id}:${peer}`
  const hit = membersCache.get(key)
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.list
  const entity = await tgPeer(r, peer)
  if (!entity) return []
  const users = await r.client.getParticipants(entity, { limit: 200 })
  const list = users.filter(u => u && u.className === 'User' && !u.bot && !u.deleted)
    .map(u => ({ user: u, name: [u.firstName, u.lastName].filter(Boolean).join(' ').trim().slice(0, 80), username: u.username ?? null }))
    .filter(m => m.name || m.username)
  membersCache.set(key, { at: Date.now(), list })
  return list
}
// Відмітка людини без ніка: у тексті стоїть «@Ім'я Прізвище» — перетворюємо на справжню відмітку Telegram
async function tgMentions(r, m) {
  const text = String(m.text ?? '')
  if (!String(m.peer ?? '').startsWith('-') || !text.includes('@')) return null
  const members = (await tgMembers(r, m.peer).catch(() => [])).filter(x => !x.username && x.name).sort((a, b) => b.name.length - a.name.length)
  const out = []
  for (const mb of members) {
    const token = `@${mb.name}`
    for (let i = text.indexOf(token); i >= 0; i = text.indexOf(token, i + token.length)) {
      if (out.some(e => i < e.offset + e.length && e.offset < i + token.length)) continue
      out.push(new Api.InputMessageEntityMentionName({ offset: i, length: token.length, userId: await r.client.getInputEntity(mb.user) }))
    }
  }
  return out.length ? out : null
}

// Гілки підключених групових чатів: CRM показує їх вкладками. Оновлюємо раз на 10 хвилин.
// Заодно дивимось, які ще наші акаунти Telegram є учасниками групи, — з них теж можна писати в цей чат.

const tgKind = m => m.photo ? 'photo' : m.voice ? 'voice' : m.video ? 'video' : m.audio ? 'audio' : m.sticker ? 'sticker' : m.document ? 'document' : m.geo ? 'location' : m.contact ? 'contact' : m.media ? 'other' : null

// Автор повідомлення в групі — один із наших акаунтів, підключених до CRM (написали з телефона чи іншого пристрою):
// для CRM це наше повідомлення, а не вхідне від клієнта
function tgSenderOwn(m) {
  const id = m.senderId != null ? String(m.senderId) : ''
  return !!id && ownIds().has(id)
}

async function tgSenderName(m) {
  const s = m.sender ?? await m.getSender().catch(() => null)
  if (!s) return null
  return [s.firstName, s.lastName].filter(Boolean).join(' ') || s.title || (s.username ? `@${s.username}` : null)
}

// Список розмов акаунта (до 400 останніх), оновлюється не частіше ніж раз на хвилину
async function tgDialogs(r, fresh = false) {
  if (!fresh && r.dialogs && Date.now() - r.dialogsAt < 60_000) return r.dialogs
  r.dialogs = await r.client.getDialogs({ limit: 800 })
  r.dialogsAt = Date.now()
  return r.dialogs
}

// Чат за його id: спершу з пам'яті, потім зі списку розмов
async function tgPeer(r, peer) {
  try { return await r.client.getInputEntity(bigInt(peer)) } catch {}
  const d = (await tgDialogs(r, true)).find(x => String(x.id) === String(peer))
  return d?.inputEntity ?? null
}

// Стара переписка з клієнтами, які вже є в CRM (угоди перенесено зі старої бази, а розмови лишились у Telegram).
// Один раз на акаунт: проходимо особисті розмови, і лише для людей з угод і контактів CRM передаємо історію — текстом, файли позначками.
// Чужі особисті розмови не читаються й нікуди не передаються.
const TG_HISTORY_PER_CHAT = 3000
async function tgHistory(r) {
  const flag = path.join(DATA, `tg-${r.id}.history`)
  if (fs.existsSync(flag) || r.tgHistoryRunning) return
  r.tgHistoryRunning = true
  try {
    const dialogs = await r.client.getDialogs({})
    let chats = 0, total = 0, seen = 0
    for (const d of dialogs) {
      if (runners.get(r.id) !== r || r.status !== 'ready') return
      const e = d.entity
      if (!d.isUser || !e || e.bot || e.self || e.deleted) continue
      seen++
      const peer = String(d.id)
      if (!(await isKnown(r.id, peer, e.username ?? null, e.phone ?? null))) { await sleep(150); continue }
      const list = []
      for await (const m of r.client.iterMessages(d.inputEntity, { limit: TG_HISTORY_PER_CHAT, waitTime: 1 })) {
        if (!m || m.className !== 'Message') continue
        const k = tgKind(m)
        const text = [k ? mediaLabel(k) : '', m.message ?? ''].filter(Boolean).join(' ')
        if (text) list.push({ id: m.id, out: m.out, text, date: m.date })
      }
      const name = [e.firstName, e.lastName].filter(Boolean).join(' ') || null
      for (const m of list.reverse()) {
        pushEvent({
          type: 'message', accountId: r.id, externalId: String(m.id), peer, peerName: name, peerUsername: e.username ?? null, peerPhone: e.phone ?? null,
          direction: m.out ? 'out' : 'in', text: m.text, at: new Date(m.date * 1000).toISOString(), history: true,
          fileId: null, fileName: null, fileMime: null, fileSize: null,
        })
      }
      chats++; total += list.length
      // Не поспішаємо: і Telegram не бачить сплеску запитів, і CRM встигає розкласти вже передане
      while (events.length > 400) await sleep(5000)
      await sleep(1500)
    }
    fs.writeFileSync(flag, new Date().toISOString(), { mode: 0o600 })
    log(`tg ${r.id}: стару переписку з клієнтами CRM передано — особистих розмов ${seen}, з них клієнтів CRM ${chats}, повідомлень ${total}`)
  } catch (e) {
    log(`tg ${r.id}: стару переписку не дочитано —`, e?.errorMessage ?? e?.message ?? e)
  } finally { r.tgHistoryRunning = false }
}

// «Зберігати всі особисті чати»: УСІ особисті розмови 1:1 цього акаунта з усією історією. Групи, канали, боти,
// «Збережене» (self), видалені акаунти й службові чати Telegram — ні. Повільно й порціями: пауза між чатами, черга до CRM
// не більше 400 подій, FLOOD_WAIT — чекаємо стільки, скільки просить Telegram (+5 с), і продовжуємо з того самого місця.
// Прогрес — у data/tg-<id>.all.json (переживає перезапуск). importGen змінює CRM, коли власник стер «Без ліда» — тоді імпорт з нуля.
// У журнал — лише кількості.
const floodSeconds = e => { const m = /FLOOD_WAIT_(\d+)/.exec(String(e?.errorMessage ?? e?.message ?? '')) ?? /wait of (\d+) seconds/i.exec(String(e?.message ?? '')); return e?.seconds ? Number(e.seconds) : m ? Number(m[1]) : 0 }
// Назви тем супергрупи (forum topics): раз на 10 хвилин на групу, щоб не смикати Telegram на кожне повідомлення
const topicCache = new Map()
async function tgTopics(r, entity, peer, input) {
  const key = `${r.id}:${peer}`
  const hit = topicCache.get(key)
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.map
  const map = new Map()
  if (entity?.forum) {
    let offsetTopic = 0, offsetId = 0, offsetDate = 0
    for (let page = 0; page < 10; page++) {
      const res = await r.client.invoke(new Api.channels.GetForumTopics({ channel: input ?? entity, limit: 100, offsetTopic, offsetId, offsetDate })).catch(e => { if (floodSeconds(e)) throw e; return null })
      const list = (res?.topics ?? []).filter(t => t.className === 'ForumTopic')
      for (const t of list) map.set(String(t.id), String(t.title ?? '').slice(0, 200))
      if (list.length < 100) break
      const last = list[list.length - 1]
      offsetTopic = last.id; offsetId = last.topMessage; offsetDate = (res.messages ?? []).find(x => x.id === last.topMessage)?.date ?? 0
      await sleep(700)
    }
  }
  topicCache.set(key, { at: Date.now(), map })
  return map
}
async function tgTopicTitle(r, entity, peer, topicId) {
  try { return (await tgTopics(r, entity, peer)).get(String(topicId)) ?? null } catch { return null }
}
const tgIsGroupDialog = d => { const e = d.entity; if (!e) return false
  if (e.className === 'Chat') return !e.deactivated && !e.migratedTo && !e.left
  return e.className === 'Channel' && !e.broadcast && (e.megagroup || e.gigagroup || e.forum) && !e.left }
const tgPersonName = s => !s ? null : [s.firstName, s.lastName].filter(Boolean).join(' ') || s.title || (s.username ? `@${s.username}` : null)

// Перепис розмов акаунта (раз на запуск, для акаунтів із «усі чати»): у журнал — лише кількості, без назв і вмісту
async function tgCensus(r) {
  if (r.censusDone) return
  r.censusDone = true
  try {
    const kind = d => { const e = d.entity; if (!e) return 'інше'; if (d.isUser) return e.bot ? 'боти' : e.self ? 'збережене' : e.deleted ? 'видалені' : TG_SERVICE_PEERS.has(String(d.id)) ? 'службові' : 'особисті'
      if (e.className === 'Chat') return 'групи'; if (e.className === 'Channel') return e.forum ? 'групи з темами' : e.megagroup || e.gigagroup ? 'супергрупи' : 'канали'; return 'інше' }
    const all = await r.client.getDialogs({}), main = await r.client.getDialogs({ folder: 0 }), arch = await r.client.getDialogs({ folder: 1 })
    const count = list => { const c = {}; for (const d of list) { const k = kind(d); c[k] = (c[k] ?? 0) + 1 } return JSON.stringify(c) }
    const filters = await r.client.invoke(new Api.messages.GetDialogFilters()).catch(() => null)
    const fl = (filters?.filters ?? filters ?? []).filter(f => f?.className === 'DialogFilter' || f?.className === 'DialogFilterChatlist')
    const inFolders = new Set(); for (const f of fl) for (const p of [...(f.includePeers ?? []), ...(f.pinnedPeers ?? [])]) if (p.className === 'InputPeerUser') inFolders.add(String(p.userId))
    let topics = 0, forums = 0
    for (const d of all.filter(d => d.entity?.className === 'Channel' && d.entity.forum)) {
      forums++
      const t = await r.client.invoke(new Api.channels.GetForumTopics({ channel: d.inputEntity, limit: 1 })).catch(() => null)
      topics += Number(t?.count ?? 0)
      await sleep(700)
    }
    log(`tg ${r.id}: перепис — усього ${all.length}: ${count(all)}; головний список ${main.length}: ${count(main)}; архів ${arch.length}: ${count(arch)}; папок ${fl.length}, особистих явно в папках ${inFolders.size}; груп із темами ${forums}, тем ${topics}`)
  } catch (e) { log(`tg ${r.id}: перепис не вдався —`, e?.errorMessage ?? e?.name ?? 'помилка') }
}
async function tgImportAll(r) {
  if (r.importRunning) return
  r.importRunning = true
  const file = path.join(DATA, `tg-${r.id}.all.json`)
  let st = null
  try { st = JSON.parse(fs.readFileSync(file, 'utf8')) } catch {}
  if (!st || st.gen !== r.importGen) st = { gen: r.importGen, done: [], chats: 0, messages: 0, total: 0, cursor: null, finishedAt: null }
  // Групи ввімкнули вже після імпорту особистих — довантажуємо їх (особисті, уже взяті, не повторюємо)
  const withGroups = !!r.saveGroups
  if (st.finishedAt && withGroups && !st.groups) st.finishedAt = null
  st.groups = withGroups
  const save = () => { try { fs.writeFileSync(file, JSON.stringify(st), { mode: 0o600 }) } catch {} }
  const active = () => runners.get(r.id) === r && r.status === 'ready' && r.saveAll && st.gen === r.importGen && !!r.saveGroups === withGroups
  const report = state => { r.importState = { state, chats: st.chats, total: st.total, messages: st.messages, ...(state === 'flood' ? { waitUntil: r.floodUntil } : {}) } }
  const flood = async (s, what) => { r.floodUntil = new Date(Date.now() + (s + 5) * 1000).toISOString(); report('flood'); log(`tg ${r.id}: імпорт усіх чатів — Telegram просить зачекати ${s} с (${what})`); await sleep((s + 5) * 1000); report('running') }
  try {
    if (st.finishedAt) { report('done'); return }
    report('running')
    let dialogs
    for (;;) { try { dialogs = await r.client.getDialogs({}); break } catch (e) { const s = floodSeconds(e); if (!s) throw e; await flood(s, 'список розмов') } }
    const personal = dialogs.filter(d => { const e = d.entity; return d.isUser && e && !e.bot && !e.self && !e.deleted && !TG_SERVICE_PEERS.has(String(d.id)) })
    // Групи й супергрупи (зокрема з темами) — лише з «Включно з групами і гілками». Канали й боти — ніколи
    const groups = withGroups ? dialogs.filter(tgIsGroupDialog) : []
    const list = [...personal, ...groups]
    st.total = list.length; save(); report('running')
    log(`tg ${r.id}: імпорт усіх чатів — особистих розмов ${personal.length}${withGroups ? `, груп ${groups.length}` : ''}, уже імпортовано ${st.chats}`)
    for (const d of list) {
      if (!active()) { report('paused'); save(); return }
      const peer = String(d.id)
      if (st.done.includes(peer)) continue
      const e = d.entity
      const isGroup = !d.isUser
      const name = isGroup ? (e.title ?? null) : ([e.firstName, e.lastName].filter(Boolean).join(' ') || null)
      let topics = null
      if (isGroup && e.forum) {
        for (;;) { try { topics = await tgTopics(r, e, peer, d.inputEntity); break } catch (err) { const s = floodSeconds(err); if (!s) { topics = new Map(); break } await flood(s, 'теми групи') } }
      }
      let offsetId = st.cursor?.peer === peer ? st.cursor.offsetId : 0
      for (;;) {
        try {
          let n = 0
          for await (const m of r.client.iterMessages(d.inputEntity, { offsetId, waitTime: 1 })) {
            if (!active()) { st.cursor = { peer, offsetId }; save(); report('paused'); return }
            offsetId = m.id
            if (m.className !== 'Message') continue
            const k = tgKind(m)
            const text = [k ? mediaLabel(k) : '', m.message ?? ''].filter(Boolean).join(' ')
            if (!text) continue
            if (isGroup) {
              const thr = tgThread(m, peer)
              const topicTitle = thr.topicId && topics ? topics.get(String(thr.topicId)) ?? null : null
              pushEvent({
                type: 'message', accountId: r.id, externalId: `${peer}_${m.id}`, peer, peerName: name, peerUsername: null, peerPhone: null,
                ...thr, ...(topicTitle ? { topicTitle } : {}),
                group: true, senderName: m.out ? null : tgPersonName(m.sender), ...(!m.out && tgSenderOwn(m) ? { senderOwn: true } : {}),
                direction: m.out ? 'out' : 'in', text, at: new Date(m.date * 1000).toISOString(), history: true,
                fileId: null, fileName: null, fileMime: null, fileSize: null,
              })
            } else pushEvent({
              type: 'message', accountId: r.id, externalId: String(m.id), peer, peerName: name, peerUsername: e.username ?? null, peerPhone: e.phone ?? null,
              direction: m.out ? 'out' : 'in', text, at: new Date(m.date * 1000).toISOString(), history: true,
              fileId: null, fileName: null, fileMime: null, fileSize: null,
            })
            st.messages++
            if (++n % 100 === 0) { st.cursor = { peer, offsetId }; save(); report('running'); while (events.length > 400) await sleep(5000) }
          }
          break
        } catch (err) {
          const s = floodSeconds(err)
          if (!s) { log(`tg ${r.id}: імпорт усіх чатів — розмову пропущено (${err?.errorMessage ?? err?.name ?? 'помилка'})`); break }
          st.cursor = { peer, offsetId }; save()
          await flood(s, 'історія розмови')
        }
      }
      st.done.push(peer); st.chats++; st.cursor = null; save(); report('running')
      if (st.chats % 10 === 0) log(`tg ${r.id}: імпорт усіх чатів — ${st.chats}/${st.total} розмов, повідомлень ${st.messages}`)
      while (events.length > 400) await sleep(5000)
      await sleep(1500)
    }
    st.finishedAt = new Date().toISOString(); save(); report('done')
    log(`tg ${r.id}: імпорт усіх чатів завершено — розмов ${st.chats}/${st.total}, повідомлень ${st.messages}`)
  } catch (e) {
    report('error')
    log(`tg ${r.id}: імпорт усіх чатів зупинено —`, e?.errorMessage ?? e?.name ?? 'помилка')
  } finally { r.importRunning = false }
}

// Фото профілю співрозмовника (або групи) на запит CRM — коли співробітник відкриває розмову. Нічого не знайшли чи фото закрите — data: null.
// Telegram і WhatsApp віддають фото штатно; для Instagram беремо адресу картинки, яку він сам прислав разом зі списком розмов (окремих запитів не робимо).
const AVATAR_MAX = 450_000
async function fetchAvatar(r, peer) {
  let buf = null
  if (r.channel === 'telegram') {
    let entity = null
    if (String(peer).startsWith('@')) {
      // Розмови ще немає: людину з картки знаходимо за ніком. Не більше 25 таких пошуків на добу з акаунта — щоб Telegram не обмежив його
      const day = new Date().toISOString().slice(0, 10)
      if (r.nickDay !== day) { r.nickDay = day; r.nickLooks = 0 }
      if (!/^@[a-z][a-z0-9_]{3,31}$/.test(String(peer)) || r.nickLooks >= 25) return null
      r.nickLooks++
      const u = await r.client.getEntity(String(peer).slice(1)).catch(() => null)
      if (u?.className === 'User' && !u.bot && !u.deleted) entity = u
    } else entity = await tgPeer(r, peer)
    if (entity) buf = await r.client.downloadProfilePhoto(entity, { isBig: true }).catch(() => null)
    if (buf?.length > AVATAR_MAX && entity) buf = await r.client.downloadProfilePhoto(entity, { isBig: false }).catch(() => null)
  } else if (r.channel === 'whatsapp' || r.channel === 'instagram') {
    const url = r.channel === 'whatsapp' ? await r.sock.profilePictureUrl(peer, 'image').catch(() => null) : r.igPics?.get(String(peer)) ?? null
    if (url && /^https:\/\//.test(url)) {
      const res = await fetch(url, { signal: AbortSignal.timeout(15_000) }).catch(() => null)
      if (res?.ok) buf = Buffer.from(await res.arrayBuffer())
    }
  }
  return buf && buf.length > 100 && buf.length <= AVATAR_MAX ? Buffer.from(buf).toString('base64') : null
}


// «Підтягнути історію чату» з картки угоди: розмова з клієнтом, яка вже є в цьому акаунті Telegram.
// Шукаємо лише серед наявних розмов акаунта (за ніком або телефоном): нікого не додаємо в контакти й нічого не надсилаємо.
const DEAL_HISTORY_LIMIT = 300
// Черга підтягування історії: розмови читаються по одній із паузою — і Telegram не бачить сплеску запитів, і CRM встигає розкласти передане
function queueDealBackfill(r, h) {
  r.histQ ??= []
  if (r.histQ.some(x => x.dealId === h.dealId)) return
  // Запит із кнопки в угоді йде поза чергою масового підтягування
  if (h.bulk) r.histQ.push(h); else r.histQ.unshift(h)
  if (r.histRunning) return
  r.histRunning = true
  ;(async () => {
    let done = 0
    try {
      while (r.histQ.length) {
        if (runners.get(r.id) !== r || r.status !== 'ready') { r.histQ = []; break }
        const next = r.histQ.shift()
        const found = await dealBackfill(r, next).catch(e => { log(`${r.channel} ${r.id}: історію чату угоди не підтягнуто —`, e?.errorMessage ?? e?.message ?? e); return true })
        done++
        while (events.length > 400) await sleep(5000)
        // Пауза лише після справжнього читання розмови; угоди без розмови в акаунті запитів до Telegram не роблять
        if (found) await sleep(next.bulk ? 1500 : 300)
      }
    } finally { r.histRunning = false; if (done > 1) log(`${r.channel} ${r.id}: черга історії чатів опрацьована — угод ${done}${r.deepByPhone ? `, знайдено за номером — ${r.deepByPhone}` : ''}`) }
  })()
}
async function dealBackfill(r, h) {
  if (r.channel !== 'telegram') return
  const nicks = [...new Set([h.username, ...(h.usernames ?? [])].map(u => String(u ?? '').replace(/^@/, '').toLowerCase()).filter(Boolean))]
  const phones = [...new Set([h.phone, ...(h.phones ?? [])].map(p => String(p ?? '').replace(/\D/g, '')).filter(p => p.length >= 9))]
  // Масове підтягування: список розмов беремо з пам'яті (оновлюється раз на 10 хв), а не перечитуємо для кожної угоди.
  // Глибокий прохід читає весь список розмов акаунта (до 5000), а не останні 800
  let dialogs
  if (h.deep) {
    if (!r.allDialogs || Date.now() - r.allDialogsAt > 1800_000) { r.allDialogs = await r.client.getDialogs({ limit: 5000 }); r.allDialogsAt = Date.now(); log(`tg ${r.id}: для глибокого пошуку прочитано розмов — ${r.allDialogs.length}`) }
    dialogs = r.allDialogs
  } else dialogs = await (h.bulk && r.dialogs && Date.now() - r.dialogsAt < 600_000 ? r.dialogs : tgDialogs(r, true))
  const person = x => { const e = x.entity; return x.isUser && e && !e.bot && !e.self && !e.deleted }
  const tail = p => p.slice(-9)
  let d = dialogs.find(x => {
    if (!person(x)) return false
    const e = x.entity
    const names = [e.username, ...(e.usernames ?? []).map(u => u.username)].filter(Boolean).map(u => String(u).toLowerCase())
    const ph = e.phone ? String(e.phone).replace(/\D/g, '') : ''
    return nicks.some(n => names.includes(n)) || (ph && phones.some(p => p === ph || (h.deep && tail(p) === tail(ph))))
  })
  // Номер у Telegram приховано (людина не в контактах акаунта): знаходимо її за номером і шукаємо розмову за id.
  // У контакти нікого не додаємо й нічого не надсилаємо; на обмеження Telegram пошук за номером вимикається до перезапуску
  if (!d && h.deep && !r.noResolve) {
    for (const p of phones) {
      let uid = null
      try {
        const res = await r.client.invoke(new Api.contacts.ResolvePhone({ phone: `+${p}` }))
        uid = res?.users?.[0]?.id ? String(res.users[0].id) : null
      } catch (err) {
        const msg = String(err?.errorMessage ?? err?.message ?? err)
        if (/FLOOD/.test(msg)) { r.noResolve = true; log(`tg ${r.id}: Telegram обмежив пошук за номером — далі лише за списком розмов`); break }
      }
      await sleep(2500)
      if (uid) { d = dialogs.find(x => person(x) && String(x.id) === uid); r.deepByPhone = (r.deepByPhone ?? 0) + (d ? 1 : 0); if (d) break }
    }
  }
  if (!d) { if (!h.bulk) log(`tg ${r.id}: розмови з клієнтом угоди ${h.dealId} в акаунті немає — історію підтягувати нема звідки`); return false }
  const e = d.entity, peer = String(d.id)
  const list = []
  for await (const m of r.client.iterMessages(d.inputEntity, { limit: DEAL_HISTORY_LIMIT, waitTime: 1 })) {
    if (!m || m.className !== 'Message') continue
    const k = tgKind(m)
    const text = [k ? mediaLabel(k) : '', m.message ?? ''].filter(Boolean).join(' ')
    if (text) list.push({ id: m.id, out: m.out, text, date: m.date })
  }
  const name = [e.firstName, e.lastName].filter(Boolean).join(' ') || null
  for (const m of list.reverse()) {
    pushEvent({
      type: 'message', accountId: r.id, externalId: String(m.id), peer, peerName: name, peerUsername: e.username ?? null, peerPhone: e.phone ?? null,
      direction: m.out ? 'out' : 'in', text: m.text, at: new Date(m.date * 1000).toISOString(), history: true, forDeal: String(h.dealId),
      fileId: null, fileName: null, fileMime: null, fileSize: null,
    })
  }
  log(`tg ${r.id}: підтягнуто історію чату для угоди ${h.dealId} (${list.length})`)
  return true
}

async function tgEntity(r, m) {
  if (m.peer && !m.peer.startsWith('pending:')) {
    const known = await tgPeer(r, m.peer)
    if (known) return known
    if (m.peer.startsWith('-')) throw new Error('Цей чат не знайдено в акаунті (можливо, акаунт вийшов із групи)')
  }
  if (m.username) {
    try { return await r.client.getInputEntity(m.username) } catch {}
  }
  if (m.phone) {
    const res = await r.client.invoke(new Api.contacts.ImportContacts({
      contacts: [new Api.InputPhoneContact({ clientId: bigInt(Date.now()), phone: `+${String(m.phone).replace(/\D/g, '')}`, firstName: m.name || 'Клієнт', lastName: '' })],
    }))
    if (res.users?.length) return await r.client.getInputEntity(res.users[0])
    throw new Error('Цей номер не знайдено в Telegram (не зареєстрований або пошук за номером закрито)')
  }
  throw new Error(m.username ? `Користувача @${m.username} не знайдено в Telegram` : 'У клієнта не вказано Telegram')
}

async function sendTelegram(r, m) {
  const entity = await tgEntity(r, m)
  let sent
  // Відповідь на повідомлення — цитатою; без неї в гілку групи пишемо «відповіддю» на саму гілку
  const replyId = m.replyTo?.externalId ? Number(String(m.replyTo.externalId).split('_').pop()) : 0
  const mentions = await tgMentions(r, m).catch(() => null)
  const thread = { ...(replyId > 0 ? { replyTo: replyId } : m.topicId > 1 ? { replyTo: Number(m.topicId) } : {}), ...(mentions ? { formattingEntities: mentions } : {}) }
  if (m.file && isBig(m)) {
    const d = await fileToDisk(m)
    try {
      // Фото понад 10 МБ Telegram як фото не приймає — такі йдуть файлом; відео mp4 лишається відео
      const media = m.file.mime === 'video/mp4' || (/^image\/(jpeg|png|webp)$/.test(m.file.mime) && m.file.size <= 10 * 1024 * 1024)
      sent = await r.client.sendFile(entity, { file: new CustomFile(m.file.name, m.file.size, d.file), caption: m.text || undefined, forceDocument: !media, workers: 4, ...thread })
    } finally { d.drop() }
  } else if (m.file) {
    const buf = await downloadFromCrm(m.file.id)
    const media = /^(image\/(jpeg|png|webp)|video\/mp4)$/.test(m.file.mime)
    // Стікер із набору CRM (sticker-….webp, 512 px) — справжнім стікером, без підпису
    const sticker = isSticker(m) ? { attributes: [new Api.DocumentAttributeSticker({ alt: '🐸', stickerset: new Api.InputStickerSetEmpty() }), new Api.DocumentAttributeImageSize({ w: 512, h: 512 })] } : null
    sent = await r.client.sendFile(entity, { file: new CustomFile(m.file.name, buf.length, '', buf), caption: sticker ? undefined : m.text || undefined, forceDocument: !media, ...sticker, ...thread })
    if (sticker && m.text) await r.client.sendMessage(entity, { message: m.text, ...thread })
  } else {
    sent = await r.client.sendMessage(entity, { message: m.text, ...thread })
  }
  // Груповий чат: id повідомлень там свої, тому зберігаємо разом з id чату
  if (String(m.peer ?? '').startsWith('-')) {
    r.sentIds.add(`${m.peer}_${sent.id}`)
    groupSent.add(`${m.peer}_${sent.id}`); if (groupSent.size > 5000) groupSent.clear()
    return { externalId: `${m.peer}_${sent.id}` }
  }
  r.sentIds.add(String(sent.id))
  const user = await r.client.getEntity(entity).catch(() => null)
  return { externalId: String(sent.id), peer: user ? String(user.id) : undefined }
}

// ───────────────────────── WhatsApp ─────────────────────────

const waDir = id => path.join(DATA, `wa-${id}`)

async function startWhatsApp(r) {
  const dir = waDir(r.id)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const { state, saveCreds } = await multiFileAuthState(dir) // Baileys helper (not a React hook)
  // Версію протоколу беремо із самого web.whatsapp.com: файл із нею на GitHub зник (404), а із застарілою вбудованою версією WhatsApp відхиляє вхід (код 405)
  let version
  try { const w = await baileys.fetchLatestWaWebVersion({}); if (w?.isLatest && Array.isArray(w.version)) version = w.version } catch {}
  if (!version) version = (await fetchLatestBaileysVersion().catch(() => ({ version: undefined }))).version
  const sock = makeWASocket({
    auth: state, version, logger: pino({ level: 'silent' }),
    browser: [APP_NAME, 'Chrome', '1.0'], syncFullHistory: false, markOnlineOnConnect: false,
  })
  r.sock = sock
  sock.ev.on('creds.update', saveCreds)

  sock.ev.on('connection.update', async u => {
    if (r.stopped || r.sock !== sock) return
    if (u.qr) {
      r.pairingData = await QRCode.toDataURL(u.qr, { width: 320, margin: 1 })
      r.status = 'qr'; r.error = null
    }
    if (u.connection === 'open') {
      r.status = 'ready'; r.pairingData = null; r.error = null
      const num = String(sock.user?.id ?? '').split(':')[0].split('@')[0]
      if (num) r.phone = `+${num}`
      log(`wa ${r.id}: підключено ${r.phone ?? ''}`)
    }
    if (u.connection === 'close') {
      const code = u.lastDisconnect?.error?.output?.statusCode
      // Причину розриву пишемо в журнал (не частіше разу на хвилину), щоб було видно, чому акаунт не підключається
      if (Date.now() - (r.closeLogAt ?? 0) > 60_000) { r.closeLogAt = Date.now(); log(`wa ${r.id}: з'єднання закрито, код ${code ?? '—'} (${String(u.lastDisconnect?.error?.message ?? '').slice(0, 80)})`) }
      if (code === DisconnectReason.loggedOut) {
        fs.rmSync(dir, { recursive: true, force: true })
        r.status = 'disabled'; r.pairingData = null
        r.error = 'Пристрій відв\'язано у WhatsApp на телефоні. Натисніть «Підключити знову» і відскануйте новий QR'
        log(`wa ${r.id}: відв'язано`)
        return
      }
      // Тимчасовий розрив або перезапуск після сканування QR — підключаємось знову
      await sleep(3000)
      if (!r.stopped && r.sock === sock) startWhatsApp(r).catch(e => { r.status = 'error'; r.error = `Помилка WhatsApp: ${e?.message ?? e}` })
    }
  })

  // Вхідні дзвінки. Підключений пристрій бачить початок і кінець дзвінка; чи відповіли на телефоні — відомо не завжди,
  // тому «пропущений» пишемо лише тоді, коли WhatsApp сам повідомив, що ніхто не взяв слухавку
  const waCalls = new Map()
  sock.ev.on('call', async calls => {
    for (const c of calls) {
      try {
        if (!c?.id || c.isGroup) continue
        if (c.status === 'offer') { waCalls.set(c.id, { at: c.date ?? new Date(), video: !!c.isVideo, jid: c.chatId ?? c.from }); continue }
        const known = waCalls.get(c.id)
        if (c.status === 'accept') { if (known) known.acceptedAt = c.date ?? new Date(); continue }
        if (!['timeout', 'reject', 'terminate'].includes(c.status)) continue
        waCalls.delete(c.id)
        if (waCalls.size > 200) waCalls.clear()
        let jid = known?.jid ?? c.chatId ?? c.from
        if (!jid || jid.endsWith('@g.us')) continue
        if (jid.endsWith('@lid')) { const pn = await waPnFor(sock, jid); if (pn) jid = pn }
        const durationSec = known?.acceptedAt ? Math.max(1, Math.round((new Date(c.date ?? Date.now()).getTime() - new Date(known.acceptedAt).getTime()) / 1000)) : 0
        const status = durationSec ? 'answered' : c.status === 'timeout' ? 'missed' : c.status === 'reject' ? 'busy' : 'unknown'
        const call = { id: String(c.id), status, durationSec, video: !!(known?.video ?? c.isVideo) }
        pushEvent({
          type: 'message', accountId: r.id, externalId: `call-${c.id}`, peer: jid, peerName: null, peerUsername: null,
          peerPhone: jid.endsWith('@s.whatsapp.net') ? jid.split('@')[0].split(':')[0] : null,
          direction: 'in', text: callText({ out: false, app: 'WhatsApp', ...call }),
          at: new Date(known?.at ?? c.date ?? Date.now()).toISOString(), call,
        })
      } catch (e) { log(`wa ${r.id}: помилка обробки дзвінка`, e?.message ?? e) }
    }
  })

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return
    for (const m of messages) {
      try {
        let jid = m.key?.remoteJid ?? ''
        if (!jid || jid.endsWith('@broadcast') || jid.endsWith('@newsletter')) continue
        // Нова адресація WhatsApp: особистий чат може прийти з адреси @lid. Зводимо її до адреси за номером, щоб розмова
        // не роздвоювалась у CRM (відповідь піде за тим самим номером, Baileys 7 сам перекладе його на @lid)
        if (jid.endsWith('@lid')) { const pn = await waPnFor(sock, jid, m.key.remoteJidAlt ?? m.key.senderPn); if (pn) jid = pn }
        // Групи читаємо лише ті, що дозволила CRM (linkedChats)
        const group = jid.endsWith('@g.us')
        if (group && !isLinked(r.id, jid)) continue
        if (m.key.fromMe && r.sentIds.has(m.key.id)) continue
        const body = m.message?.ephemeralMessage?.message ?? m.message?.viewOnceMessage?.message ?? m.message
        if (!body) continue
        const kind = body.imageMessage ? 'photo' : body.videoMessage ? 'video' : body.audioMessage ? (body.audioMessage.ptt ? 'voice' : 'audio')
          : body.documentMessage ? 'document' : body.stickerMessage ? 'sticker' : body.locationMessage ? 'location' : body.contactMessage ? 'contact' : null
        const caption = body.conversation ?? body.extendedTextMessage?.text ?? body.imageMessage?.caption ?? body.videoMessage?.caption ?? body.documentMessage?.caption ?? ''
        // Номер співрозмовника: зі звичайної адреси або з полів *Alt / senderPn (нові адреси @lid)
        const pnJid = jid.endsWith('@s.whatsapp.net') ? jid : (m.key.remoteJidAlt ?? m.key.participantAlt ?? m.key.senderPn ?? m.key.participantPn ?? '')
        const phone = !group && pnJid ? pnJid.split('@')[0].split(':')[0] : null
        let text = caption
        let file = null
        const media = body.imageMessage ?? body.videoMessage ?? body.audioMessage ?? body.documentMessage ?? null
        if (media) {
          const size = Number(media.fileLength ?? 0)
          if (size > MAX_FILE) text = [`${mediaLabel(kind)} ${sizeMb(size)} — завеликий для CRM, дивіться у WhatsApp`, text].filter(Boolean).join(' · ')
          else if (await isKnown(r.id, jid, null, phone, group)) {
            try {
              const buf = await downloadMediaMessage(m, 'buffer', {}, { logger: pino({ level: 'silent' }), reuploadRequest: sock.updateMediaMessage })
              if (buf && buf.length && buf.length <= MAX_FILE) {
                const mime = String(media.mimetype ?? 'application/octet-stream').split(';')[0]
                file = await uploadToCrm(r.id, buf, body.documentMessage?.fileName ?? `${kind}-${m.key.id}.${EXT[mime] ?? 'bin'}`, mime)
              }
            } catch (e) { log(`wa ${r.id}: файл не передано —`, e?.message ?? e) }
          }
          if (!file && !text.includes('завеликий')) text = [mediaLabel(kind), text].filter(Boolean).join(' ')
        } else if (kind) {
          text = [mediaLabel(kind), text].filter(Boolean).join(' ')
        }
        if (!text && !file) continue
        const quotedId = Object.values(m.message ?? {}).find(v => v && typeof v === 'object' && v.contextInfo?.stanzaId)?.contextInfo?.stanzaId
        pushEvent({
          type: 'message', accountId: r.id, externalId: m.key.id, peer: jid, ...(quotedId ? { replyTo: String(quotedId) } : {}),
          peerName: group || m.key.fromMe ? null : (m.pushName ?? null), peerUsername: null, peerPhone: phone,
          ...(group ? { group: true, senderName: m.key.fromMe ? null : (m.pushName ?? null) } : {}),
          direction: m.key.fromMe ? 'out' : 'in', text,
          at: new Date(Number(m.messageTimestamp ?? Date.now() / 1000) * 1000).toISOString(),
          fileId: file?.fileId ?? null, fileName: file?.name ?? null, fileMime: file?.mime ?? null, fileSize: file?.size ?? null,
        })
      } catch (e) { log(`wa ${r.id}: помилка обробки повідомлення`, e?.message ?? e) }
    }
  })
}

// Адреса @lid → звичайна адреса за номером (…@s.whatsapp.net): з поля повідомлення або з таблиці відповідностей Baileys 7
async function waPnFor(sock, lid, alt) {
  if (alt && String(alt).endsWith('@s.whatsapp.net')) return baileys.jidNormalizedUser(alt)
  try { const pn = await sock.signalRepository?.lidMapping?.getPNForLID(lid); return pn ? baileys.jidNormalizedUser(pn) : null } catch { return null }
}

// Помилка WhatsApp для журналу: крок, код і текст відповіді сервера (без вмісту повідомлення)
function waErr(step, e) {
  const code = e?.output?.statusCode ?? e?.data?.attrs?.code ?? e?.data?.code
  const err = new Error(String(e?.message ?? e))
  err.logDetail = `${step}: ${code ? `код ${code}, ` : ''}${String(e?.message ?? e).slice(0, 120)}`
  return err
}

async function sendWhatsApp(r, m) {
  let jid = m.peer && !m.peer.startsWith('pending:') ? m.peer : null
  if (!jid) {
    const digits = String(m.phone ?? '').replace(/\D/g, '')
    if (!digits) throw new Error('У клієнта не вказано телефон для WhatsApp')
    const own = String(r.sock.user?.id ?? '').split(':')[0].split('@')[0]
    if (own && own === digits) throw new Error('Це номер самого підключеного акаунта WhatsApp — собі з CRM не пишемо')
    let res
    try { [res] = await r.sock.onWhatsApp(digits) ?? [] } catch (e) { throw waErr('перевірка номера', e) }
    if (!res?.exists) throw new Error(`Номер +${digits} не зареєстрований у WhatsApp`)
    jid = baileys.jidNormalizedUser(res.jid)
  }
  let content = { text: m.text }
  let disk = null
  if (m.file && isBig(m)) {
    disk = await fileToDisk(m)
    const mime = m.file.mime
    const caption = m.text || undefined
    const small = m.file.size <= 16 * 1024 * 1024
    // WhatsApp стискає фото й відео і приймає їх лише до 16 МБ — більші йдуть файлом, без втрати якості
    content = small && /^image\/(jpeg|png|webp)$/.test(mime) ? { image: { url: disk.file }, caption, mimetype: mime }
      : small && mime === 'video/mp4' ? { video: { url: disk.file }, caption, mimetype: mime }
      : { document: { url: disk.file }, mimetype: mime || 'application/octet-stream', fileName: m.file.name, caption }
  } else if (m.file) {
    const buf = await downloadFromCrm(m.file.id)
    const mime = m.file.mime
    const caption = m.text || undefined
    content = isSticker(m) ? { sticker: buf, mimetype: 'image/webp' }
      : /^image\/(jpeg|png|webp)$/.test(mime) ? { image: buf, caption, mimetype: mime }
      : mime === 'video/mp4' ? { video: buf, caption, mimetype: mime }
      : mime.startsWith('audio/') ? { audio: buf, mimetype: mime }
      : { document: buf, mimetype: mime || 'application/octet-stream', fileName: m.file.name, caption }
  }
  let sent
  // Відповідь цитатою. У групі чуже повідомлення без даних про автора процитувати не можна — там відповідь лишається зв'язком у CRM
  const q = m.replyTo?.externalId && (m.replyTo.out || !jid.endsWith('@g.us')) ? { quoted: { key: { remoteJid: jid, id: String(m.replyTo.externalId), fromMe: !!m.replyTo.out }, message: { conversation: String(m.replyTo.text ?? '') || '…' } } } : undefined
  try { sent = await r.sock.sendMessage(jid, content, q) } catch (e) { throw waErr('відправка', e) } finally { disk?.drop() }
  r.sentIds.add(sent.key.id)
  return { externalId: sent.key.id, peer: jid }
}

// ───────────────────────── Instagram Direct ─────────────────────────
// Неофіційне підключення (як застосунок Instagram на телефоні): вхід логіном і паролем, які адміністратор вводить у CRM.
// Сам Instagram обслуговує окремий процес ig-bridge.py (бібліотека instagrapi) — по одному на акаунт; тут лише обмін із ним.
// Пароль ніде не зберігається: на диск лягає тільки сесія входу.

const igFile = id => path.join(DATA, `ig-${id}.json`)
const igCursorFile = id => path.join(DATA, `ig-${id}.cursor`)
const IG_PYTHON = process.env.IG_PYTHON ?? path.join(HERE, 'ig-venv', 'bin', 'python')

function igWrite(r, obj) { try { r.igProc?.stdin.write(JSON.stringify(obj) + '\n') } catch {} }
// Акаунти Instagram стартують по черзі з паузою: одночасний вхід кількох акаунтів з однієї адреси Instagram часто відхиляє
let igNextStart = 0
// Скільки разів поспіль акаунт не піднявся з помилкою: збережений вхід стираємо лише після повторної невдачі
const igFails = new Map()

async function startInstagram(r) {
  const username = String(r.phone ?? '').replace(/^@/, '').trim().toLowerCase()
  if (!username) throw new Error('не вказано логін акаунта Instagram')
  if (!fs.existsSync(IG_PYTHON)) throw new Error('на сервері не встановлено складову для Instagram (ig-venv) — див. README сервісу')
  const wait = Math.max(0, igNextStart - Date.now())
  igNextStart = Math.max(Date.now(), igNextStart) + 25_000
  if (wait) await sleep(wait)
  if (r.stopped) return
  const proc = spawn(IG_PYTHON, [path.join(HERE, 'ig-bridge.py'), r.id, username, DATA], {
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', PYTHONUNBUFFERED: '1' }, stdio: ['pipe', 'pipe', 'pipe'],
  })
  r.igProc = proc
  r.igPending = new Map()
  // Місток міг уже завершитись (зупинка сервісу) — запис у закритий канал не повинен валити весь сервіс
  proc.stdin.on('error', () => {})
  let errTail = ''
  proc.stderr.on('data', d => { errTail = (errTail + d).slice(-600) })
  readline.createInterface({ input: proc.stdout }).on('line', async line => {
    let e
    try { e = JSON.parse(line) } catch { return }
    if (r.stopped || r.igProc !== proc) return
    if (e.ev === 'need') {
      r.pairingData = e.hint ?? null; r.error = null
      const value = await waitInput(r, e.kind === 'code' ? 'code' : 'password')
      r.pairingData = null
      if (!r.stopped && r.igProc === proc) igWrite(r, { cmd: 'input', value })
    } else if (e.ev === 'ready') {
      r.status = 'ready'; r.pairingData = null; r.error = null
      igFails.delete(r.id)
      log(`ig ${r.id}: підключено @${username}`)
    } else if (e.ev === 'avatar') {
      // Адреса фото профілю з відповіді Instagram про розмови: тримаємо в пам'яті, щоб віддати CRM на запит
      ;(r.igPics ??= new Map()).set(String(e.peer), String(e.url))
      if (r.igPics.size > 3000) r.igPics.delete(r.igPics.keys().next().value)
    } else if (e.ev === 'message') {
      ;(e.history ? pushHistory : pushEvent)({
        type: 'message', accountId: r.id, externalId: e.externalId, peer: e.peer, peerName: e.peerName ?? null, peerUsername: e.peerUsername ?? null, peerPhone: null,
        direction: e.direction, text: e.text, at: e.at, fileId: null, fileName: null, fileMime: null, fileSize: null, ...(e.history ? { history: true } : {}),
      })
    } else if (e.ev === 'sent' || e.ev === 'fail') {
      const p = r.igPending.get(e.id)
      if (p) { r.igPending.delete(e.id); if (e.ev === 'sent') p.resolve({ externalId: e.externalId, peer: e.peer }); else p.reject(new Error(e.error ?? 'Instagram не прийняв повідомлення')) }
    } else if (e.ev === 'fatal') {
      r.status = e.status === 'disabled' ? 'disabled' : 'error'; r.error = e.error ?? 'Помилка Instagram'; r.pairingData = null
      if (r.status === 'error') igFails.set(r.id, (igFails.get(r.id) ?? 0) + 1)
      log(`ig ${r.id}:`, r.error)
    } else if (e.ev === 'log') log(`ig ${r.id}:`, e.text)
  })
  proc.on('exit', code => {
    if (r.igProc !== proc) return
    r.igProc = null
    for (const p of r.igPending.values()) p.reject(new Error('Зв\'язок з Instagram перервався'))
    r.igPending.clear()
    if (r.stopped) return
    r.inputResolve = null
    if (r.status !== 'error' && r.status !== 'disabled') {
      r.status = 'error'; r.pairingData = null
      r.error = `Складова Instagram зупинилась${code ? ` (код ${code})` : ''}. Натисніть «Підключити знову»`
      log(`ig ${r.id}: процес завершився`, code, errTail.split('\n').filter(Boolean).slice(-2).join(' | ').slice(0, 300))
    }
  })
}

async function sendInstagram(r, m) {
  if (!r.igProc) throw new Error('Акаунт Instagram зараз не підключено')
  let file = null
  let text = m.text ?? ''
  // Instagram в особистих приймає з CRM лише фото; усе інше (PDF, документи, відео, великі фото) клієнт отримує посиланням
  const photo = m.file && /^image\/(jpeg|jpg|png|webp)$/.test(m.file.mime) && m.file.size <= 8 * 1024 * 1024
  if (m.file && !photo) text = withLink(m)
  if (photo) {
    const tmp = path.join(DATA, 'tmp')
    fs.mkdirSync(tmp, { recursive: true, mode: 0o700 })
    file = path.join(tmp, `${m.id}.${EXT[m.file.mime] ?? 'jpg'}`)
    if (isBig(m)) { const d = await fileToDisk(m); try { fs.copyFileSync(d.file, file) } finally { d.drop() } }
    else fs.writeFileSync(file, await downloadFromCrm(m.file.id), { mode: 0o600 })
  }
  try {
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { r.igPending.delete(m.id); reject(new Error('Instagram не відповів на відправку за 2 хвилини')) }, 120_000)
      r.igPending.set(m.id, { resolve: v => { clearTimeout(timer); resolve(v) }, reject: e => { clearTimeout(timer); reject(e) } })
      igWrite(r, { cmd: 'send', id: m.id, peer: m.peer && /^\d+$/.test(m.peer) ? m.peer : null, username: m.username ?? null, text, file, mime: file ? m.file.mime : null })
    })
  } finally { if (file) fs.rmSync(file, { force: true }) }
}

// ───────────────────────── Керування акаунтами ─────────────────────────

function startRunner(acc) {
  const r = newRunner(acc)
  runners.set(acc.id, r)
  log(`${acc.channel} ${acc.id}: запуск`)
  if (!['telegram', 'whatsapp', 'instagram'].includes(acc.channel)) { r.status = 'error'; r.error = `Канал ${acc.channel} цим сервісом не підтримується`; return r }
  const start = acc.channel === 'telegram' ? startTelegram : acc.channel === 'instagram' ? startInstagram : startWhatsApp
  start(r).catch(e => { r.status = 'error'; r.pairingData = null; r.error = `${acc.channel === 'telegram' ? tgError(e) : acc.channel === 'instagram' ? 'Instagram: ' + (e?.message ?? e) : 'Помилка WhatsApp: ' + (e?.message ?? e)}`; log(`${acc.channel} ${acc.id}:`, r.error) })
  return r
}

async function stopRunner(r, { logout = false, wipe = false } = {}) {
  r.stopped = true
  r.inputResolve?.('')
  try {
    if (r.channel === 'telegram' && r.client) {
      if (logout && r.status === 'ready') await r.client.invoke(new Api.auth.LogOut()).catch(() => {})
      await r.client.disconnect().catch(() => {})
    }
    if (r.channel === 'whatsapp' && r.sock) {
      if (logout && r.status === 'ready') await r.sock.logout().catch(() => {})
      else r.sock.end?.(undefined)
    }
    if (r.channel === 'instagram' && r.igProc) {
      const proc = r.igProc
      igWrite(r, { cmd: logout && r.status === 'ready' ? 'logout' : 'stop' })
      await Promise.race([new Promise(res => proc.once('exit', res)), sleep(logout ? 8000 : 2000)])
      try { proc.kill() } catch {}
      r.igProc = null
    }
  } catch {}
  if (wipe || logout) {
    fs.rmSync(path.join(DATA, `tg-${r.id}.session`), { force: true })
    fs.rmSync(waDir(r.id), { recursive: true, force: true })
    fs.rmSync(igFile(r.id), { force: true }); fs.rmSync(igCursorFile(r.id), { force: true })
  }
}

// Редагування вже надісланого повідомлення (CRM дозволяє це автору протягом 15 хвилин)
const editSeen = new Map()
async function editOne(ed) {
  // CRM повторює правку в кожній відповіді, доки не отримає результат, — виконуємо один раз
  if (editSeen.get(ed.id) === ed.text) return
  editSeen.set(ed.id, ed.text)
  setTimeout(() => { if (editSeen.get(ed.id) === ed.text) editSeen.delete(ed.id) }, 300_000)
  const r = runners.get(ed.accountId)
  // Невдалу правку можна повторити з тим самим текстом одразу
  const done = (ok, error, externalId) => { if (!ok) editSeen.delete(ed.id); pushEvent({ type: 'edit', accountId: ed.accountId, messageId: ed.id, ok, text: ed.text, error: error ?? null, ...(externalId ? { externalId } : {}) }) }
  if (!r || r.status !== 'ready') return done(false, 'акаунт зараз не підключено')
  try {
    if (r.channel === 'telegram') {
      const group = String(ed.peer).startsWith('-')
      const id = Number(group ? String(ed.externalId).slice(String(ed.peer).length + 1) : ed.externalId)
      const entity = await tgPeer(r, ed.peer)
      if (!entity || !Number.isFinite(id)) throw new Error('чат або повідомлення не знайдено в акаунті')
      await r.client.editMessage(entity, { message: id, text: ed.text })
    } else if (r.channel === 'whatsapp') {
      const sent = await r.sock.sendMessage(ed.peer, { text: ed.text, edit: { remoteJid: ed.peer, id: ed.externalId, fromMe: true } })
      if (sent?.key?.id) r.sentIds.add(sent.key.id)
    } else if (r.channel === 'instagram') {
      // Instagram змінювати надіслане не дає: місток прибирає старе повідомлення у клієнта й надсилає нове
      if (!r.igProc) throw new Error('акаунт Instagram зараз не підключено')
      const key = `edit-${ed.id}`
      const res = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => { r.igPending.delete(key); reject(new Error('Instagram не відповів за хвилину')) }, 60_000)
        r.igPending.set(key, { resolve: v => { clearTimeout(timer); resolve(v) }, reject: e => { clearTimeout(timer); reject(e) } })
        igWrite(r, { cmd: 'edit', id: key, peer: ed.peer, externalId: ed.externalId, text: ed.text })
      })
      return done(true, null, res.externalId)
    } else throw new Error('у цьому каналі повідомлення не змінюються')
    done(true)
  } catch (e) {
    const msg = String(e?.errorMessage ?? e?.message ?? e)
    // Текст у месенджері вже такий (правку застосовано раніше) — для CRM це успіх
    if (/MESSAGE_NOT_MODIFIED/.test(msg)) return done(true)
    log(`${r.channel} ${r.id}: повідомлення не змінено —`, msg)
    done(false, /MESSAGE_EDIT_TIME_EXPIRED/.test(msg) ? 'месенджер уже не дозволяє змінювати це повідомлення' : msg.slice(0, 200))
  }
}

// Видалення надісланого повідомлення — у клієнта теж («видалити у всіх»)
const deleteSeen = new Set()
async function deleteOne(d) {
  // CRM повторює команду в кожній відповіді, доки не отримає результат, — виконуємо один раз
  if (deleteSeen.has(d.id)) return
  deleteSeen.add(d.id)
  setTimeout(() => deleteSeen.delete(d.id), 600_000)
  const r = runners.get(d.accountId)
  const done = (ok, error) => { if (!ok) deleteSeen.delete(d.id); pushEvent({ type: 'delete', accountId: d.accountId, messageId: d.id, ok, error: error ?? null }) }
  if (!r || r.status !== 'ready') return done(false, 'акаунт зараз не підключено')
  try {
    if (r.channel === 'telegram') {
      const group = String(d.peer).startsWith('-')
      const id = Number(group ? String(d.externalId).slice(String(d.peer).length + 1) : d.externalId)
      const entity = await tgPeer(r, d.peer)
      if (!entity || !Number.isFinite(id)) throw new Error('чат або повідомлення не знайдено в акаунті')
      await r.client.deleteMessages(entity, [id], { revoke: true })
    } else if (r.channel === 'whatsapp') {
      const sent = await r.sock.sendMessage(d.peer, { delete: { remoteJid: d.peer, id: d.externalId, fromMe: true } })
      if (sent?.key?.id) r.sentIds.add(sent.key.id)
    } else if (r.channel === 'instagram') {
      if (!r.igProc) throw new Error('акаунт Instagram зараз не підключено')
      const key = `del-${d.id}`
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => { r.igPending.delete(key); reject(new Error('Instagram не відповів за хвилину')) }, 60_000)
        r.igPending.set(key, { resolve: v => { clearTimeout(timer); resolve(v) }, reject: e => { clearTimeout(timer); reject(e) } })
        igWrite(r, { cmd: 'delete', id: key, peer: d.peer, externalId: d.externalId })
      })
    } else throw new Error('у цьому каналі повідомлення не видаляються')
    done(true)
  } catch (e) {
    const msg = String(e?.errorMessage ?? e?.message ?? e)
    // Повідомлення в месенджері вже немає — для CRM це успіх
    if (/MESSAGE_ID_INVALID|MESSAGE_DELETE_FORBIDDEN.*already/i.test(msg)) return done(true)
    log(`${r.channel} ${r.id}: повідомлення не видалено —`, msg)
    done(false, /MESSAGE_DELETE_FORBIDDEN/.test(msg) ? 'месенджер уже не дозволяє видалити це повідомлення у клієнта' : msg.slice(0, 200))
  }
}

// Реакція на повідомлення клієнта (емодзі замість відповіді). emoji '' — зняти реакцію.
const reactSeen = new Map()
async function reactOne(rc) {
  // CRM повторює команду в кожній відповіді, доки не отримає результат, — виконуємо один раз
  if (reactSeen.get(rc.id) === rc.emoji) return
  reactSeen.set(rc.id, rc.emoji)
  setTimeout(() => { if (reactSeen.get(rc.id) === rc.emoji) reactSeen.delete(rc.id) }, 300_000)
  const r = runners.get(rc.accountId)
  const done = (ok, error) => { if (!ok) reactSeen.delete(rc.id); pushEvent({ type: 'react', accountId: rc.accountId, messageId: rc.id, ok, emoji: rc.emoji, error: error ?? null }) }
  if (!r || r.status !== 'ready') return done(false, 'акаунт зараз не підключено')
  try {
    if (r.channel === 'telegram') {
      const group = String(rc.peer).startsWith('-')
      const id = Number(group ? String(rc.externalId).slice(String(rc.peer).length + 1) : rc.externalId)
      const entity = await tgPeer(r, rc.peer)
      if (!entity || !Number.isFinite(id)) throw new Error('чат або повідомлення не знайдено в акаунті')
      // Telegram знає сердечко без варіаційного селектора
      await r.client.invoke(new Api.messages.SendReaction({ peer: entity, msgId: id, reaction: rc.emoji ? [new Api.ReactionEmoji({ emoticon: rc.emoji.replace(/\uFE0F/g, '') })] : [] }))
    } else if (r.channel === 'whatsapp') {
      if (String(rc.peer).endsWith('@g.us')) throw new Error('у групових чатах реакції не ставляться')
      const sent = await r.sock.sendMessage(rc.peer, { react: { text: rc.emoji, key: { remoteJid: rc.peer, id: rc.externalId, fromMe: false } } })
      if (sent?.key?.id) r.sentIds.add(sent.key.id)
    } else throw new Error('у цьому каналі реакцій немає')
    done(true)
  } catch (e) {
    const msg = String(e?.errorMessage ?? e?.message ?? e)
    if (/MESSAGE_NOT_MODIFIED/.test(msg)) return done(true)
    log(`${r.channel} ${r.id}: реакцію не поставлено —`, msg)
    done(false, /REACTION_INVALID/.test(msg) ? 'Telegram не приймає цю реакцію в цьому чаті' : /MESSAGE_ID_INVALID/.test(msg) ? 'повідомлення вже немає в месенджері' : msg.slice(0, 200))
  }
}

async function sendOne(m) {
  const r = runners.get(m.accountId)
  if (!r || r.status !== 'ready') { pushEvent({ type: 'status', accountId: m.accountId, messageId: m.id, status: 'failed', error: 'Акаунт зараз не підключено' }); return }
  // Пауза між відправками з одного акаунта — щоб не виглядати як розсилка
  const wait = r.lastSendAt + 1500 - Date.now()
  if (wait > 0) await sleep(wait)
  try {
    const res = r.channel === 'telegram' ? await sendTelegram(r, m) : r.channel === 'instagram' ? await sendInstagram(r, m) : await sendWhatsApp(r, m)
    r.lastSendAt = Date.now()
    pushEvent({ type: 'status', accountId: m.accountId, messageId: m.id, status: 'sent', externalId: res.externalId, peer: res.peer })
  } catch (e) {
    const msg = String(e?.errorMessage ?? e?.message ?? e)
    const text = /FLOOD|PEER_FLOOD/.test(msg) ? 'Telegram тимчасово обмежив відправку з цього акаунта (забагато повідомлень незнайомим людям)'
      : /PRIVACY/.test(msg) ? 'Користувач заборонив писати йому незнайомим' : msg
    log(`${r.channel} ${r.id}: не надіслано —`, e?.logDetail ?? msg)
    pushEvent({ type: 'status', accountId: m.accountId, messageId: m.id, status: 'failed', error: text.slice(0, 300) })
  }
}

let online = null
let slowBusy = 0

// Планове перезавантаження. Пам'ять сервісу поступово росте, і раніше він раз на ~15 годин падав посеред дня.
// Тепер сам перезапускається вночі (04:00–05:00 за Києвом), коли нічого не надсилається: це 5 секунд замість аварії.
// Якщо пам'ять підійшла до межі раніше — перезапуск одразу, не чекаючи ночі.
const STARTED_AT = Date.now()
function restartDue() {
  const heap = process.memoryUsage().heapUsed / 1048576
  if (heap > 1250) return `пам'ять ${Math.round(heap)} МБ — біля межі`
  const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Europe/Kyiv' }).format(new Date()))
  if (hour === 4 && Date.now() - STARTED_AT > 6 * 3600_000 && slowBusy === 0 && events.length === 0) return `нічне планове, пам'ять ${Math.round(heap)} МБ`
  return null
}
// Сторож: якщо коло обміну з CRM не завершується 5 хвилин (завис один із кроків) — сервіс завершується, systemd запускає його знову.
// Без цього один завислий крок зупиняв і прийом, і відправку повідомлень, доки хтось не помітить
let loopAt = Date.now(), loopStep = 'запуск'
setInterval(() => {
  if (Date.now() - loopAt < 5 * 60_000) return
  log(`обмін із CRM завис на кроці «${loopStep}» (${Math.round((Date.now() - loopAt) / 1000)} с) — перезапуск сервісу`)
  process.exit(1)
}, 30_000).unref()
async function sync() {
  // CRM приймає до 200 подій за раз — решта чекає наступного кола, а не губиться
  // Відновлена стара переписка йде меншими порціями, щоб CRM встигала її розкласти
  const batch = events.splice(0, events.slice(0, 200).some(e => e.history) ? 10 : 200)
  // Перелік ніків просимо, коли є що розкладати, і раз на 10 хвилин — поки є відкладені розмови
  const wantIgNicks = (historyHold.length > 0 && Date.now() - igNicksAt > 10 * 60_000) || (parked.length > 0 && Date.now() - parkedCheckAt > 10 * 60_000)
  if (wantIgNicks) parkedCheckAt = Date.now()
  const pics = avatarResults.splice(0, 4)
  const accounts = [...runners.values()].map(r => ({
    id: r.id, status: r.status, pairingData: r.pairingData, error: r.error, phone: r.phone,
    consumedInput: r.consumedInput, loggedOut: r.loggedOut,
    ...(r.importState ? { import: r.importState } : {}),
  }))
  let data
  try {
    loopStep = 'обмін із CRM'
    const res = await fetch(`${CRM_URL}/api/chat/worker/sync`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${SECRET}` },
      body: JSON.stringify({ accounts, events: batch, avatars: pics, caps: ['edit', 'edit-instagram', 'media', 'react', 'delete', 'reply', 'deal-history'], ...(wantIgNicks ? { wantIgNicks: true } : {}) }), signal: AbortSignal.timeout(25_000),
    })
    if (!res.ok) throw new Error(`CRM відповіла ${res.status}${res.status === 401 ? ' — CHAT_WORKER_SECRET не збігається з тим, що в CRM' : ''}`)
    data = await res.json()
    if (online !== true) { online = true; log('зв\'язок із CRM є') }
  } catch (e) {
    events = batch.concat(events)
    avatarResults = pics.concat(avatarResults).slice(0, 20)
    if (online !== false) { online = false; log('немає зв\'язку з CRM:', e?.message ?? e) }
    return
  }
  if (Array.isArray(data.igNicks)) { igNicks = new Set(data.igNicks.map(n => String(n).toLowerCase())); igNicksAt = Date.now(); igNicksAsked = 0 }
  else if (wantIgNicks) igNicksAsked++
  if (Array.isArray(data.igNicks) || (historyHold.length && igNicks && Date.now() - igNicksAt < 10 * 60_000)) releaseHistory()
  // CRM старішої версії переліку не дає — тоді віддаємо все, вона розбере сама
  else if (historyHold.length && igNicksAsked >= 3) { igNicksAsked = 0; releaseHistory(true) }
  // Події, які CRM не змогла зберегти (збій бази), пробуємо ще — до 5 разів кожну
  if (Array.isArray(data.rejected) && data.rejected.length) {
    const again = data.rejected.map(i => batch[i]).filter(Boolean).map(e => ({ ...e, _try: (e._try ?? 0) + 1 })).filter(e => e._try <= 5)
    if (again.length) events = again.concat(events)
    log(`CRM не зберегла ${data.rejected.length} подій — повторю ${again.length}`)
  }
  for (const r of runners.values()) {
    if (r.consumedInput) r.consumedInput = false
    if (r.loggedOut) { runners.delete(r.id) }
  }

  if (data.telegramApp?.apiId && data.telegramApp?.apiHash && !process.env.TG_API_ID) {
    TG_API_ID = Number(data.telegramApp.apiId); TG_API_HASH = String(data.telegramApp.apiHash)
  }

  const ids = new Set(data.accounts.map(a => a.id))
  // Акаунт видалили в CRM — виходимо й стираємо збережений вхід
  for (const r of [...runners.values()]) {
    if (!ids.has(r.id)) {
      await stopRunner(r, { logout: true }); runners.delete(r.id)
      // Акаунт видалено з CRM — прибираємо і його проксі, «телефон» та довідник співрозмовників
      for (const ext of ['proxy', 'device.json', 'users.json', 'history']) fs.rmSync(path.join(DATA, `ig-${r.id}.${ext}`), { force: true })
      dropParked(r.id)
      log(`${r.channel} ${r.id}: видалено`)
    }
  }
  for (const a of data.accounts) {
    let r = runners.get(a.id)
    if (a.wantLogout) {
      if (r) await stopRunner(r, { logout: true })
      else { fs.rmSync(path.join(DATA, `tg-${a.id}.session`), { force: true }); fs.rmSync(waDir(a.id), { recursive: true, force: true }); fs.rmSync(igFile(a.id), { force: true }); fs.rmSync(igCursorFile(a.id), { force: true }) }
      r = r ?? newRunner(a)
      r.stopped = true; r.status = 'disabled'; r.error = null; r.pairingData = null; r.loggedOut = true
      runners.set(a.id, r)
      log(`${a.channel} ${a.id}: вихід з акаунта`)
      continue
    }
    if (!r) {
      // Після перезапуску сервісу підключені акаунти піднімаються самі; вимкнені й з помилкою чекають «Підключити знову»
      if (a.status !== 'disabled' && a.status !== 'error') startRunner(a)
      continue
    }
    // «Підключити знову» в CRM
    if (a.status === 'pairing' && (r.status === 'error' || r.status === 'disabled')) {
      // Instagram: після тимчасової помилки пробуємо зі збереженим входом; стираємо його, лише якщо сеанс завершено або помилка повторилась
      const wipeIg = r.channel === 'instagram' && (r.status === 'disabled' || (igFails.get(r.id) ?? 0) >= 2)
      if (wipeIg) igFails.delete(r.id)
      await stopRunner(r, { wipe: r.channel === 'whatsapp' || wipeIg })
      startRunner(a)
      continue
    }
    // Код / пароль CRM віддає один раз і одразу стирає у себе: якщо сервіс його ще не чекає — тримаємо в пам'яті до 2 хв
    if (a.pairingInput) {
      let input = a.pairingInput
      a.pairingInput = null
      if (r.inputResolve) {
        const resolve = r.inputResolve
        r.inputResolve = null; r.consumedInput = true; r.error = null; r.status = 'pairing'
        resolve(input)
      } else { r.pendingInput = input; r.pendingInputAt = Date.now() }
      input = null
    }
  }
  // «Зберігати всі особисті чати» (вмикає власник для окремого акаунта Telegram): повний імпорт історії 1:1
  for (const a of data.accounts) {
    const r = runners.get(a.id)
    if (!r || r.channel !== 'telegram') continue
    const gen = Number(a.importGen ?? 0) || 0
    // Власник стер «Без ліда» — старий прогрес більше не правда; наступне ввімкнення імпортує з нуля
    if (r.importGen !== undefined && r.importGen !== gen && !r.importRunning) r.importState = null
    r.saveAll = !!a.saveAll; r.saveGroups = !!a.saveAll && !!a.saveGroups; r.importGen = gen
    if (r.saveAll && r.status === 'ready' && r.client && !r.importRunning) tgImportAll(r)
    if (r.saveAll && r.status === 'ready' && r.client) tgCensus(r)
  }
  // Які групові чати слухати (точка розширення: за замовчуванням CRM повертає порожній перелік)
  if (Array.isArray(data.linkedChats)) linked = new Set(data.linkedChats.map(c => `${c.accountId}:${c.peer}`))
  // Кнопка «Підтягнути історію чату» в картці угоди
  for (const h of data.dealHistory ?? []) {
    const r = runners.get(h.accountId)
    if (r?.status === 'ready') queueDealBackfill(r, h)
  }
  for (const a of data.avatarQueries ?? []) {
    const r = runners.get(a.accountId)
    if (!r || r.status !== 'ready') continue
    fetchAvatar(r, a.peer)
      .then(b64 => avatarResults.push({ accountId: a.accountId, peer: a.peer, data: b64 }))
      .catch(e => { log(`${r.channel} ${r.id}: фото профілю не отримано —`, e?.errorMessage ?? e?.message ?? e); avatarResults.push({ accountId: a.accountId, peer: a.peer, data: null }) })
  }
  for (const m of data.outbox ?? []) {
    // Великий файл вантажиться в месенджер хвилинами — у фоні, щоб решта повідомлень і зв'язок із CRM не чекали
    if (isBig(m)) sendOne(m).catch(e => log('великий файл: ', e?.message ?? e))
    else { loopStep = `відправка (${runners.get(m.accountId)?.channel ?? '?'})`; await sendOne(m) }
  }
  for (const ed of data.edits ?? []) { loopStep = 'редагування'; await editOne(ed) }
  for (const rc of data.reacts ?? []) { loopStep = 'реакція'; await reactOne(rc) }
  for (const d of data.deletes ?? []) { loopStep = 'видалення'; await deleteOne(d) }
  loopStep = 'решта кроків обміну'
  queueMedia(data.media)
}

// Раз на пів години — рядок про пам'ять сервісу: скільки зайнято і скільки записів тримає кожен список.
// Лише числа, без текстів повідомлень: за ними видно, що саме росте, якщо пам'ять закінчується
let memAt = 0
function memReport() {
  if (Date.now() - memAt < 30 * 60_000) return
  memAt = Date.now()
  try {
    const mb = n => Math.round(n / 1048576)
    const m = process.memoryUsage()
    const size = v => { try { return v == null ? '-' : typeof v.size === 'number' ? v.size : typeof v.length === 'number' ? v.length : Object.keys(v).length } catch { return '?' } }
    const lists = { events, historyHold, parked, knownCache, mediaDone, membersCache, groupSent, editSeen, reactSeen, deleteSeen, avatarResults }
    const per = [...runners.values()].map(r => {
      const c = r.client, s = r.sock
      const parts = [`sent ${size(r.sentIds)}`]
      if (c) parts.push(`розмов ${size(r.dialogs)}/${size(r.allDialogs)}`, `кеш ${size(c._entityCache?.cache ?? c._entityCache)}`, `обробників ${size(c._eventBuilders)}`, `очікує ${size(c._sender?._pendingState?._pending)}`)
      if (s) parts.push(`слухачів ${s.ev?.listenerCount?.('messages.upsert') ?? '-'}`)
      if (r.igPics || r.igPending) parts.push(`ig ${size(r.igPics)}/${size(r.igPending)}`)
      return `${r.channel} ${String(r.id).slice(-4)}: ${parts.join(', ')}`
    })
    log(`пам'ять: усього ${mb(m.rss)} МБ, об'єкти ${mb(m.heapUsed)}/${mb(m.heapTotal)} МБ, поза ними ${mb(m.external)} МБ (буфери ${mb(m.arrayBuffers)} МБ), ресурсів ${process.getActiveResourcesInfo?.().length ?? '-'} · ` +
      Object.entries(lists).filter(([, v]) => size(v) > 0).map(([k, v]) => `${k} ${size(v)}`).join(', ') + ' · ' + per.join(' | '))
  } catch (e) { log("пам'ять: не вдалося порахувати —", e?.message ?? e) }
}

async function main() {
  loadParked()
  // Лише адреса без логіна / пароля в URL, якщо їх туди колись впишуть
  log(`Сервіс месенджерів ${APP_NAME} → ${(() => { try { return new URL(CRM_URL).origin } catch { return 'CRM' } })()}`)
  for (;;) {
    memReport()
    loopAt = Date.now()
    await sync().catch(e => log('помилка обміну:', e?.message ?? e))
    const why = restartDue()
    if (why) { log(`планове перезавантаження сервісу (${why})`); process.kill(process.pid, 'SIGTERM'); await sleep(60_000); process.exit(0) }
    await sleep(events.length ? 500 : POLL_MS)
  }
}

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => {
    log('зупинка…')
    for (const r of runners.values()) await stopRunner(r).catch(() => {})
    process.exit(0)
  })
}
process.on('unhandledRejection', e => log('необроблена помилка:', e?.message ?? e))

main()
