// Viber: особистий акаунт підключається як «Viber для комп'ютера» — офіційна програма Viber працює на сервері
// на віртуальному екрані (Xvfb), а CRM показує її QR-код для входу. Свого API для особистих акаунтів Viber не дає.
// У кожного акаунта своя домашня тека (вхід зберігається між перезапусками) і свій номер екрана.
// Модуль відповідає за підключення (запуск програми, QR-код у CRM, вхід і вихід) та за відправку тексту.
// База повідомлень Viber на диску зашифрована, тому її сервіс не читає. Вхідні беремо так само, як їх бачить людина:
// раз на пів хвилини сервіс дивиться в список чатів і відкриває ті, де є непрочитані (сповіщення Viber через приватну шину
// D-Bus — vb-notify.py — лише прискорюють перевірку), і розпізнає повідомлення з екрана (OCR). Номер співрозмовника — з плашки
// «немає у ваших контактах», із шапки чату або з пам'яті «ім'я → номер», яку сервіс веде, коли пише з CRM.
// Так само «Підтягнути історію чату»: чат відкривається за номером, сервіс гортає його вгору й читає всі повідомлення.
// Відправка робить те саме, що людина: відкриває чат за номером (посилання viber://chat), вставляє текст і тисне Enter.
// Щоб текст не пішов у чужий чат, перед кожною відправкою програма переводиться на «порожній» екран без поля вводу,
// і текст вставляється лише після того, як на екрані справді відкрився інший чат.
import fs from 'node:fs'
import path from 'node:path'
import { spawn, execFile } from 'node:child_process'
import readline from 'node:readline'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

let DATA = '', log = () => {}, pushEvent = () => {}, upload = null, uploadBig = null, MAX_FILE = 4 * 1024 * 1024
const sleep = ms => new Promise(r => setTimeout(r, ms))
const VIBER_DIR = process.env.VIBER_DIR || '/opt/viber'
const PAIR_MIN = 15

export function initViber(ctx) {
  DATA = ctx.DATA; log = ctx.log
  if (ctx.pushEvent) pushEvent = ctx.pushEvent
  upload = ctx.uploadToCrm ?? null; uploadBig = ctx.uploadBigToCrm ?? null
  if (ctx.MAX_FILE) MAX_FILE = ctx.MAX_FILE
}
const NOTIFY_PY = path.join(path.dirname(fileURLToPath(import.meta.url)), 'vb-notify.py')

const homeDir = id => path.join(DATA, `vb-${id}.home`)
export function wipeViber(id) { fs.rmSync(homeDir(id), { recursive: true, force: true }) }

/** Тека акаунта, яку Viber створює після входу (~/.ViberPC/<номер>/viber.db). null — входу ще немає. */
function loginDb(id) {
  const root = path.join(homeDir(id), '.ViberPC')
  try {
    for (const d of fs.readdirSync(root, { withFileTypes: true })) {
      if (!d.isDirectory()) continue
      const db = path.join(root, d.name, 'viber.db')
      if (fs.existsSync(db)) return { db, phone: /^\d{8,15}$/.test(d.name) ? `+${d.name}` : null }
    }
  } catch {}
  return null
}
export const hasViberLogin = id => !!loginDb(id)

const run = (cmd, args, env, opts = {}) => new Promise((resolve, reject) => {
  execFile(cmd, args, { env, timeout: 15_000, maxBuffer: 8 * 1024 * 1024, ...opts }, (err, stdout) => err ? reject(err) : resolve(stdout))
})

// Номери екранів: 110 і далі, по одному на акаунт
const displays = new Map()
function displayFor(id) {
  if (!displays.has(id)) { let n = 110; const used = new Set(displays.values()); while (used.has(n) || fs.existsSync(`/tmp/.X11-unix/X${n}`)) n++; displays.set(id, n) }
  return displays.get(id)
}

async function startDisplay(id) {
  const n = displayFor(id)
  const x = spawn(process.env.XVFB_BIN || 'Xvfb', [`:${n}`, '-screen', '0', '1280x900x24', '-nolisten', 'tcp'], { stdio: 'ignore' })
  let failed = null
  x.once('error', e => { failed = e }); x.once('exit', code => { failed = failed ?? new Error(`код ${code}`) })
  await sleep(1200)
  if (failed) { displays.delete(id); throw new Error(`на сервері не запустився віртуальний екран (Xvfb: ${failed.message})`) }
  return { proc: x, name: `:${n}` }
}

/** Вікно входу Viber на екрані: положення й розмір. null — вікна немає. */
async function loginWindow(env) {
  let ids = []
  try { ids = (await run('xdotool', ['search', '--onlyvisible', '--class', 'Viber'], env)).split('\n').filter(Boolean) } catch { return null }
  for (const w of ids) {
    try {
      const g = Object.fromEntries((await run('xdotool', ['getwindowgeometry', '--shell', w], env)).split('\n').filter(Boolean).map(l => l.split('=')))
      const win = { x: +g.X, y: +g.Y, w: +g.WIDTH, h: +g.HEIGHT }
      if (win.w >= 900 && win.h >= 600) return win
    } catch {}
  }
  return null
}

/** QR-код із вікна входу як картинка для CRM. У вікні входу код стоїть праворуч, на тому самому місці. */
async function qrPicture(env, win) {
  const left = win.x + Math.round(win.w * 0.648), top = win.y + Math.round(win.h * 0.297), size = Math.round(win.w * 0.234)
  const png = await run('sh', ['-c', `xwd -root -silent | xwdtopnm 2>/dev/null | pnmcut -left ${left} -top ${top} -width ${size} -height ${size} | pnmtopng`], env, { encoding: 'buffer' })
  if (!png || png.length < 500) return null
  return { url: `data:image/png;base64,${png.toString('base64')}`, cx: left + Math.round(size / 2), cy: top + Math.round(size / 2) }
}

export function stopViber(r) {
  const v = r.vb; r.vb = null
  if (!v) return
  clearTimeout(v.pollTimer)
  const procs = [v.app, v.x?.proc, v.notify, v.bus]
  for (const p of procs) { try { p?.kill('SIGTERM') } catch {} }
  setTimeout(() => { for (const p of procs) { try { p?.kill('SIGKILL') } catch {} } }, 4000)
  displays.delete(r.id)
}

