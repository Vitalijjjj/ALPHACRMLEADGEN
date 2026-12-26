// КП-презентація — server: «push» model. Moving a lead to the КП stage builds the static page ONCE and uploads it to the site's
// hosting (/kp/<slug>/index.html + meta.json). The site serves it through kp/gate.php (PIN, 410 after expiry, noindex headers) and
// tracks views via api/kp-track.php → POST /api/kp/track here (server to server). Lazy tables KpPage, KpEvent.
import { randomBytes, timingSafeEqual } from "node:crypto";
import bcrypt from "bcryptjs";
import { db, ensureSchema } from "@/lib/db";
import { readSetting } from "@/lib/settingJsonServer";
import { leadFacts, ensureAnalysisSchema } from "@/lib/callAnalysisServer";
import { enqueue } from "@/lib/botOutboxServer";
import { getPeople, ownerOf } from "@/lib/botAuthServer";
import { getOwnerBot, leadObj } from "@/lib/ownerBotServer";
import { kpPublisher, kpSiteFiles } from "@/lib/kpPublisher";
import type { Prisma } from "@prisma/client";
import { KP_LANG_FIELD, KP_SETTING_KEY, kpForeignFields, kpLangOf, kpMissing, kpStats, normalizeKp, type KpEventRow, type KpFacts, type KpInput, type KpLang, type KpSettings } from "@/lib/kp";
import { SLIDE_LABEL, applyOp, buildSlides, deckOf, renderKpHtml, slideEmpty, type DeckCtx, type DeckOp, type KpDoc, type RenderMode } from "@/lib/kpDeck";
import { TestEnvError, newTablesAllowed } from "@/lib/devDbGuard";

