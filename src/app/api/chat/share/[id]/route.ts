import { NextRequest, NextResponse } from 'next/server'
import { db as prisma } from '@/lib/db'
import { shareCheck } from '@/lib/messenger/files'
import { ensureChatSchema } from '@/lib/messenger/schema'
import { sizeLabel } from '@/lib/messenger/limits'

// Типи, які браузер показує сам і в яких немає активного вмісту: їх відкриваємо одразу, без завантаження.
// Усе інше (HTML, SVG, архіви, документи) віддаємо лише як файл для завантаження.
const VIEWABLE = /^(application\/pdf|image\/(png|jpeg|gif|webp)|video\/mp4|audio\/[a-z0-9.+-]+)$/
const esc = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)

// Вбудований браузер Instagram / Facebook (там клієнт і натискає посилання) не вміє завантажувати файли,
// а на Android ще й не показує PDF. Тому там замість файла — маленька сторінка з кнопкою «Відкрити у браузері».
function landing(name: string, size: number, self: URL, android: boolean) {
  const raw = new URL(self); raw.searchParams.set('raw', '1')
  const out = android
    ? `intent://${raw.host}${raw.pathname}${raw.search}#Intent;scheme=https;action=android.intent.action.VIEW;S.browser_fallback_url=${encodeURIComponent(raw.toString())};end`
    : `x-safari-${raw.toString()}`
  return `<!doctype html><html lang="uk"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(name)}</title>
<style>body{margin:0;font:16px/1.45 -apple-system,Segoe UI,Roboto,sans-serif;background:#f5f1ea;color:#23302b;display:flex;min-height:100vh;align-items:center;justify-content:center}
main{background:#fff;border-radius:18px;padding:28px 22px;margin:16px;max-width:420px;width:100%;box-shadow:0 4px 24px rgba(0,0,0,.08);text-align:center}
.i{font-size:44px}.n{font-weight:700;word-break:break-word;margin:8px 0 2px}.s{color:#7b857f;font-size:13px;margin-bottom:20px}
a.b{display:block;background:#1f6f54;color:#fff;text-decoration:none;font-weight:700;border-radius:12px;padding:14px;margin-bottom:10px}
a.l{display:block;color:#1f6f54;padding:10px;font-weight:600}p{color:#7b857f;font-size:13px;margin:16px 0 0}</style></head><body><main>
<div class="i">📎</div><div class="n">${esc(name)}</div><div class="s">${esc(sizeLabel(size))}</div>
<a class="b" href="${esc(out)}">Відкрити файл у браузері · Open in browser</a>
<a class="l" href="${esc(raw.toString())}">Відкрити тут · Open here</a>
<p>Якщо файл не відкривається: натисніть ⋯ угорі праворуч і виберіть «Відкрити у браузері».<br>If the file does not open: tap ⋯ at the top right and choose “Open in external browser”.</p>
</main></body></html>`
}

// Посилання на файл для клієнта — туди, де месенджер не приймає сам файл (Instagram).
// Відкривається без входу в CRM, але тільки з підписом у посиланні, і тільки для файла, який справді надсилали клієнту.
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const q = req.nextUrl.searchParams
  // Підпис + термін дії 7 днів: чужий / підроблений підпис — 404, правильний, але прострочений — 410
  const check = shareCheck(id, q.get('k'), q.get('e'))
  if (check === 'bad') return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (check === 'expired') return NextResponse.json({ error: 'Посилання на файл діяло 7 днів і вже не діє — попросіть надіслати файл ще раз' }, { status: 410, headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } })
  await ensureChatSchema()
  const used = await prisma.chatMessage.findFirst({ where: { fileId: id, direction: 'out' }, select: { id: true } })
  if (!used) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const meta = await prisma.chatFile.findUnique({ where: { id }, select: { name: true, mime: true, size: true } })
  if (!meta) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const mime = meta.mime.split(/[;,]/)[0].trim().toLowerCase()
  const viewable = VIEWABLE.test(mime)

  const ua = req.headers.get('user-agent') ?? ''
  const inApp = /Instagram|FBAN|FBAV|FB_IAB|Barcelona/i.test(ua)
  const android = /Android/i.test(ua)
  // На iPhone вбудований браузер сам показує PDF, фото й відео; усе, що треба завантажувати, — лише через справжній браузер
  if (inApp && !q.get('raw') && (android ? mime !== 'image/jpeg' && mime !== 'image/png' && mime !== 'image/webp' && mime !== 'image/gif' : !viewable)) {
    const self = new URL(req.nextUrl.pathname + req.nextUrl.search, `https://${req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? req.nextUrl.host}`)
    return new NextResponse(landing(meta.name, meta.size, self, android), { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'" } })
  }

  const file = await prisma.chatFile.findUnique({ where: { id }, select: { data: true } })
  if (!file?.data) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const inline = viewable && !q.get('download')
  return new NextResponse(new Uint8Array(file.data), {
    headers: {
      'Content-Type': inline ? mime : 'application/octet-stream', 'Content-Length': String(meta.size),
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(meta.name)}`,
      'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex',
    },
  })
}