export async function startViber(r) {
  if (!fs.existsSync(path.join(VIBER_DIR, 'Viber'))) throw new Error('на сервері не встановлено програму Viber — див. README сервісу')
  r.status = 'pairing'; r.error = null; r.pairingData = null
  const home = homeDir(r.id)
  fs.mkdirSync(path.join(home, 'run'), { recursive: true, mode: 0o700 })
  // Замки попереднього запуску: після аварійної зупинки Viber інакше вважає, що вже працює
  try { for (const f of fs.readdirSync(path.join(home, '.ViberPC'))) if (/\.lock$/.test(f)) fs.rmSync(path.join(home, '.ViberPC', f), { force: true }) } catch {}
  const x = await startDisplay(r.id)
  const env = { ...process.env, HOME: home, DISPLAY: x.name, QT_QPA_PLATFORM: 'xcb', XDG_RUNTIME_DIR: path.join(home, 'run'), XDG_CONFIG_HOME: path.join(home, '.config'), XDG_DATA_HOME: path.join(home, '.local/share'), XDG_CACHE_HOME: path.join(home, '.cache'), ...(process.env.VIBER_NO_SANDBOX === '1' ? { QTWEBENGINE_DISABLE_SANDBOX: '1' } : {}) }
  // Приватна шина D-Bus акаунта і наш сервер сповіщень на ній — до запуску Viber, щоб він їх побачив
  const { bus, notify } = await startNotify(r, env).catch(e => { log(`vb ${r.id}: сповіщення не запущено — ${e?.message ?? e}`); return {} })
  const app = spawn(path.join(VIBER_DIR, 'Viber'), [], { cwd: VIBER_DIR, env, stdio: 'ignore' })
  let exited = null
  app.once('error', e => { exited = e.message }); app.once('exit', code => { exited = exited ?? `код ${code}` })
  r.vb = { app, x, env, bus, notify }
  const started = Date.now()
  let wasReady = false, lastClick = 0
  try {
    while (!r.stopped) {
      if (exited) throw new Error(`програма Viber на сервері зупинилась (${exited}). Натисніть «Підключити знову»`)
      const login = loginDb(r.id)
      if (login) {
        if (!wasReady) {
          wasReady = true
          r.status = 'ready'; r.pairingData = null; r.error = null
          if (login.phone) r.phone = login.phone
          log(`vb ${r.id}: підключено ${r.phone ?? ''}`)
          startPolling(r)
        }
        await sleep(10_000)
        continue
      }
      if (wasReady) throw new Error('Viber завершив сеанс цього комп\'ютера (вихід з телефона або з іншого пристрою). Натисніть «Підключити знову» і відскануйте QR-код')
      if (Date.now() - started > PAIR_MIN * 60_000) throw new Error(`QR-код не відскановано за ${PAIR_MIN} хвилин. Натисніть «Підключити знову»`)
      const win = await loginWindow(env)
      if (win) {
        const qr = await qrPicture(env, win).catch(() => null)
        if (qr) {
          // Код у Viber живе недовго: раз на 40 с тиснемо на нього — прострочений оновлюється, чинний лишається
          if (Date.now() - lastClick > 40_000) { lastClick = Date.now(); await run('xdotool', ['mousemove', String(qr.cx), String(qr.cy), 'click', '1', 'mousemove', String(win.x + 300), String(win.y + win.h - 30)], env).catch(() => {}); await sleep(2500); const fresh = await qrPicture(env, win).catch(() => null); if (fresh) qr.url = fresh.url }
          r.pairingData = qr.url; r.status = 'qr'; r.error = null
        }
      }
      await sleep(4000)
    }
  } finally {
    if (!r.stopped) stopViber(r)
  }
}

// ───────── Відправка ─────────

// Номер, якого у Viber бути не може: його екран («немає у Viber», без поля вводу) — безпечна точка перед кожною відправкою
const NEUTRAL = '380000000000'
const PURPLE = [115, 96, 242]
const near = (p, c, d = 14) => Math.abs(p[0] - c[0]) <= d && Math.abs(p[1] - c[1]) <= d && Math.abs(p[2] - c[2]) <= d

/** Знімок екрана як масив пікселів. */
export async function screen(env) {
  const buf = await run('sh', ['-c', 'xwd -root -silent | xwdtopnm 2>/dev/null'], env, { encoding: 'buffer', maxBuffer: 48 * 1024 * 1024 })
  const head = /^P6\s+(\d+)\s+(\d+)\s+(\d+)\s/.exec(buf.subarray(0, 40).toString('latin1'))
  if (!head) throw new Error('не вдалося зняти екран Viber')
  // xwdtopnm віддає по два байти на колір, коли максимум більший за 255, — беремо старший байт
  const w = +head[1], h = +head[2], off = head[0].length, n = +head[3] > 255 ? 2 : 1
  return { w, h, at: (x, y) => { const i = off + (y * w + x) * 3 * n; return [buf[i], buf[i + n], buf[i + 2 * n]] } }
}
/** Суцільна фіолетова кнопка в прямокутнику: центр найдовшої смуги (не коротшої за min пікселів) або null. */
function purpleButton(s, x0, y0, x1, y1, min = 50) {
  let best = null
  for (let y = y0; y < y1; y += 3) {
    let run = 0
    for (let x = x0; x <= x1; x++) {
      if (x < x1 && near(s.at(x, y), PURPLE)) { run++; continue }
      if (run >= min && (!best || run > best.len)) best = { len: run, x: x - Math.round(run / 2), y }
      run = 0
    }
  }
  return best
}
/** Скільки пікселів відрізняється у прямокутнику між двома знімками. */
function diff(a, b, x0, y0, x1, y1) {
  let n = 0
  for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) { const p = a.at(x, y), q = b.at(x, y); if (Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2]) > 60) n++ }
  return n
}
const key = (env, ...keys) => run('xdotool', ['key', ...keys], env)
const click = (env, x, y) => run('xdotool', ['mousemove', String(x), String(y), 'click', '1'], env)
const openChat = (env, digits) => run(path.join(VIBER_DIR, 'Viber'), [`viber://chat?number=%2B${digits}`], env, { cwd: VIBER_DIR, timeout: 20_000 }).catch(() => {})

/** Головне вікно Viber. */
async function mainWindow(env) {
  const win = await loginWindow(env)
  if (!win) throw new Error('вікно Viber на сервері не знайдено — натисніть «Підключити знову»')
  return win
}
/** Закриває вікна-підказки поверх програми (синхронізація історії, попередження). true — екран вільний. */
async function clearModals(env, win) {
  const dimmed = s => { const p = s.at(win.x + 4, win.y + 400); return p[0] + p[1] + p[2] < 500 }
  for (let i = 0; i < 5; i++) {
    let s = await screen(env)
    if (!dimmed(s)) return true
    await key(env, 'Escape'); await sleep(900)
    s = await screen(env)
    if (!dimmed(s)) return true
    // «Синхронізувати історію чатів?» — закриваємо хрестиком (історію на сервер не тягнемо), далі підтвердження «Так»
    if (purpleButton(s, win.x + 440, win.y + 510, win.x + 660, win.y + 545, 40)) await click(env, win.x + 716, win.y + 246)
    else { const b = purpleButton(s, win.x + 300, win.y + 360, win.x + 800, win.y + 620, 30); if (b) await click(env, b.x, b.y) }
    await sleep(1300)
  }
  return false
}
// Центральна колонка вікна: шапка чату, картка «немає у Viber», поле вводу (координати від лівого верхнього кута вікна)
const HEAD = [370, 45, 690, 108], CARD = [330, 400, 760, 560], INPUT = [420, 725, 760, 778], BODY = [310, 180, 760, 700]
/** Кнопка мікрофона в рядку вводу (нижче за кнопку бічної панелі помічника). */
export function inputMark(s, win) {
  let n = 0
  for (let y = win.y + 756; y <= win.y + 768; y++) for (let x = win.x + 300; x < win.x + win.w - 5; x++) if (near(s.at(x, y), PURPLE)) n++
  return n
}
export const hasInput = (s, win) => inputMark(s, win) >= 100
const box = (win, b) => [win.x + b[0], win.y + b[1], win.x + b[2], win.y + b[3]]