let ready: Promise<void> | null = null;
export function ensureKpSchema(): Promise<void> {
  if (!newTablesAllowed()) return Promise.reject(new TestEnvError());
  ready ??= (async () => {
    await ensureSchema();
    await ensureAnalysisSchema();
    await db.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "KpPage" (
      "leadId" TEXT PRIMARY KEY REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE,
      "slug" TEXT NOT NULL UNIQUE, "status" TEXT NOT NULL,            -- published | blocked | unpublished
      "missing" JSONB NOT NULL DEFAULT '[]', "pinHash" TEXT, "ttlDays" INTEGER NOT NULL DEFAULT 30,
      "expiresAt" TIMESTAMPTZ(3), "publishedAt" TIMESTAMPTZ(3), "slides" JSONB NOT NULL DEFAULT '[]', "lang" TEXT NOT NULL DEFAULT 'uk',
      "error" TEXT, "version" INTEGER NOT NULL DEFAULT 0, "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
    await db.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "KpEvent" (
      "id" TEXT PRIMARY KEY, "slug" TEXT NOT NULL, "leadId" TEXT NOT NULL REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE,
      "kind" TEXT NOT NULL, "slide" INTEGER, "key" TEXT, "sec" INTEGER, "target" TEXT, "device" TEXT, "sid" TEXT,
      "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
    await db.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "KpEvent_lead_idx" ON "KpEvent" ("leadId", "at")`);
    // КП v2: the owner's edits of the deck (slides on/off, order, copies, edited texts, theme); the rest follows the AI version
    await db.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "KpDoc" (
      "leadId" TEXT PRIMARY KEY REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE,
      "doc" JSONB NOT NULL, "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
  })().catch((e) => { ready = null; throw e; });
  return ready;
}

export const getKpSettings = () => readSetting(KP_SETTING_KEY, normalizeKp);

const B62 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
/** 40 crypto-random [A-Za-z0-9] characters (≈ 238 bits) */
export function newSlug(): string {
  const out: string[] = [];
  while (out.length < 40) for (const b of randomBytes(48)) { if (b < 248 && out.length < 40) out.push(B62[b % 62]); }
  return out.join("");
}

export type KpRow = { leadId: string; slug: string; status: "published" | "blocked" | "unpublished"; missing: string[]; pinHash: string | null; ttlDays: number; expiresAt: Date | null; publishedAt: Date | null; slides: string[]; lang: string; error: string | null; version: number; updatedAt: Date };
export async function getKp(leadId: string): Promise<KpRow | null> {
  await ensureKpSchema();
  return (await db.$queryRaw<KpRow[]>`SELECT * FROM "KpPage" WHERE "leadId" = ${leadId}`)[0] ?? null;
}

/** «Мова КП» → saved in the lead's customFields (null = back to automatic: the language of the site page of the request) */
export async function setKpLang(leadId: string, lang: KpLang | null) {
  const lead = await db.lead.findUnique({ where: { id: leadId }, select: { customFields: true } });
  if (!lead) return false;
  const cf = { ...((lead.customFields && typeof lead.customFields === "object" ? lead.customFields : {}) as Record<string, unknown>) };
  if (lang) cf[KP_LANG_FIELD] = lang; else delete cf[KP_LANG_FIELD];
  await db.lead.update({ where: { id: leadId }, data: { customFields: cf as Prisma.InputJsonObject } });
  return true;
}

export async function kpInput(leadId: string, slug: string, now = new Date(), settings?: KpSettings): Promise<{ input: KpInput; confirmed: number; doc: KpDoc | null; ctx: DeckCtx } | null> {
  const lead = await db.lead.findUnique({ where: { id: leadId } });
  if (!lead) return null;
  const facts = (await leadFacts(leadId)) as KpFacts;
  const st = settings ?? (await getKpSettings());
  const [rate, approved] = await Promise.all([nbuEur(now), siteApproved(st.siteUrl)]);
  return {
    input: { slug, lead, facts, lang: kpLangOf(lead.customFields).lang, date: now, settings: st },
    confirmed: Object.keys(facts).length,
    doc: await getKpDoc(leadId),
    ctx: { rate, approved },
  };
}

// ── КП v2: the owner's deck ──
export async function getKpDoc(leadId: string): Promise<KpDoc | null> {
  await ensureKpSchema();
  const row = (await db.$queryRaw<{ doc: KpDoc }[]>`SELECT "doc" FROM "KpDoc" WHERE "leadId" = ${leadId}`)[0];
  return row?.doc && row.doc.v === 2 && Array.isArray(row.doc.slides) ? row.doc : null;
}
async function saveKpDoc(leadId: string, doc: KpDoc, now = new Date()) {
  await db.$executeRaw`INSERT INTO "KpDoc" ("leadId","doc","updatedAt") VALUES (${leadId}, ${JSON.stringify(doc)}::jsonb, ${now})
    ON CONFLICT ("leadId") DO UPDATE SET "doc" = EXCLUDED."doc", "updatedAt" = EXCLUDED."updatedAt"`;
}
/** the editor: every slide (also empty / off ones — they are not in the page), its state and «є новіша AI-версія» */
export async function kpEditor(leadId: string, now = new Date()) {
  const cur = await getKp(leadId);
  const built = await kpInput(leadId, cur?.slug ?? newSlug(), now);
  if (!built) return null;
  const m = deckOf(built.input, built);
  return {
    theme: m.theme, lang: built.input.lang,
    slides: m.slides.map((s) => ({ id: s.id, type: s.type, label: SLIDE_LABEL[s.type], on: s.on, edited: s.edited, aiNew: !!s.aiNew, hasAi: !!s.aiData || !s.edited, copy: s.id.includes("~"), empty: slideEmpty(s, m.slides), items: (s.type === "leads" ? s.data.rows : s.data.items)?.map((x) => x.t) ?? null })),
  };
}
/** one editing operation; the owner's edits are kept, a new AI analysis never overwrites them */
export async function editKp(leadId: string, op: DeckOp, now = new Date()) {
  const cur = await getKp(leadId);
  const built = await kpInput(leadId, cur?.slug ?? newSlug(), now);
  if (!built) return { ok: false, status: 404, error: "Угоду не знайдено" } as const;
  const r = applyOp(deckOf(built.input, built), op);
  if (!r.ok) return { ok: false, status: 400, error: r.error } as const;
  await saveKpDoc(leadId, r.doc, now);
  return { ok: true } as const;
}
/** the page of a lead in a mode: site (published), preview, print (→ «Скачати PDF»), edit (one slide, in the editor) */
export async function kpHtml(leadId: string, mode: RenderMode, only?: string, now = new Date()) {
  const cur = await getKp(leadId);
  const built = await kpInput(leadId, cur?.slug ?? newSlug(), now);
  if (!built) return null;
  return { html: renderKpHtml(built.input, { mode, doc: built.doc, ctx: built.ctx, only }), missing: kpMissing(built.input, built.confirmed) };
}

// the NBU EUR rate for «≈ X ₴» on the payment slide: once per day, never blocks (no rate → the line is not shown)
let nbuCache: { day: string; v: { eur: number; date: string } | null } | null = null;
let nbuOverride: { eur: number; date: string } | null | undefined;
/** tests fix the rate (null = no rate) */
export function setNbuRate(v: { eur: number; date: string } | null | undefined) { nbuOverride = v; nbuCache = null; }
/** the КП's day in Kyiv, never later than today: «2026-12-26» */
export function nbuDay(now: Date, today = new Date()): string {
  const kyiv = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Kyiv", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  const a = kyiv(now), b = kyiv(today);
  return a < b ? a : b;
}
export async function nbuEur(now = new Date()): Promise<{ eur: number; date: string } | null> {
  if (nbuOverride !== undefined) return nbuOverride;
  if (process.env.TEST_DB === "1" || process.env.KP_NBU_OFF === "1") return null;
  // курс — на дату створення КП (за Києвом), ніколи не майбутній: НБУ після обіду вже публікує курс на завтра
  const day = nbuDay(now);
  if (nbuCache?.day === day) return nbuCache.v;
  try {
    const r = await fetch(`https://bank.gov.ua/NBUStatService/v1/statdirectory/exchange?valcode=EUR&date=${day.replace(/-/g, "")}&json`, { signal: AbortSignal.timeout(3000), cache: "no-store" });
    const j = (await r.json()) as { rate?: number; exchangedate?: string }[];
    const rate = Number(j?.[0]?.rate);
    nbuCache = { day, v: Number.isFinite(rate) && rate > 0 ? { eur: rate, date: String(j[0].exchangedate ?? "") } : null };
  } catch { nbuCache = { day, v: null }; }
  return nbuCache.v;
}

// the reviews approved on the site (its public GET /api/reviews, the same list the site's block adds to the Google ones):
// once an hour, never blocks — no answer → only the site's data snapshot counts
let approvedCache: { at: number; v: { rating: number }[] } | null = null;
export async function siteApproved(siteUrl = "https://www.alphadigitalua.com"): Promise<{ rating: number }[]> {
  if (process.env.TEST_DB === "1" || process.env.KP_SITE_OFF === "1") return [];
  if (approvedCache && Date.now() - approvedCache.at < 3600_000) return approvedCache.v;
  try {
    const r = await fetch(`${siteUrl}/api/reviews`, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(3000), cache: "no-store" });
    const j = (await r.json()) as { reviews?: { rating?: unknown }[] };
    const v = (Array.isArray(j?.reviews) ? j.reviews : []).map((x) => ({ rating: Number(x?.rating) })).filter((x) => Number.isInteger(x.rating) && x.rating >= 1 && x.rating <= 5);
    approvedCache = { at: Date.now(), v };
  } catch { approvedCache = { at: Date.now(), v: [] }; }
  return approvedCache.v;
}

async function notifyOwner(type: string, leadId: string, extra: Record<string, unknown>, key: string, now: Date) {
  try {
    const s = await getOwnerBot();
    if (!s.enabled) return;
    const lead = await db.lead.findUnique({ where: { id: leadId }, select: { id: true, number: true, name: true, phone: true } });
    if (!lead) return;
    const who = `${lead.name || "Лід"} (#${lead.number})`;
    const text = type === "kp.opened" ? `КП відкрито вперше: ${who}` : type === "kp.returned" ? `КП відкрито знову (після перерви від доби): ${who}`
      : type === "kp.price_viewed" ? `У КП переглянуто «Вартість»${typeof extra.sec === "number" && extra.sec > 0 ? ` (${extra.sec} с)` : ""}: ${who}`
      : type === "kp.discuss_clicked" ? `У КП натиснуто «Обговорити»: ${who}` : type === "kp.blocked" ? `КП не створено: ${who} — бракує ${(extra.missing as string[] | undefined ?? []).join(", ")}` : who;
    await enqueue(type, { recipients: [ownerOf(await getPeople())], chatId: null, buttons: ["open"], lead: leadObj(lead, s), text, ...extra }, { dueAt: now, key });
  } catch (e) { console.error(`kp ${type}:`, e instanceof Error ? e.message : e); }
}

/**
 * Вимикач КП (рішення власника 25.12.2026): публікація КП на сайт — окремий етап релізу. Без KP_PUBLISH_ENABLED=1 перехід на стадію
 * «Комерційна пропозиція» нічого не публікує (ні нотаток, ні push), кнопки публікації немає, вкладка «КП» каже «окремим етапом».
 */
export const kpPublishEnabled = () => /^(1|true|yes|on)$/i.test((process.env.KP_PUBLISH_ENABLED ?? "").trim());
export const KP_OFF_TEXT = "Публікація КП на сайт — окремим етапом (зараз вимкнена)";

/**
 * Build and upload (or refresh) the КП of a lead. The same lead keeps the same address. Missing required data → nothing is
 * published, the card says «КП не створено: бракує …» and the owner gets a push (kp.blocked).
 */
export async function publishKp(leadId: string, o: { now?: Date; reason?: "stage" | "manual" } = {}) {
  if (!kpPublishEnabled()) return { ok: false, error: KP_OFF_TEXT, off: true } as const;
  await ensureKpSchema();
  const now = o.now ?? new Date();
  const settings = await getKpSettings();
  const cur = await getKp(leadId);
  const slug = cur?.slug ?? newSlug();
  const built = await kpInput(leadId, slug, now, settings);
  if (!built) return { ok: false, error: "Лід не знайдено" } as const;
  const missing = kpMissing(built.input, built.confirmed);
  if (missing.length) {
    await db.$executeRaw`INSERT INTO "KpPage" ("leadId","slug","status","missing","ttlDays","updatedAt") VALUES (${leadId}, ${slug}, 'blocked', ${JSON.stringify(missing)}::jsonb, ${settings.ttlDays}, ${now})
      ON CONFLICT ("leadId") DO UPDATE SET "missing" = EXCLUDED."missing", "updatedAt" = EXCLUDED."updatedAt",
        "status" = CASE WHEN "KpPage"."status" = 'published' THEN 'published' ELSE 'blocked' END`;
    await db.activity.create({ data: { leadId, type: "NOTE", content: `КП не створено: бракує ${missing.join(", ")}` } });
    await notifyOwner("kp.blocked", leadId, { missing }, `kp-blocked:${leadId}:${now.toISOString().slice(0, 13)}`, now);
    return { ok: false, missing } as const;
  }
  const ttl = cur?.ttlDays ?? settings.ttlDays;
  const expiresAt = new Date(now.getTime() + ttl * 86_400_000);
  const html = renderKpHtml(built.input, { mode: "site", doc: built.doc, ctx: built.ctx });
  const slides = buildSlides(built.input, { mode: "site", doc: built.doc, ctx: built.ctx }).map((s) => s.key);
  const meta = { v: 1, expiresAt: expiresAt.toISOString(), pin: cur?.pinHash ?? null, ck: randomBytes(24).toString("hex") };
  try {
    await kpPublisher().put(slug, kpSiteFiles(slug, html, meta));
  } catch (e) {
    const err = e instanceof Error ? e.message.slice(0, 300) : "Не вдалося завантажити на хостинг";
    await db.$executeRaw`INSERT INTO "KpPage" ("leadId","slug","status","ttlDays","error","updatedAt") VALUES (${leadId}, ${slug}, 'blocked', ${ttl}, ${err}, ${now})
      ON CONFLICT ("leadId") DO UPDATE SET "error" = EXCLUDED."error", "updatedAt" = EXCLUDED."updatedAt"`;
    return { ok: false, error: err } as const;
  }
  await db.$executeRaw`INSERT INTO "KpPage" ("leadId","slug","status","missing","ttlDays","expiresAt","publishedAt","slides","lang","error","version","updatedAt")
    VALUES (${leadId}, ${slug}, 'published', '[]'::jsonb, ${ttl}, ${expiresAt}, ${now}, ${JSON.stringify(slides)}::jsonb, ${built.input.lang}, NULL, 1, ${now})
    ON CONFLICT ("leadId") DO UPDATE SET "status" = 'published', "missing" = '[]'::jsonb, "expiresAt" = EXCLUDED."expiresAt", "publishedAt" = EXCLUDED."publishedAt",
      "slides" = EXCLUDED."slides", "lang" = EXCLUDED."lang", "error" = NULL, "version" = "KpPage"."version" + 1, "updatedAt" = EXCLUDED."updatedAt"`;
  await db.activity.create({ data: { leadId, type: "NOTE", content: cur?.status === "published" ? "КП оновлено (та сама адреса)" : `КП опубліковано, діє до ${expiresAt.toLocaleDateString("uk-UA", { timeZone: "Europe/Kyiv" })}` } });
  return { ok: true, slug, expiresAt } as const;
}

export async function unpublishKp(leadId: string, now = new Date()) {
  const cur = await getKp(leadId);
  if (!cur) return false;
  await kpPublisher().remove(cur.slug);
  await db.$executeRaw`UPDATE "KpPage" SET "status" = 'unpublished', "updatedAt" = ${now} WHERE "leadId" = ${leadId}`;
  await db.activity.create({ data: { leadId, type: "NOTE", content: "КП знято з публікації (файли видалено з хостингу)" } });
  return true;
}

/** PIN (4–6 digits, or null to remove) and the lifetime; a published КП is re-uploaded so the hosting has the new rules */
export async function setKpOptions(leadId: string, o: { pin?: string | null; ttlDays?: number }, now = new Date()) {
  await ensureKpSchema();
  if (o.pin != null && !/^\d{4,6}$/.test(o.pin)) return { ok: false, error: "PIN — 4–6 цифр" } as const;
  if (o.ttlDays != null && !(Number.isInteger(o.ttlDays) && o.ttlDays >= 1 && o.ttlDays <= 365)) return { ok: false, error: "Термін дії — 1–365 днів" } as const;
  const cur = await getKp(leadId);
  const settings = await getKpSettings();
  // PHP's password_verify reads bcrypt as $2y$
  const pinHash = o.pin === undefined ? cur?.pinHash ?? null : o.pin === null ? null : (await bcrypt.hash(o.pin, 10)).replace(/^\$2[ab]\$/, "$2y$");
  const ttl = o.ttlDays ?? cur?.ttlDays ?? settings.ttlDays;
  await db.$executeRaw`INSERT INTO "KpPage" ("leadId","slug","status","pinHash","ttlDays","updatedAt") VALUES (${leadId}, ${cur?.slug ?? newSlug()}, 'unpublished', ${pinHash}, ${ttl}, ${now})
    ON CONFLICT ("leadId") DO UPDATE SET "pinHash" = EXCLUDED."pinHash", "ttlDays" = EXCLUDED."ttlDays", "updatedAt" = EXCLUDED."updatedAt"`;
  if (cur?.status === "published") return publishKp(leadId, { now, reason: "manual" });
  return { ok: true } as const;
}

/** the stage hook: the lead reached the КП stage → publish / refresh (never throws) */
export async function afterKpStage(lead: { id: string; status: string }) {
  try {
    if (!kpPublishEnabled()) return null;
    const s = await getKpSettings();
    if (lead.status !== s.stageId) return null;
    return await publishKp(lead.id, { reason: "stage" });
  } catch (e) { console.error("kp stage:", e instanceof Error ? e.message : e); return null; }
}

// ── tracking (from the site's api/kp-track.php, server to server) ──
export function checkTrackAuth(header: string | null): boolean {
  const secret = process.env.KP_TRACK_SECRET ?? "";
  const got = (header ?? "").trim();
  if (!secret || !got) return false;
  const a = Buffer.from(secret), b = Buffer.from(got);
  return a.length === b.length && timingSafeEqual(a, b);
}
const KINDS = ["open", "slide", "click"];
const TARGETS = ["more_projects", "discuss", "phone", "telegram", "whatsapp", "case"];

export async function trackKp(body: Record<string, unknown>, now = new Date()) {
  await ensureKpSchema();
  const slug = String(body.k ?? "");
  if (!/^[A-Za-z0-9]{32,64}$/.test(slug)) return { status: 400 } as const;
  const kp = (await db.$queryRaw<KpRow[]>`SELECT * FROM "KpPage" WHERE "slug" = ${slug}`)[0];
  if (!kp || kp.status !== "published" || (kp.expiresAt && kp.expiresAt < now)) return { status: 404 } as const;
  const kind = String(body.ev ?? "");
  if (!KINDS.includes(kind)) return { status: 400 } as const;
  const slide = Number.isInteger(Number(body.i)) && Number(body.i) > 0 && Number(body.i) <= 20 ? Number(body.i) : null;
  const sec = Number.isFinite(Number(body.sec)) ? Math.max(0, Math.min(3600, Math.round(Number(body.sec)))) : null;
  const target = TARGETS.includes(String(body.target)) ? String(body.target) : null;
  const key = typeof body.key === "string" && /^[a-z]{2,12}$/.test(body.key) ? body.key : null;
  const device = body.dev === "mobile" ? "mobile" : "desktop";
  const sid = typeof body.sid === "string" ? body.sid.replace(/[^a-z0-9]/gi, "").slice(0, 16) : null;
  if (kind === "click" && !target) return { status: 400 } as const;
  const prevOpen = kind === "open" ? (await db.$queryRaw<{ at: Date }[]>`SELECT "at" FROM "KpEvent" WHERE "leadId" = ${kp.leadId} AND "kind" = 'open' ORDER BY "at" DESC LIMIT 1`)[0] : undefined;
  const priceBefore = (await db.$queryRaw<{ n: bigint }[]>`SELECT COUNT(*) AS n FROM "KpEvent" WHERE "leadId" = ${kp.leadId} AND "kind" = 'slide' AND "key" = 'price'`)[0].n;
  await db.$executeRaw`INSERT INTO "KpEvent" ("id","slug","leadId","kind","slide","key","sec","target","device","sid","at")
    VALUES (${randomBytes(12).toString("hex")}, ${slug}, ${kp.leadId}, ${kind}, ${slide}, ${key}, ${sec}, ${target}, ${device}, ${sid}, ${now})`;
  // pushes to the owner
  if (kind === "open" && !prevOpen) await notifyOwner("kp.opened", kp.leadId, { first: true }, `kp-open1:${kp.leadId}`, now);
  else if (kind === "open" && prevOpen && now.getTime() - prevOpen.at.getTime() >= 24 * 3600_000) await notifyOwner("kp.returned", kp.leadId, { lastOpenAt: prevOpen.at.toISOString() }, `kp-ret:${kp.leadId}:${now.toISOString().slice(0, 10)}`, now);
  if (kind === "slide" && key === "price" && Number(priceBefore) === 0) await notifyOwner("kp.price_viewed", kp.leadId, { sec }, `kp-price:${kp.leadId}`, now);
  if (kind === "click" && target === "discuss") await notifyOwner("kp.discuss_clicked", kp.leadId, {}, `kp-discuss:${kp.leadId}:${now.toISOString().slice(0, 13)}`, now);
  return { status: 204 } as const;
}

export async function kpCard(leadId: string) {
  const kp = await getKp(leadId);
  if (!kp) return null;
  const ev = await db.$queryRaw<KpEventRow[]>`SELECT "kind","slide","key","sec","target","sid","at" FROM "KpEvent" WHERE "leadId" = ${leadId} ORDER BY "at"`;
  const settings = await getKpSettings();
  return {
    status: kp.status, missing: kp.missing, error: kp.error, url: kp.status === "published" ? `${settings.siteUrl}/kp/${kp.slug}/` : null,
    pin: !!kp.pinHash, ttlDays: kp.ttlDays, expiresAt: kp.expiresAt, publishedAt: kp.publishedAt, expired: !!kp.expiresAt && kp.expiresAt < new Date(),
    slides: kp.slides, stats: kpStats(ev, kp.slides),
  };
}

/** «Мова КП» for the card: the chosen / automatic language + the facts that are not in it («частина даних не цією мовою») */
export async function kpLangCard(leadId: string) {
  await ensureKpSchema();
  const lead = await db.lead.findUnique({ where: { id: leadId } });
  if (!lead) return null;
  const { lang, auto } = kpLangOf(lead.customFields);
  const facts = (await leadFacts(leadId)) as KpFacts;
  return { lang, auto, foreign: kpForeignFields({ lead, facts, lang }) };
}