/** У відкритому чаті: вставляє текст у поле вводу й надсилає; кожен крок звіряється з екраном. */
export async function typeAndSend(env, win, text) {
  // 3. Текст — через буфер обміну (набір клавішами псує кирилицю), і лише якщо він справді з'явився в полі вводу
  await click(env, win.x + 470, win.y + 754); await sleep(500)
  const empty = await screen(env)
  const clip = spawn('xclip', ['-selection', 'clipboard'], { env, stdio: ['pipe', 'ignore', 'ignore'] })
  clip.on('error', () => {})
  clip.stdin.end(text)
  try {
    await sleep(500)
    await key(env, 'ctrl+v'); await sleep(1100)
    const typed = await screen(env)
    if (diff(empty, typed, ...box(win, INPUT)) < 20) throw new Error('Viber не прийняв текст у поле вводу — повідомлення не надіслано')
    await key(env, 'Return'); await sleep(2200)
    const after = await screen(env)
    if (diff(empty, after, ...box(win, INPUT)) > 20 || diff(typed, after, ...box(win, BODY)) < 20) {
      // Текст лишився в полі — прибираємо, щоб він не пішов наступному адресатові
      await key(env, 'ctrl+a', 'BackSpace').catch(() => {})
      throw new Error('Viber не підтвердив відправку — перевірте чат на телефоні, перш ніж надсилати ще раз')
    }
  } finally {
    try { clip.kill() } catch {}
    spawn('sh', ['-c', 'printf "" | xclip -selection clipboard -loops 1'], { env, stdio: 'ignore' }).on('error', () => {})
  }
}

let chain = Promise.resolve()
const exclusive = fn => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p }

async function sendNow(r, m) {
  const env = r.vb?.env
  if (!env) throw new Error('Viber на сервері не запущено — натисніть «Підключити знову»')
  if (m.file) throw new Error('у Viber із CRM іде лише текст — файл надішліть з телефона')
  const text = String(m.text ?? '').trim()
  if (!text) throw new Error('порожнє повідомлення')
  const digits = String(m.peer && !String(m.peer).startsWith('pending:') ? m.peer : m.phone ?? String(m.peer ?? '').replace(/^pending:/, '')).replace(/\D/g, '')
  if (digits.length < 9 || digits.length > 15) throw new Error('у клієнта не вказано номер телефону для Viber')
  if (digits === NEUTRAL) throw new Error('некоректний номер телефону')
  const win = await mainWindow(env)
  if (!(await clearModals(env, win))) throw new Error('Viber на сервері показує вікно, яке не вдалося закрити — відкрийте Viber на телефоні й перевірте акаунт')
  // 1. Безпечна точка: екран без поля вводу
  await openChat(env, NEUTRAL); await sleep(2500)
  let base = await screen(env)
  for (let i = 0; i < 4 && !purpleButton(base, ...box(win, CARD)); i++) { await sleep(1500); base = await screen(env) }
  if (!purpleButton(base, ...box(win, CARD))) throw new Error('Viber на сервері не відповідає на команди — спробуйте ще раз за хвилину')
  // 2. Чат клієнта: шапка має змінитись, а картки «немає у Viber» бути не повинно
  await openChat(env, digits)
  let cur = null, opened = false
  for (let i = 0; i < 8; i++) {
    await sleep(1500); cur = await screen(env)
    if (diff(base, cur, ...box(win, HEAD)) > 25) { opened = true; break }
  }
  if (!opened) throw new Error(`Viber не відкрив чат із +${digits} (некоректний номер?)`)
  await sleep(1200); cur = await screen(env)
  // Чи є поле вводу, видно з круглої кнопки мікрофона праворуч від нього. Фіолетові бульбашки наших же повідомлень
  // у чаті за кнопку «Viber Out» не рахуємо: «немає у Viber» — лише коли поля вводу немає зовсім
  if (!hasInput(cur, win)) {
    await sleep(1500); cur = await screen(env)
    if (!hasInput(cur, win)) throw new Error(purpleButton(cur, ...box(win, CARD)) ? `Номер +${digits} не зареєстрований у Viber` : `Viber не показав поле вводу в чаті з +${digits} — повідомлення не надіслано`)
  }
  // Ім'я з шапки → номер: якщо клієнт збережений у контактах, у його чаті Viber номера не показує, а відповідь упізнаємо за іменем
  await shot(env).then(s => ocr(env, s, ...box(win, NAME))).then(t => rememberPeer(r, t.split('\n')[0]?.replace(/[^\p{L}\p{N}+ .'’-]/gu, '').replace(/\s+[^\p{L}\p{N}]*$/u, '').trim(), digits)).catch(() => {})
  try { await typeAndSend(env, win, text) } finally { openChat(env, NEUTRAL) }  // після відправки — знову на безпечний екран
  log(`vb ${r.id}: надіслано на +${digits.slice(0, 5)}…`)
  return { externalId: `vb-${Date.now()}`, peer: digits }
}

export function sendViber(r, m) { return exclusive(() => sendNow(r, m)) }


// ───────── Вхідні ─────────

async function startNotify(r, env) {
  const sock = path.join(env.XDG_RUNTIME_DIR, 'bus')
  try { fs.rmSync(sock, { force: true }) } catch {}
  const bus = spawn('dbus-daemon', ['--session', '--nofork', '--nopidfile', `--address=unix:path=${sock}`], { env, stdio: 'ignore' })
  bus.on('error', () => {})
  for (let i = 0; i < 30 && !fs.existsSync(sock); i++) await sleep(100)
  if (!fs.existsSync(sock)) { try { bus.kill() } catch {}; throw new Error('шина D-Bus не запустилась') }
  env.DBUS_SESSION_BUS_ADDRESS = `unix:path=${sock}`
  const notify = spawn('python3', [NOTIFY_PY], { env, stdio: ['pipe', 'pipe', 'ignore'] })
  notify.on('error', e => log(`vb ${r.id}: сервер сповіщень — ${e.message}`))
  notify.stdin.on('error', () => {})
  readline.createInterface({ input: notify.stdout }).on('line', line => {
    let n = null
    try { n = JSON.parse(line) } catch { return }
    if (n?.ready) { log(`vb ${r.id}: сповіщення Viber слухаємо`); return }
    if (n?.id) onNotify(r, n).catch(e => log(`vb ${r.id}: вхідне не оброблено — ${e?.message ?? e}`))
  })
  return { bus, notify }
}

const plain = t => String(t ?? '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&').trim()

// ───────── Читання чату з екрана ─────────
// Повідомлення беремо з того, що Viber показує у відкритому чаті: бульбашки співрозмовника білі й притиснуті ліворуч,
// наші — фіолетові праворуч. Кожну бульбашку розпізнає tesseract (українська, російська, англійська), час — з її нижнього рядка,
// дату — з плашок «Today» / «Yesterday» / «December 15» між бульбашками. Файли, фото й голосові приходять лише підписом, якщо він є.

const WHITE = [255, 255, 255]
// Ім'я й номер у шапці чату (без кнопок праворуч)
const NAME = [370, 45, 590, 108]
const BANNER = [50, 37, 133]   // плашка «… is not in your contact list» з номером співрозмовника
const LANGS = 'ukr+rus+eng'

/** Знімок екрана у файл (для вирізання шматків під розпізнавання) і як масив пікселів. */
async function shot(env) {
  const file = path.join(env.XDG_RUNTIME_DIR, 'vb-shot.ppm')
  await run('sh', ['-c', `xwd -root -silent | xwdtopnm 2>/dev/null > "${file}"`], env, { timeout: 20_000 })
  const buf = fs.readFileSync(file)
  const head = /^P6\s+(\d+)\s+(\d+)\s+(\d+)\s/.exec(buf.subarray(0, 40).toString('latin1'))
  if (!head) throw new Error('не вдалося зняти екран Viber')
  const w = +head[1], h = +head[2], off = head[0].length, n = +head[3] > 255 ? 2 : 1
  return { file, w, h, at: (x, y) => { const i = off + (y * w + x) * 3 * n; return [buf[i], buf[i + n], buf[i + 2 * n]] } }
}

/** Текст у прямокутнику знімка. invert — світлий текст на темному (наші фіолетові бульбашки, плашка з номером). */
// pill — білий текст на сірій плашці дати: лишаємо тільки майже білі пікселі
async function ocr(env, s, x0, y0, x1, y1, { invert = false, langs = LANGS, psm = 6, pill = false } = {}) {
  const w = Math.max(1, Math.round(x1 - x0)), h = Math.max(1, Math.round(y1 - y0))
  const filter = pill ? 'ppmtopgm | pnmscale 3 | pamthreshold -simple -threshold 0.9 2>/dev/null | pnminvert' : `pnmscale 2 | ppmtopgm${invert ? ' | pnminvert' : ''}`
  const out = await run('sh', ['-c', `pnmcut -left ${Math.round(x0)} -top ${Math.round(y0)} -width ${w} -height ${h} "${s.file}" | ${filter} | pnmtopng | tesseract - - -l ${langs} --psm ${psm} 2>/dev/null`], env, { timeout: 30_000 })
  return String(out).replace(/\f/g, '').trim()
}

const MONTHS = { january: 0, february: 1, march: 2, april: 3, may: 4, june: 5, july: 6, august: 7, september: 8, october: 9, november: 10, december: 11,
  jan: 0, feb: 1, mar: 2, apr: 3, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11,
  січня: 0, лютого: 1, березня: 2, квітня: 3, травня: 4, червня: 5, липня: 6, серпня: 7, вересня: 8, жовтня: 9, листопада: 10, грудня: 11 }
const WEEKDAYS = { sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6, неділя: 0, понеділок: 1, вівторок: 2, середа: 3, четвер: 4, "п'ятниця": 5, субота: 6 }
const dayStart = d => new Date(d.getFullYear(), d.getMonth(), d.getDate())

/** Плашка дати між повідомленнями → початок того дня (час сервера = час, який показує Viber). null — це не дата. */
export function parseDateLabel(t, now = new Date()) {
  // Розпізнана плашка буває з «сміттям» по краях («ot Yesterday J»): шукаємо дату всередині рядка
  const s = String(t ?? '').toLowerCase().replace(/[^a-zа-яіїєґ'0-9, ]/gi, ' ').replace(/\s+/g, ' ').trim()
  if (!s || s.length > 40) return null
  const today = dayStart(now)
  if (/\b(today|сьогодні)\b/.test(s)) return today
  if (/\b(yesterday|вчора|учора)\b/.test(s)) return new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1)
  const wd = Object.keys(WEEKDAYS).find(k => new RegExp(`(^|\\s)${k}($|\\s|,)`).test(s))
  if (wd) { const back = (today.getDay() - WEEKDAYS[wd] + 7) % 7 || 7; return new Date(today.getFullYear(), today.getMonth(), today.getDate() - back) }
  const names = Object.keys(MONTHS).join('|')
  let m = new RegExp(`(?:^|\\s)(${names}) (\\d{1,2})(?:,? (\\d{4}))?(?:$|\\s|,)`).exec(s)
  let mon, day, year
  if (m) { mon = MONTHS[m[1]]; day = +m[2]; year = m[3] ? +m[3] : null }
  else if ((m = new RegExp(`(?:^|\\s)(\\d{1,2}) (${names})(?:,? (\\d{4}))?(?:$|\\s|,)`).exec(s))) { mon = MONTHS[m[2]]; day = +m[1]; year = m[3] ? +m[3] : null }
  else return null
  if (day < 1 || day > 31) return null
  let d = new Date(year ?? today.getFullYear(), mon, day)
  if (!year && d > today) d = new Date(today.getFullYear() - 1, mon, day)
  return d
}

const latinLine = l => !!l && !/[а-яіїєґё]/i.test(l) && !/[./@:\d]/.test(l) && l.split(/\s+/).length <= 3
const TIME = /(\d{1,2})[:.](\d{2})\s*([AaPp][Mm])?/g
const NOISE = /(right click message to translate|summarize link|suggest replies|ctrl\s*\+\s*shift|натисніть правою кнопкою)/i

/** Текст бульбашки без службового: час і «Edited» з нижнього рядка, підказка про переклад. */
export function cleanBubble(raw) {
  let lines = String(raw ?? '').split('\n').map(l => l.trim()).filter(Boolean).filter(l => !NOISE.test(l))
  let time = null
  for (let i = lines.length - 1; i >= 0 && i >= lines.length - 2; i--) {
    const all = [...lines[i].matchAll(TIME)]
    if (!all.length) continue
    const m = all[all.length - 1]
    let h = +m[1]; const mi = +m[2], ap = m[3]?.toLowerCase()
    if (h > 23 || mi > 59) continue
    if (ap === 'pm' && h < 12) h += 12
    if (ap === 'am' && h === 12) h = 0
    time = { h, m: mi }
    const before = lines[i].slice(0, m.index).replace(/\b(edited|змінено|ред\.?)\s*$/i, '').trim()
    lines = [...lines.slice(0, i), ...(before ? [before] : [])]
    break
  }
  // У бульбашках із попереднім переглядом посилання час стоїть окремим рядком посередині
  if (!time) {
    const i = lines.findIndex(l => /^\d{1,2}[:.]\d{2}(\s*[AaPp][Mm])?\W{0,4}$/.test(l))
    if (i >= 0) { const m = /^(\d{1,2})[:.](\d{2})\s*([AaPp][Mm])?/.exec(lines[i]); let h = +m[1]; const ap = m[3]?.toLowerCase(); if (ap === 'pm' && h < 12) h += 12; if (ap === 'am' && h === 12) h = 0; if (h < 24 && +m[2] < 60) { time = { h, m: +m[2] }; lines.splice(i, 1) } }
  }
  // Короткий рядок кирилицею tesseract інколи читає як англійське слово («Вот» → «Bot»): такі рядки перечитаємо без англійської.
  // Переноси рядків у бульбашці — це ширина вікна, а не абзаци: склеюємо в один рядок
  return { text: lines.join(' ').replace(/\s+/g, ' ').trim(), lines, time, latinOnly: lines.some(latinLine) }
}

/** Межі колонки чату на поточному екрані. */
function chatGeometry(s, win) {
  // Права межа наших бульбашок — по кнопці мікрофона в рядку вводу (бічна панель праворуч може бути відкрита або ні)
  let micRight = 0
  for (let x = win.x + 300; x < Math.min(s.w, win.x + win.w); x++) if (near(s.at(x, win.y + 756), PURPLE)) micRight = x
  const outX = micRight ? micRight - 4 : win.x + 763
  // Лівий край білих бульбашок — 316 від краю вікна; цитата всередині починається на ~8 пікселів правіше
  const inX = win.x + 318
  // Плашка «не у ваших контактах» (з номером) під шапкою
  let bannerTop = 0, bannerBottom = 0
  for (let y = win.y + 100; y < win.y + 330; y++) if (near(s.at(win.x + 310, y), BANNER, 18)) { if (!bannerTop) bannerTop = y; bannerBottom = y }
  const top = (bannerBottom || win.y + 102) + 3, bottom = win.y + 726
  return { inX, outX, top, bottom, banner: bannerTop ? [win.x + 302, bannerTop, outX, Math.min(bannerTop + 60, bannerBottom)] : null }
}

/** Бульбашки на екрані: { dir: 'in'|'out', box: [x0,y0,x1,y1] } згори донизу, обрізані краєм вікна не враховуються. */
// Тло чату: світле, майже сіре (з візерунком); біла бульбашка — чисто біла
const isBg = p => Math.min(p[0], p[1], p[2]) >= 212 && Math.max(p[0], p[1], p[2]) - Math.min(p[0], p[1], p[2]) <= 22 && !(p[0] >= 252 && p[1] >= 252 && p[2] >= 252)
function bubbles(s, g) {
  const rows = []
  for (let y = g.top; y < g.bottom; y++) {
    const inn = near(s.at(g.inX, y), WHITE, 3) && near(s.at(g.inX + 3, y), WHITE, 3)
    const out = near(s.at(g.outX, y), PURPLE, 22) && near(s.at(g.outX - 3, y), PURPLE, 22)
    // Фото / відео без рамки: біля краю колонки не тло, а одразу за краєм — тло
    const inm = !inn && !isBg(s.at(g.inX, y)) && !isBg(s.at(g.inX + 4, y)) && isBg(s.at(g.inX - 9, y))
    const outm = !out && !isBg(s.at(g.outX, y)) && !isBg(s.at(g.outX - 4, y)) && isBg(s.at(g.outX + 9, y))
    rows.push(inn ? 'in' : out ? 'out' : inm ? 'inm' : outm ? 'outm' : '')
  }
  const list = []
  let cur = null, gap = 0
  rows.forEach((k, i) => {
    const y = g.top + i
    // Світлі місця на фото схожі на тло: короткі розриви всередині медіа не рахуємо
    if (cur && cur.kind.endsWith('m') && k !== cur.kind && gap < 5 && (!k || k === cur.kind)) { gap++; return }
    if (cur && k === cur.kind) { gap = 0; return }
    if (cur) { cur.y1 = y - gap; list.push(cur); cur = null; gap = 0 }
    if (k) cur = { kind: k, y0: y }
  })
  if (cur) { cur.y1 = g.bottom; cur.cut = true; list.push(cur) }
  for (const b of list) { b.dir = b.kind.startsWith('in') ? 'in' : 'out'; b.media = b.kind.endsWith('m') }
  // Шматки, що впритул ідуть один за одним з того ж боку, — одна бульбашка (текст із прев'ю посилання чи карткою):
  // зливаємо в одну текстову, а картинка всередині — прев'ю, не окреме фото
  for (let i = list.length - 1; i > 0; i--) {
    const a = list[i - 1], b = list[i]
    if (a.dir !== b.dir || b.y0 - a.y1 > 4 || (a.media && b.media)) continue
    list.splice(i - 1, 2, { ...a, kind: a.dir, media: false, y1: b.y1, cut: a.cut || b.cut })
  }
  // Бульбашка, що впирається у верх чи низ видимої частини, обрізана — її повністю видно на сусідній сторінці
  return list.filter(b => b.y1 - b.y0 >= (b.media ? 60 : 22) && b.y0 > g.top + 12 && b.y1 < g.bottom - 8 && !b.cut).map(b => {
    if (b.media) {
      // Ширина фото — до першої смуги тла
      let x0 = g.inX, x1 = g.outX
      const ym = Math.round((b.y0 + b.y1) / 2)
      if (b.dir === 'in') { x1 = g.inX; let bg = 0; for (let x = g.inX; x < g.outX && bg < 6; x++) { if (isBg(s.at(x, ym))) bg++; else { bg = 0; x1 = x } } }
      else { x0 = g.outX; let bg = 0; for (let x = g.outX; x > g.inX && bg < 6; x--) { if (isBg(s.at(x, ym))) bg++; else { bg = 0; x0 = x } } }
      return { dir: b.dir, media: true, box: [x0, b.y0, x1, b.y1] }
    }
    // Ширина — найдовша суцільна смуга кольору бульбашки від її краю (у рядках без тексту вона на всю бульбашку)
    let x0, x1
    if (b.dir === 'in') {
      x0 = g.inX - 4; x1 = g.inX
      for (let y = b.y0; y < b.y1; y++) { let x = g.inX; while (x < g.outX && near(s.at(x + 1, y), WHITE, 3)) x++; if (x > x1) x1 = x }
    } else {
      x1 = g.outX + 4; x0 = g.outX
      for (let y = b.y0; y < b.y1; y++) { let x = g.outX; while (x > g.inX && near(s.at(x - 1, y), PURPLE, 22)) x--; if (x < x0) x0 = x }
    }
    // Заокруглені кути: по краю бульбашки рядки починаються на кілька пікселів нижче й закінчуються вище
    // У фіолетових бульбашок кути не захоплюємо: світле тло там після інверсії стає «текстом»
    return { dir: b.dir, media: false, box: b.dir === 'in' ? [x0 + 2, b.y0 - 3, x1 - 1, b.y1 + 6] : [x0 + 6, b.y0, x1 - 6, b.y1 + 3] }
  }).filter(b => b.box[2] - b.box[0] >= 40)
}

const isPill = p => p[0] >= 165 && p[0] <= 228 && Math.abs(p[0] - p[1]) < 18 && Math.abs(p[0] - p[2]) < 18
/** Плашки дат: суцільні сірі рядки по центру колонки чату. Прямокутники для розпізнавання. */
function pills(s, g) {
  const mid = Math.round((g.inX + g.outX) / 2)
  const rows = []
  for (let y = g.top - 6; y < g.bottom; y++) {
    let n = 0
    for (let x = mid - 50; x <= mid + 50; x += 2) if (isPill(s.at(x, y))) n++
    rows.push(n >= 14)
  }
  const out = []
  let y0 = -1
  rows.forEach((on, i) => {
    const y = g.top - 6 + i
    if (on && y0 < 0) y0 = y
    if ((!on || i === rows.length - 1) && y0 >= 0) {
      if (y - y0 >= 8 && y - y0 <= 30) {
        // Ширина плашки — по її середньому рядку: сірий фон або білі літери
        const ym = Math.round((y0 + y) / 2)
        // Плашка напівпрозора (крізь неї видно візерунок тла) — беремо крайні сірі пікселі рядка біля центру
        let x0 = mid, x1 = mid
        for (let x = mid - 110; x <= mid + 110; x++) if (isPill(s.at(x, ym))) { if (x < x0) x0 = x; if (x > x1) x1 = x }
        if (x1 - x0 >= 30 && x1 - x0 <= 220) out.push([x0 + 4, y0, x1 - 4, y])
      }
      y0 = -1
    }
  })
  return out
}

const FILE_RE = /([\p{L}\p{N}_()\- .]{1,80}\.(pdf|docx?|xlsx?|pptx?|zip|rar|7z|txt|csv|rtf|odt|ods|heic|jpe?g|png|webp|mp4|mov|avi|mp3|m4a|ogg|wav|apk))\b/iu
const SIZE_RE = /\d+(?:[.,]\d+)?\s*(?:B|KB|MB|GB|Б|КБ|МБ|ГБ)\b/i
/** Що за вкладення в білій / фіолетовій бульбашці (null — звичайний текст). */
function mediaKind(s, b, text) {
  const t = String(text ?? '').trim()
  if (/^[^\p{L}]{0,6}\d{1,2}:\d{2}[^\p{L}]{0,10}$/u.test(t)) return { media: 'voice', duration: /\d{1,2}:\d{2}/.exec(t)[0] }
  const f = FILE_RE.exec(t)
  if (f && SIZE_RE.test(t)) return { media: 'file', fileName: f[1].trim().replace(/^[^\p{L}\p{N}]+/u, '') }
  // Фото в рамці бульбашки: значна частина площі — насичені кольори (не колір бульбашки й не текст)
  const [x0, y0, x1, y1] = b.box
  let n = 0, colorful = 0
  for (let y = y0 + 4; y < y1 - 4; y += 3) for (let x = x0 + 4; x < x1 - 4; x += 3) {
    const p = s.at(x, y); n++
    const sat = Math.max(...p) - Math.min(...p)
    if (b.dir === 'in' ? sat > 45 : (sat > 45 && !near(p, PURPLE, 40))) colorful++
  }
  if (n > 200 && colorful / n > 0.3) return { media: 'photo', caption: t.length > 3 && /\p{L}{3}/u.test(t) ? t : '' }
  return null
}

const MEDIA_LABEL = { photo: '[фото]', voice: '[голосове повідомлення]', file: '[файл]' }
const AUDIO = /\.(m4a|aac|mp3|ogg|oga|opus|wav|amr|spx)$/i, IMAGE = /\.(jpe?g|png|webp|gif|heic)$/i
const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', heic: 'image/heic', mp4: 'video/mp4', mov: 'video/quicktime', m4a: 'audio/mp4', aac: 'audio/aac', mp3: 'audio/mpeg', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav', amr: 'audio/amr', pdf: 'application/pdf', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', zip: 'application/zip', txt: 'text/plain', csv: 'text/csv' }
const mimeOf = f => MIME[path.extname(f).slice(1).toLowerCase()] ?? 'application/octet-stream'

// ── Файли, які Viber сам зберігає: медіа (фото, відео, голосові) — у Documents/ViberDownloads, документи — у Downloads
function mediaFiles(env) {
  const out = new Map()
  const walk = (dir, depth = 0) => {
    let list = []
    try { list = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const d of list) {
      const f = path.join(dir, d.name)
      // PublicAccountMedia — картинки спільнот і бокової панелі, не повідомлення
      if (d.isDirectory()) { if (depth < 3 && d.name !== 'PublicAccountMedia') walk(f, depth + 1); continue }
      if (!d.isFile() || /^thumb|\.(part|tmp|crdownload)$/i.test(d.name)) continue
      try { const st = fs.statSync(f); out.set(f, { size: st.size, mtime: st.mtimeMs }) } catch {}
    }
  }
  walk(path.join(env.HOME, 'Documents', 'ViberDownloads'))
  walk(path.join(env.HOME, 'Downloads'))
  return out
}
/** Нові файли (ще не передані в CRM), що з'явилися не раніше за since; чекаємо до ms, поки з'явиться хоч один і перестане рости. */
async function newFiles(r, env, since, ms, filter = () => true) {
  const until = Date.now() + ms
  for (;;) {
    const all = [...mediaFiles(env)].filter(([f, st]) => !r.vbSent.has(f) && st.mtime >= since - 2000 && st.size > 0 && filter(f)).sort((a, b) => a[1].mtime - b[1].mtime)
    if (all.length) {
      // Файл ще пишеться — дочекаємось, поки розмір перестане змінюватись
      await sleep(1200)
      const again = mediaFiles(env)
      if (all.every(([f, st]) => again.get(f)?.size === st.size)) return all.map(([f]) => f)
    }
    if (Date.now() > until) return []
    await sleep(700)
  }
}
async function sendFile(r, file, name) {
  const size = fs.statSync(file).size
  const mime = mimeOf(file)
  if (size <= MAX_FILE && upload) return upload(r.id, fs.readFileSync(file), name, mime)
  if (uploadBig) return uploadBig(r.id, file, name, mime, size)
  throw new Error('файл завеликий')
}
/** Вирізає шматок екрана (фото з бульбашки) у PNG — коли самого файла Viber не зберіг. */
async function cropPng(env, s, [x0, y0, x1, y1]) {
  const file = path.join(env.XDG_RUNTIME_DIR, `vb-crop-${Date.now()}.png`)
  await run('sh', ['-c', `pnmcut -left ${x0} -top ${y0} -width ${x1 - x0} -height ${y1 - y0} "${s.file}" | pnmtopng > "${file}"`], env, { timeout: 20_000 })
  return file
}

/** Вкладення повідомлень на поточному екрані → у CRM. Голосове: «відтворити» (Viber його завантажує), документ — клік (Viber кладе в Downloads),
 *  фото — файл, який Viber уже зберіг, або (якщо його немає) знімок фото з екрана. Результат — поля файла в самому повідомленні. */
async function fetchMedia(r, env, win, items, since) {
  r.vbSent ??= new Set(mediaFiles(env).keys())
  let s = null
  for (const m of items) {
    if (!m.media || m.file !== undefined) continue
    m.file = null
    const [x0, y0, x1, y1] = m.box
    const cy = Math.round((y0 + y1) / 2)
    let name = null, found = []
    try {
      if (m.media === 'voice') {
        const t = Date.now()
        await click(env, x0 + 26, cy)
        found = await newFiles(r, env, t, 9000, f => AUDIO.test(f) || !IMAGE.test(f))
        await click(env, x0 + 26, cy).catch(() => {})  // зупинити відтворення
        name = `voice-${Date.now()}${found[0] ? path.extname(found[0]) : '.m4a'}`
      } else if (m.media === 'file') {
        const t = Date.now()
        await click(env, x0 + 30, cy)
        found = await newFiles(r, env, t, 15_000)
        name = m.fileName || (found[0] ? path.basename(found[0]) : null)
        await clearModals(env, win).catch(() => {})
      } else {
        found = await newFiles(r, env, since, 1500, f => IMAGE.test(f) || /\.(mp4|mov)$/i.test(f))
        if (found[0]) name = path.basename(found[0])
        else {
          s ??= await shot(env)
          const crop = await cropPng(env, s, m.box)
          try { m.file = await sendFile(r, crop, `photo-${Date.now()}.png`) } finally { fs.rmSync(crop, { force: true }) }
          continue
        }
      }
      if (found[0]) { r.vbSent.add(found[0]); m.file = await sendFile(r, found[0], name || path.basename(found[0])) }
    } catch (e) { log(`vb ${r.id}: вкладення не передано — ${e?.message ?? e}`) }
  }
}

/** Що видно у відкритому чаті: номер (з плашки), ім'я, бульбашки й плашки дат по порядку. */
async function readScreen(env, win) {
  const s = await shot(env)
  const g = chatGeometry(s, win)
  const items = []
  const list = bubbles(s, g)
  // Плашки дат (сірі, по центру чату) — і та, що «прилипла» до верху (день найвищого видимого повідомлення), і між бульбашками
  const dates = []
  for (const p of pills(s, g)) {
    const d = parseDateLabel(await ocr(env, s, ...p, { langs: 'eng+ukr', psm: 7, pill: true }).catch(() => ''))
    if (d) dates.push({ y: p[1], d })
  }
  let day = null
  for (const b of list) {
    for (const x of dates) if (x.y < b.box[1] + 4) day = x.d
    // Фото / відео без рамки: тексту немає, час — дрібно на самому фото (сусідній час підставить stamp)
    if (b.media) { if (b.box[3] < g.bottom - 60) items.push({ dir: b.dir, text: '', media: 'photo', box: b.box, time: null, day }); continue }
    const raw = await ocr(env, s, ...b.box, { invert: b.dir === 'out' }).catch(() => '')
    let c = cleanBubble(raw)
    if (c.latinOnly) {
      const again = cleanBubble(await ocr(env, s, ...b.box, { invert: b.dir === 'out', langs: 'ukr+rus' }).catch(() => ''))
      if (again.lines.length === c.lines.length) c = { ...c, text: c.lines.map((l, i) => latinLine(l) && /[а-яіїєґё]/i.test(again.lines[i]) ? again.lines[i] : l).join(' ') }
    }
    // Вкладення в бульбашці: голосове (лише тривалість), файл (назва з розширенням і розмір), фото в рамці (багато кольору)
    const kind = mediaKind(s, b, c.text)
    if (kind) { items.push({ dir: b.dir, text: kind.caption ?? '', media: kind.media, fileName: kind.fileName ?? null, duration: kind.duration ?? null, box: b.box, time: c.time, day }); continue }
    if (!c.text || NOISE.test(c.text)) continue
    // Бульбашка без часу біля низу екрана — обрізана (її видно повністю на сусідній сторінці); короткий текст без часу — шматок картинки
    if (!c.time && (b.box[3] >= g.bottom - 60 || norm(c.text).length < 12)) continue
    items.push({ dir: b.dir, text: c.text.slice(0, 4000), time: c.time, day })
  }
  let phone = null
  if (g.banner) { const t = await ocr(env, s, ...g.banner, { invert: true, langs: 'eng', psm: 6 }).catch(() => ''); const m = /\+\s*(\d[\d ]{8,17}\d)/.exec(t); if (m) phone = m[1].replace(/\D/g, '') }
  const head = await ocr(env, s, ...box(win, NAME)).catch(() => '')
  const lines = head.split('\n').map(l => l.replace(/[^\p{L}\p{N}+ .'’-]/gu, '').replace(/\s+[^\p{L}\p{N}]*$/u, '').trim()).filter(Boolean)
  if (!phone) { const m = /\+\s*(\d[\d ]{8,17}\d)/.exec(lines.slice(1).join(' ')); if (m) phone = m[1].replace(/\D/g, '') }
  return { phone: phone && phone.length >= 9 && phone.length <= 15 && phone !== NEUTRAL ? phone : null, name: (lines[0] ?? '').slice(0, 120) || null, items, sig: list.map(b => b.box.join(',')).join(';') }
}

const norm = t => String(t ?? '').toLowerCase().replace(/[^a-zа-яіїєґё0-9]+/gi, '')
/** Схожість текстів 0…1 (спільні пари літер): той самий текст на різних сторінках розпізнається трохи по-різному. */
export function similar(a, b) {
  a = norm(a); b = norm(b)
  if (!a || !b) return a === b ? 1 : 0
  if (a === b) return 1
  const grams = t => { const m = new Map(); for (let i = 0; i < t.length - 1; i++) { const g = t.slice(i, i + 2); m.set(g, (m.get(g) ?? 0) + 1) } return m }
  const A = grams(a), B = grams(b)
  let common = 0
  for (const [g, n] of A) common += Math.min(n, B.get(g) ?? 0)
  return (2 * common) / Math.max(1, a.length - 1 + b.length - 1)
}
const same = (x, y) => x.dir === y.dir && (x.media ?? null) === (y.media ?? null) && (x.media ? (x.duration ?? '') === (y.duration ?? '') && similar(x.fileName ?? '', y.fileName ?? '') >= 0.7 : similar(x.text, y.text) >= 0.7)

/** Скільки останніх повідомлень верхньої сторінки повторюються на початку нижньої. */
function overlap(upper, lower) {
  let k = Math.min(upper.length, lower.length)
  for (; k > 0; k--) {
    let ok = true
    for (let j = 0; j < k && ok; j++) ok = same(upper[upper.length - k + j], lower[j])
    if (ok) break
  }
  return k
}
/** Склеює сторінки (згори донизу), що частково перекриваються. */
function mergePages(pages) {
  let all = []
  for (const p of pages) {
    const k = overlap(all, p)
    // Спільна частина: день і час беремо з тієї сторінки, де вони відомі
    for (let j = 0; j < k; j++) { const a = all[all.length - k + j]; a.day ??= p[j].day; a.time ??= p[j].time; if (!a.file && p[j].file) a.file = p[j].file }
    all = all.concat(p.slice(k))
  }
  return all
}

/** Дати й час повідомлень: день — з плашки над повідомленням (або з попереднього), час — із бульбашки.
 *  Без часу (розпізнати не вдалося) — час сусіднього повідомлення, щоб порядок у CRM лишився правильним. */
function stamp(items, now = new Date()) {
  let day = items.find(i => i.day)?.day ?? null
  const out = items.map(i => {
    if (i.day) day = i.day
    const d = day ?? dayStart(now)
    let at = i.time ? new Date(d.getFullYear(), d.getMonth(), d.getDate(), i.time.h, i.time.m) : null
    // Дня не видно зовсім: час «пізніше, ніж зараз» — отже, це було вчора
    if (at && !day && at > now) at = new Date(at.getTime() - 86_400_000)
    return { ...i, at }
  })
  for (let i = 0; i < out.length; i++) if (!out[i].at) out[i].at = out.slice(0, i).reverse().find(x => x.at)?.at ?? out.slice(i + 1).find(x => x.at)?.at ?? now
  return out
}
const extId = (peer, m, n) => 'vbo-' + crypto.createHash('sha1').update(`${peer}|${m.dir}|${m.at.toISOString().slice(0, 16)}|${m.media ?? ''}${m.duration ?? ''}${m.fileName ?? ''}|${norm(m.text)}|${n}`).digest('hex').slice(0, 24)

/** Події для CRM із прочитаних повідомлень (однакові повідомлення в ту саму хвилину розрізняються порядковим номером). */
function toEvents(r, peer, name, msgs, extra = {}) {
  const seen = new Map()
  return msgs.map(m => {
    const k = `${m.dir}|${m.at.toISOString().slice(0, 16)}|${m.media ?? ''}${m.duration ?? ''}${m.fileName ?? ''}|${norm(m.text)}`
    const n = (seen.get(k) ?? 0) + 1; seen.set(k, n)
    const label = m.media ? [m.file ? '' : MEDIA_LABEL[m.media] + (m.media === 'voice' && m.duration ? ` ${m.duration}` : m.media === 'file' && m.fileName ? ` ${m.fileName}` : '') + (m.file === null ? ' — дивіться у Viber' : ''), m.text].filter(Boolean).join(' ') : m.text
    return {
      type: 'message', accountId: r.id, externalId: extId(peer, m, n), peer, peerName: name, peerUsername: null, peerPhone: peer,
      direction: m.dir, text: label, at: m.at.toISOString(), fileId: m.file?.fileId ?? null, fileName: m.file?.name ?? null, fileMime: m.file?.mime ?? null, fileSize: m.file?.size ?? null, ...extra,
    }
  }).filter(e => e.text || e.fileId)
}

// ── Ім'я в шапці чату → номер: для збережених контактів Viber номера не показує, тож запам'ятовуємо, кому писали з CRM
const peersFile = r => path.join(DATA, `vb-${r.id}.peers.json`)
function peers(r) { try { return JSON.parse(fs.readFileSync(peersFile(r), 'utf8')) } catch { return {} } }
function rememberPeer(r, name, digits) {
  const k = norm(name)
  if (!k || !digits) return
  const all = peers(r)
  if (all[k] === digits) return
  all[k] = digits
  try { fs.writeFileSync(peersFile(r), JSON.stringify(all), { mode: 0o600 }) } catch {}
}

/** Відкриває чат за номером (через безпечний екран, як при відправці). Повертає false, якщо чат не відкрився. */
async function openPeer(env, win, digits) {
  await openChat(env, NEUTRAL); await sleep(2500)
  let base = await screen(env)
  for (let i = 0; i < 4 && !purpleButton(base, ...box(win, CARD)); i++) { await sleep(1500); base = await screen(env) }
  await openChat(env, digits)
  for (let i = 0; i < 8; i++) { await sleep(1500); if (diff(base, await screen(env), ...box(win, HEAD)) > 25) return true }
  return false
}

const HISTORY_PAGES = 60

/** «Підтягнути історію чату» з картки угоди: відкриває чат із номером клієнта, гортає вгору й читає всі повідомлення. */
async function historyNow(r, h) {
  const env = r.vb?.env
  if (!env) return false
  const digits = String(h.phone ?? '').replace(/\D/g, '')
  if (digits.length < 9 || digits.length > 15 || digits === NEUTRAL) { log(`vb ${r.id}: у клієнта угоди ${h.dealId} немає номера — історію Viber не підтягнуто`); return false }
  const win = await mainWindow(env)
  if (!(await clearModals(env, win))) throw new Error('Viber на сервері показує вікно, яке не вдалося закрити')
  try {
    if (!(await openPeer(env, win, digits))) { log(`vb ${r.id}: чат із +${digits.slice(0, 5)}… не відкрився — історії немає`); return false }
    await sleep(1500)
    const cur = await shot(env)
    if (!hasInput(cur, win)) { log(`vb ${r.id}: +${digits.slice(0, 5)}… немає у Viber — історії немає`); return false }
    // Плашка «немає у ваших контактах» закриває третину чату разом із датами — прибираємо її (номер ми й так знаємо)
    const g = chatGeometry(cur, win)
    if (g.banner) { await click(env, g.outX - 4, g.banner[1] + 20); await sleep(900) }
    const pages = []
    let name = null, lastSig = null, same = 0
    const opened = Date.now()
    for (let p = 0; p < HISTORY_PAGES; p++) {
      const page = await readScreen(env, win)
      // Вкладення — лише в нових повідомленнях цієї сторінки (нижня частина вже була на попередній)
      await fetchMedia(r, env, win, page.items.slice(0, page.items.length - (pages[0] ? overlap(page.items, pages[0]) : 0)), opened)
      if (p === 0) { name = page.name; rememberPeer(r, page.name, digits) }
      if (page.sig === lastSig) { if (++same >= 2) break } else same = 0
      lastSig = page.sig
      pages.unshift(page.items)
      // Гортаємо вгору на ~третину екрана (довгі бульбашки з посиланнями мають хоч раз уміститися цілком), щоб сторінки перекривались і склеювались без пропусків
      await run('xdotool', ['mousemove', String(win.x + 540), String(win.y + 420), 'click', '--repeat', '3', '--delay', '60', '4'], env).catch(() => {})
      await sleep(1300)
    }
    const msgs = stamp(mergePages(pages))
    for (const e of toEvents(r, digits, name, msgs, { history: true, forDeal: String(h.dealId) })) pushEvent(e)
    log(`vb ${r.id}: підтягнуто історію Viber для угоди ${h.dealId} (${msgs.length})`)
    return true
  } finally { openChat(env, NEUTRAL) }
}
export function viberHistory(r, h) { return exclusive(() => historyNow(r, h)) }

// ── Нові вхідні: непрочитані чати в списку (фіолетовий лічильник; у вимкнених чатів він сірий — їх не чіпаємо)
function unreadRows(s, win) {
  const ys = []
  for (let y = win.y + 180; y < win.y + win.h - 10; y += 2) {
    // Лічильник — суцільне коло (довга смуга одного кольору); фіолетовий час повідомлення — тонкі літери
    let run = 0, best = 0
    for (let x = win.x + 235; x < win.x + 298; x++) { if (near(s.at(x, y), PURPLE, 18)) { run++; if (run > best) best = run } else run = 0 }
    if (best >= 12 && (!ys.length || y - ys[ys.length - 1] > 30)) ys.push(y)
  }
  return ys
}

async function pollNow(r) {
  const env = r.vb?.env
  if (!env || r.status !== 'ready') return
  const win = await loginWindow(env)
  if (!win) return
  const s = await screen(env)
  const rows = unreadRows(s, win)
  if (!rows.length) return
  if (!(await clearModals(env, win))) return
  for (const y of rows.slice(0, 3)) {
    const before = await screen(env)
    const since = Date.now() - 60_000
    await click(env, win.x + 140, y - 14)
    let opened = false
    for (let i = 0; i < 6; i++) { await sleep(900); if (diff(before, await screen(env), ...box(win, HEAD)) > 25) { opened = true; break } }
    if (!opened) continue
    await sleep(900)
    try {
      const page = await readScreen(env, win)
      const digits = page.phone ?? peers(r)[norm(page.name)] ?? null
      if (!digits) { log(`vb ${r.id}: нове повідомлення в чаті «${(page.name ?? '').slice(0, 1)}…» — номер не визначено, у CRM не передано`); continue }
      // Нові — ті, що після нашого останнього повідомлення (непрочитані завжди внизу)
      const msgs = stamp(page.items)
      let from = 0
      msgs.forEach((m, i) => { if (m.dir === 'out') from = i + 1 })
      const fresh = msgs.slice(from).filter(m => m.dir === 'in')
      await fetchMedia(r, env, win, fresh, since)
      for (const e of toEvents(r, digits, page.name, fresh)) pushEvent(e)
      if (fresh.length) log(`vb ${r.id}: вхідні від +${digits.slice(0, 5)}… (${fresh.length})`)
    } finally { await openChat(env, NEUTRAL); await sleep(1500) }
  }
}

/** Раз на пів хвилини дивимось у список чатів; сповіщення Viber лише прискорюють перевірку. */
function startPolling(r) {
  const v = r.vb
  const tick = () => {
    if (r.vb !== v || r.stopped) return
    exclusive(() => pollNow(r)).catch(e => log(`vb ${r.id}: вхідні не прочитано — ${e?.message ?? e}`)).finally(() => { if (r.vb === v && !r.stopped) v.pollTimer = setTimeout(tick, 30_000) })
  }
  v.poke = () => { clearTimeout(v.pollTimer); v.pollTimer = setTimeout(tick, 1500) }
  v.pollTimer = setTimeout(tick, 20_000)
}

/** Нове сповіщення Viber: одразу перевіряємо непрочитані чати (саме сповіщення не «клікаємо» — чат лишається непрочитаним до перевірки). */
async function onNotify(r, n) {
  if (!plain(n.body)) return
  r.vb?.poke?.()
}
