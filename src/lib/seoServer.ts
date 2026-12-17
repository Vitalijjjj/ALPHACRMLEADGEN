// SEO / Search Console on the server: sync from Google, the report, «Ключові запити», manual positions.
// Ported from the marketing CRM (services/gscSync.ts, services/gsc.ts, services/gscKeys.ts) for one site.
import { Prisma, type GscProperty } from "@prisma/client";
import { db } from "@/lib/db";
import { ensureSeoSchema } from "@/lib/seoSchema";
import { SEO_KEY_ADDITIONS, SEO_MAIN_KEY, SEO_SEED } from "@/lib/seoSeed";
import { gscConfigured, keyInfo, listProperties, queryAnalytics, type GscApiRow } from "@/lib/gscApi";
import {
  BRAND_PATTERN, EMPTY_TOTALS, GSC_HISTORY_MONTHS, GSC_NO_ACCESS, GSC_PROPERTIES, GSC_REFETCH_DAYS,
  addDays, addMonths, dayKey, gscEndDay, isPersonalQuery, normKey, pickGscProperty, prevRange,
  type DayRange, type ExportPageRow, type ExportQueryRow, type KeyBlock, type PositionRow, type QueryRow, type Row, type SeoFilters, type SeoReport, type SeoStatus, type Totals,
} from "@/lib/seo";

export class SeoError extends Error {}

const toDay = (k: string) => new Date(`${k}T00:00:00Z`);
const num = (v: unknown) => (v == null ? 0 : Number(v));

let seeded: Promise<void> | null = null;
/** Tables + the starting key groups / tracked queries (once, when empty) */
export function ensureSeo(): Promise<void> {
  if (!seeded) {
    seeded = (async () => {
      await ensureSeoSchema();
      if (!(await db.seoKeyGroup.count())) {
        for (const [i, g] of SEO_SEED.entries()) {
          await db.seoKeyGroup.create({
            data: { name: g.name, kind: g.kind, page: g.page, sortOrder: i, keys: { create: g.keys.map((q, j) => ({ query: normKey(q), sortOrder: j, main: normKey(q) === SEO_MAIN_KEY })) } },
          });
        }
      }
      await ensureKeyAdditions();
      if (!(await db.seoQuery.count())) {
        const main = SEO_SEED.filter((g) => g.kind === "SERVICE" && g.page).map((g) => ({ query: normKey(g.keys[0]), page: g.page }));
        await db.seoQuery.createMany({ data: main, skipDuplicates: true });
      }
    })().catch((e) => { seeded = null; throw e; });
  }
  return seeded;
}

/** SEO_KEY_ADDITIONS: missing groups / keys only (never unhides, renames or removes) */
async function ensureKeyAdditions() {
  for (const a of SEO_KEY_ADDITIONS) {
    let g = await db.seoKeyGroup.findUnique({ where: { name: a.name }, include: { _count: { select: { keys: true } } } });
    if (!g) {
      const max = (await db.seoKeyGroup.aggregate({ _max: { sortOrder: true } }))._max.sortOrder ?? -1;
      await db.seoKeyGroup.create({ data: { name: a.name, kind: "SERVICE", page: a.page, sortOrder: max + 1 } }).catch(() => undefined); // a parallel instance made it
      g = await db.seoKeyGroup.findUnique({ where: { name: a.name }, include: { _count: { select: { keys: true } } } });
    }
    if (!g) continue;
    const base = g._count.keys;
    await db.seoKey.createMany({ data: a.keys.map((q, j) => ({ groupId: g.id, query: normKey(q), sortOrder: base + j })), skipDuplicates: true });
  }
}

// ───────────────────────── sync ─────────────────────────

type Acc = { clicks: number; impressions: number; pos: number };
const add = (m: Map<string, Acc>, k: string, r: { clicks: number; impressions: number; position: number }) => {
  const a = m.get(k) ?? { clicks: 0, impressions: 0, pos: 0 };
  a.clicks += r.clicks; a.impressions += r.impressions; a.pos += r.position * r.impressions;
  m.set(k, a);
};
const posOf = (a: Acc) => (a.impressions ? a.pos / a.impressions : 0);

async function inBatches<T>(rows: T[], insert: (batch: T[]) => Promise<unknown>, size = 3000) {
  for (let i = 0; i < rows.length; i += size) await insert(rows.slice(i, i + size));
}

/** Search Console API rows for one date range — the three slices the CRM stores */
export type GscRangeRows = { daily: GscApiRow[]; queries: GscApiRow[]; pages: GscApiRow[] };

/** Downloads and overwrites a date range (all three slices; idempotent) */
async function fetchRange(property: string, r: DayRange) {
  const daily = await queryAnalytics(property, { from: r.from, to: r.to, dimensions: ["date", "country", "device"] });
  const queries = await queryAnalytics(property, { from: r.from, to: r.to, dimensions: ["date", "query", "country", "device"] });
  const pages = await queryAnalytics(property, { from: r.from, to: r.to, dimensions: ["date", "page"] });
  await writeGscRange(r, { daily, queries, pages });
}

/**
 * Writes Search Console rows of a date range: deletes the range, then inserts — re-running the same days overwrites,
 * never duplicates. Queries differing only by case / spaces are merged (position weighted by impressions).
 */
export async function writeGscRange(r: DayRange, rows: GscRangeRows) {
  const daily = rows.daily.map((x) => ({ date: toDay(x.keys[0]), country: x.keys[1].toLowerCase(), device: x.keys[2].toUpperCase(), clicks: x.clicks, impressions: x.impressions, position: x.position }));
  const qm = new Map<string, Acc>();
  for (const x of rows.queries) add(qm, [x.keys[0], normKey(x.keys[1]), x.keys[2].toLowerCase(), x.keys[3].toUpperCase()].join("\u0001"), x);
  const pm = new Map<string, Acc>();
  for (const x of rows.pages) add(pm, [x.keys[0], x.keys[1].slice(0, 500)].join("\u0001"), x);
  const range = { gte: toDay(r.from), lte: toDay(r.to) };
  await db.$transaction(async (tx) => {
    await tx.gscDaily.deleteMany({ where: { date: range } });
    await tx.gscQueryDay.deleteMany({ where: { date: range } });
    await tx.gscPageDay.deleteMany({ where: { date: range } });
    await inBatches(daily, (data) => tx.gscDaily.createMany({ data, skipDuplicates: true }));
    await inBatches([...qm].map(([k, a]) => { const [date, query, country, device] = k.split("\u0001"); return { date: toDay(date), query, country, device, clicks: a.clicks, impressions: a.impressions, position: posOf(a) }; }), (data) => tx.gscQueryDay.createMany({ data, skipDuplicates: true }));
    await inBatches([...pm].map(([k, a]) => { const [date, page] = k.split("\u0001"); return { date: toDay(date), page, clicks: a.clicks, impressions: a.impressions, position: posOf(a) }; }), (data) => tx.gscPageDay.createMany({ data, skipDuplicates: true }));
  }, { timeout: 60_000, maxWait: 15_000 });
}

const noAccessMsg = (others: number) =>
  `Службовий акаунт ще не має доступу до ${GSC_PROPERTIES.join(" або ")} у Search Console. Додайте його email у ресурс сайту (Налаштування → Користувачі та дозволи → «Обмежений») і натисніть «Оновити / Завантажити історію».` +
  (others ? ` Інші сайти, які він бачить (${others}), CRM не імпортує.` : "");

/**
 * Picks our site among the Search Console properties the service account sees: only sc-domain:alphadigitalua.com,
 * else https://www.alphadigitalua.com/ — never another site. No access → the error is saved in the property's state
 * (permission "none"; a placeholder row if there is none yet), so the page shows it. Data already loaded is kept.
 */
async function discoverProperty(): Promise<{ p: GscProperty; error?: undefined } | { p?: undefined; error: string }> {
  const entries = await listProperties();
  const best = pickGscProperty(entries);
  const cur = await db.gscProperty.findFirst();
  if (!best) {
    const error = noAccessMsg(entries.length);
    const data = { permission: GSC_NO_ACCESS, lastError: error, lastErrorAt: new Date() };
    if (cur) await db.gscProperty.update({ where: { id: cur.id }, data });
    else await db.gscProperty.create({ data: { property: GSC_PROPERTIES[0], ...data } });
    return { error };
  }
  if (cur && cur.property !== best.siteUrl) await db.gscProperty.delete({ where: { id: cur.id } });
  const p = await db.gscProperty.upsert({
    where: { property: best.siteUrl },
    create: { property: best.siteUrl, permission: best.permissionLevel },
    update: { permission: best.permissionLevel },
  });
  return { p };
}

const CHUNK_DAYS = 7;
const MAX_HISTORY_DAYS_PER_RUN = 60;

/**
 * One run (Vercel cron once a day, or the «Оновити» button):
 * 1) re-download the last days (from the last loaded day − 5, so a missed cron is caught up);
 * 2) load older history backwards, ~60 days per run, until 16 months are there.
 * Stops before the deadline (serverless time limit).
 */
export async function runSync(deadlineMs = 45_000): Promise<{ ok: boolean; refreshed: DayRange | null; history: DayRange | null; historyDone: boolean; error?: string }> {
  await ensureSeo();
  if (!gscConfigured()) return { ok: false, refreshed: null, history: null, historyDone: false, error: "Ключ Search Console не підключено" };
  const stop = Date.now() + deadlineMs;
  let found: Awaited<ReturnType<typeof discoverProperty>>;
  try {
    found = await discoverProperty();
  } catch (e) {
    const msg = `Search Console недоступний: ${(e instanceof Error ? e.message : String(e)).slice(0, 400)}`;
    await db.gscProperty.updateMany({ data: { lastError: msg, lastErrorAt: new Date() } }).catch(() => undefined);
    return { ok: false, refreshed: null, history: null, historyDone: false, error: msg };
  }
  if (!found.p) return { ok: false, refreshed: null, history: null, historyDone: false, error: found.error };
  const p = found.p;

  const end = gscEndDay(), start = addMonths(dayKey(new Date()), -GSC_HISTORY_MONTHS);
  let refreshed = null as DayRange | null, history = null as DayRange | null;
  try {
    // 1) the recent days
    const last = (await db.gscDaily.aggregate({ _max: { date: true } }))._max.date;
    let from = addDays(end, -(GSC_REFETCH_DAYS - 1));
    if (last) { const l = addDays(dayKey(last), -(GSC_REFETCH_DAYS - 1)); if (l < from) from = l < start ? start : l; }
    for (let f = from; f <= end && Date.now() < stop; f = addDays(f, CHUNK_DAYS)) {
      const t = addDays(f, CHUNK_DAYS - 1) < end ? addDays(f, CHUNK_DAYS - 1) : end;
      await fetchRange(p.property, { from: f, to: t });
      refreshed = { from: refreshed?.from ?? f, to: t };
    }
    if (!p.cursor) await db.gscProperty.update({ where: { id: p.id }, data: { cursor: toDay(from) } });
    // 2) history backwards (cursor = the earliest day already loaded)
    let cursor = p.cursor ? dayKey(p.cursor) : from;
    let loaded = 0;
    while (cursor > start && loaded < MAX_HISTORY_DAYS_PER_RUN && Date.now() < stop - 8_000) {
      const t = addDays(cursor, -1);
      const f = addDays(t, -(CHUNK_DAYS - 1)) > start ? addDays(t, -(CHUNK_DAYS - 1)) : start;
      await fetchRange(p.property, { from: f, to: t });
      cursor = f;
      loaded += CHUNK_DAYS;
      history = { from: f, to: history?.to ?? t };
      await db.gscProperty.update({ where: { id: p.id }, data: { cursor: toDay(cursor) } });
    }
    const historyDone = cursor <= start;
    await db.gscProperty.update({ where: { id: p.id }, data: { historyDone, lastSyncAt: new Date(), lastError: null, lastErrorAt: null } });
    return { ok: true, refreshed, history, historyDone };
  } catch (e) {
    const msg = (e instanceof Error ? e.message : String(e)).slice(0, 500);
    await db.gscProperty.update({ where: { id: p.id }, data: { lastError: msg, lastErrorAt: new Date() } });
    return { ok: false, refreshed, history, historyDone: false, error: msg };
  }
}

// ───────────────────────── report ─────────────────────────

type RawAgg = { clicks: unknown; impressions: unknown; posw: unknown };
const totals = (r?: RawAgg): Totals => {
  const c = num(r?.clicks), i = num(r?.impressions);
  return { clicks: c, impressions: i, ctr: i ? c / i : 0, position: i ? num(r?.posw) / i : null };
};
const SUMS = Prisma.sql`COALESCE(SUM(clicks),0) AS clicks, COALESCE(SUM(impressions),0) AS impressions, COALESCE(SUM(position*impressions),0) AS posw`;

function conds(r: DayRange, f: Pick<SeoFilters, "countries" | "devices"> & Partial<Pick<SeoFilters, "q" | "brand">> & { queries?: string[] }, withQuery: boolean) {
  const c: Prisma.Sql[] = [Prisma.sql`date BETWEEN ${toDay(r.from)} AND ${toDay(r.to)}`];
  if (f.countries.length) c.push(Prisma.sql`country IN (${Prisma.join(f.countries)})`);
  if (f.devices.length) c.push(Prisma.sql`device IN (${Prisma.join(f.devices)})`);
  if (withQuery) {
    if (f.queries?.length) c.push(Prisma.sql`query IN (${Prisma.join(f.queries)})`);
    if (f.q) c.push(Prisma.sql`query ILIKE ${`%${f.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`}`);
    if (f.brand === "brand") c.push(Prisma.sql`query ~ ${BRAND_PATTERN}`);
    if (f.brand === "nonbrand") c.push(Prisma.sql`query !~ ${BRAND_PATTERN}`);
  }
  return Prisma.join(c, " AND ");
}
const tbl = (queryTable: boolean) => (queryTable ? Prisma.sql`"GscQueryDay"` : Prisma.sql`"GscDaily"`);

export async function seoStatus(): Promise<SeoStatus> {
  await ensureSeo();
  const k = keyInfo();
  const [p, bounds] = await Promise.all([db.gscProperty.findFirst(), db.gscDaily.aggregate({ _min: { date: true }, _max: { date: true } })]);
  return {
    key: k.state === "ok" ? { state: "ok", email: k.email } : k.state === "bad_file" ? { state: "bad_file", reason: k.reason } : { state: k.state },
    property: p ? { property: p.property, access: p.permission !== GSC_NO_ACCESS, historyDone: p.historyDone, cursor: p.cursor ? dayKey(p.cursor) : null, lastSyncAt: p.lastSyncAt?.toISOString() ?? null, lastError: p.lastError } : null,
    dataFrom: bounds._min.date ? dayKey(bounds._min.date) : null,
    dataTo: bounds._max.date ? dayKey(bounds._max.date) : null,
    end: gscEndDay(),
  };
}

export async function seoReport(f: SeoFilters): Promise<SeoReport> {
  const status = await seoStatus();
  // a query filter or brand mode → count from the query table (Google anonymises rare queries, so the sum is smaller)
  const useQ = !!f.q || f.brand !== "all";
  const prev = prevRange(f.range);
  const w = (r: DayRange, withQuery = useQ) => conds(r, f, withQuery);
  const T = tbl(useQ);
  const [cur, prv, series, devices, countries, qRows, pages, countryOpts] = await Promise.all([
    db.$queryRaw<RawAgg[]>`SELECT ${SUMS} FROM ${T} WHERE ${w(f.range)}`,
    db.$queryRaw<RawAgg[]>`SELECT ${SUMS} FROM ${T} WHERE ${w(prev)}`,
    db.$queryRaw<(RawAgg & { date: Date })[]>`SELECT date, ${SUMS} FROM ${T} WHERE ${w(f.range)} GROUP BY date ORDER BY date`,
    db.$queryRaw<(RawAgg & { device: string })[]>`SELECT device, ${SUMS} FROM ${T} WHERE ${w(f.range)} GROUP BY device ORDER BY SUM(clicks) DESC, SUM(impressions) DESC`,
    db.$queryRaw<(RawAgg & { country: string })[]>`SELECT country, ${SUMS} FROM ${T} WHERE ${w(f.range)} GROUP BY country ORDER BY SUM(clicks) DESC, SUM(impressions) DESC LIMIT 30`,
    db.$queryRaw<(RawAgg & { query: string })[]>`SELECT query, ${SUMS} FROM "GscQueryDay" WHERE ${w(f.range, true)} GROUP BY query ORDER BY SUM(clicks) DESC, SUM(impressions) DESC LIMIT 100`,
    db.$queryRaw<(RawAgg & { page: string })[]>`SELECT page, ${SUMS} FROM "GscPageDay" WHERE date BETWEEN ${toDay(f.range.from)} AND ${toDay(f.range.to)} GROUP BY page ORDER BY SUM(clicks) DESC, SUM(impressions) DESC LIMIT 50`,
    db.$queryRaw<{ country: string }[]>`SELECT country FROM "GscDaily" GROUP BY country ORDER BY SUM(impressions) DESC LIMIT 60`,
  ]);
  const qPrev = qRows.length
    ? await db.$queryRaw<(RawAgg & { query: string })[]>`SELECT query, ${SUMS} FROM "GscQueryDay" WHERE ${w(prev, true)} AND query IN (${Prisma.join(qRows.map((r) => r.query))}) GROUP BY query`
    : [];
  const qPrevBy = new Map(qPrev.map((r) => [r.query, totals(r)]));
  const byDay = new Map(series.map((r) => [dayKey(r.date), totals(r)]));
  const days: SeoReport["days"] = [];
  for (let d = f.range.from; d <= f.range.to; d = addDays(d, 1)) days.push({ date: d, ...(byDay.get(d) ?? EMPTY_TOTALS) });
  const row = (key: string, r: RawAgg): Row => ({ key, ...totals(r) });
  return {
    status,
    range: f.range, prevRange: prev, fromQueryTable: useQ,
    cur: totals(cur[0]), prev: totals(prv[0]),
    days,
    devices: devices.map((r) => row(r.device, r)),
    countries: countries.map((r) => row(r.country, r)),
    queries: qRows.map((r): QueryRow => ({ ...row(r.query, r), prev: qPrevBy.get(r.query) ?? null })),
    pages: pages.map((r) => row(r.page, r)),
    countryOptions: countryOpts.map((c) => c.country),
    keys: await keyBlocks(f),
  };
}

// ───────────────────────── export (CSV) ─────────────────────────

/** query → its page with the most impressions (Search Console, live; the CRM stores queries without pages). null = unavailable */
export type PageOfQuery = (range: DayRange) => Promise<Map<string, string> | null>;
const livePageOfQuery: PageOfQuery = async (range) => {
  if (!gscConfigured()) return null;
  const p = await db.gscProperty.findFirst();
  if (!p || p.permission === GSC_NO_ACCESS) return null;
  try {
    const rows = await Promise.race([
      queryAnalytics(p.property, { from: range.from, to: range.to, dimensions: ["query", "page"] }),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), 20_000)),
    ]);
    const best = new Map<string, { page: string; imp: number }>();
    for (const r of rows) {
      const q = normKey(r.keys[0]), cur = best.get(q);
      if (!cur || r.impressions > cur.imp) best.set(q, { page: r.keys[1], imp: r.impressions });
    }
    return new Map([...best].map(([q, b]) => [q, b.page]));
  } catch {
    return null;
  }
};

const posChange = (cur: number | null, prev: number | null) => (cur == null || prev == null ? null : prev - cur);

/** «Запити» CSV: query × country × device for the filters (period, country, device, brand, «містить»), vs the previous period */
export async function seoExportQueries(f: SeoFilters, pageOf: PageOfQuery = livePageOfQuery): Promise<{ rows: ExportQueryRow[]; pages: boolean }> {
  await ensureSeo();
  const prev = prevRange(f.range);
  type R = RawAgg & { query: string; country: string; device: string };
  const [cur, prv, pages] = await Promise.all([
    db.$queryRaw<R[]>`SELECT query, country, device, ${SUMS} FROM "GscQueryDay" WHERE ${conds(f.range, f, true)} GROUP BY query, country, device`,
    db.$queryRaw<R[]>`SELECT query, country, device, ${SUMS} FROM "GscQueryDay" WHERE ${conds(prev, f, true)} GROUP BY query, country, device`,
    pageOf(f.range),
  ]);
  const k = (r: R) => `${r.query}\u0001${r.country}\u0001${r.device}`;
  const before = new Map(prv.map((r) => [k(r), totals(r)]));
  const rows = cur.filter((r) => !isPersonalQuery(r.query)).map((r): ExportQueryRow => {
    const t = totals(r), p = before.get(k(r)) ?? null;
    return {
      query: r.query, page: pages?.get(r.query) ?? "", country: r.country, device: r.device, ...t,
      positionChange: posChange(t.position, p?.position ?? null), impressionsChange: t.impressions - (p?.impressions ?? 0),
    };
  });
  rows.sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions || a.query.localeCompare(b.query));
  return { rows, pages: pages != null };
}

/** «Сторінки» CSV: Google gives pages without country / device / query, so only the period applies */
export async function seoExportPages(f: SeoFilters): Promise<ExportPageRow[]> {
  await ensureSeo();
  const prev = prevRange(f.range);
  type R = RawAgg & { page: string };
  const q = (r: DayRange) => db.$queryRaw<R[]>`SELECT page, ${SUMS} FROM "GscPageDay" WHERE date BETWEEN ${toDay(r.from)} AND ${toDay(r.to)} GROUP BY page`;
  const [cur, prv] = await Promise.all([q(f.range), q(prev)]);
  const before = new Map(prv.map((r) => [r.page, totals(r)]));
  return cur.map((r): ExportPageRow => {
    const t = totals(r), p = before.get(r.page) ?? null;
    return { page: r.page, ...t, positionChange: posChange(t.position, p?.position ?? null), impressionsChange: t.impressions - (p?.impressions ?? 0) };
  }).sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions || a.page.localeCompare(b.page));
}

// ───────────────────────── «Ключові запити» ─────────────────────────

async function keyBlocks(f: SeoFilters): Promise<KeyBlock[]> {
  const groups = await db.seoKeyGroup.findMany({
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    include: { keys: { where: { hidden: false }, orderBy: [{ main: "desc" }, { sortOrder: "asc" }, { query: "asc" }] } },
  });
  const all = [...new Set(groups.flatMap((g) => g.keys.map((k) => k.query)))];
  const sf = { countries: f.countries, devices: f.devices, queries: all };
  const run = async (r: DayRange) => {
    if (!all.length) return new Map<string, RawAgg>();
    const rows = await db.$queryRaw<(RawAgg & { query: string })[]>`SELECT query, ${SUMS} FROM "GscQueryDay" WHERE ${conds(r, sf, true)} GROUP BY query`;
    return new Map(rows.map((x) => [x.query, x as RawAgg]));
  };
  const [cur, prev, daily] = await Promise.all([
    run(f.range),
    run(prevRange(f.range)),
    all.length
      ? db.$queryRaw<(RawAgg & { query: string; date: Date })[]>`SELECT query, date, ${SUMS} FROM "GscQueryDay" WHERE ${conds(f.range, sf, true)} GROUP BY query, date`
      : Promise.resolve([] as (RawAgg & { query: string; date: Date })[]),
  ]);
  const dayList: string[] = [];
  for (let d = f.range.from; d <= f.range.to; d = addDays(d, 1)) dayList.push(d);
  const raw = new Map<string, Map<string, RawAgg>>();
  for (const r of daily) {
    const m = raw.get(r.query) ?? new Map<string, RawAgg>();
    m.set(dayKey(r.date), r);
    raw.set(r.query, m);
  }
  // sum of several queries: clicks / impressions summed, position weighted by impressions
  const sum = (xs: (RawAgg | undefined)[]): RawAgg => xs.reduce<{ clicks: number; impressions: number; posw: number }>(
    (a, x) => (x ? { clicks: a.clicks + num(x.clicks), impressions: a.impressions + num(x.impressions), posw: a.posw + num(x.posw) } : a),
    { clicks: 0, impressions: 0, posw: 0 });
  const seriesOf = (qs: string[]) => dayList.map((d) => totals(sum(qs.map((q) => raw.get(q)?.get(d)))).position);
  return groups.map((g) => {
    const qs = g.keys.map((k) => k.query);
    return {
      id: g.id, name: g.name, kind: g.kind, page: g.page,
      cur: totals(sum(qs.map((q) => cur.get(q)))), prev: totals(sum(qs.map((q) => prev.get(q)))),
      series: seriesOf(qs),
      keys: g.keys.map((k) => ({
        id: k.id, query: k.query, main: k.main,
        cur: totals(cur.get(k.query)), prev: totals(prev.get(k.query)),
        series: seriesOf([k.query]),
      })),
    };
  });
}

/** «＋ запит» у групі (точний збіг, малі літери); прихований той самий — повертається */
export async function addKey(groupId: string, text: string) {
  await ensureSeo();
  const query = normKey(text);
  if (!query) throw new SeoError("Вкажіть запит");
  const g = await db.seoKeyGroup.findUnique({ where: { id: groupId }, include: { _count: { select: { keys: true } } } });
  if (!g) throw new SeoError("Групу не знайдено");
  await db.seoKey.upsert({
    where: { groupId_query: { groupId, query } },
    create: { groupId, query, sortOrder: g._count.keys },
    update: { hidden: false },
  });
}
/** Прибраний ключ не видаляється, а ховається */
export async function hideKey(keyId: string) {
  await ensureSeo();
  await db.seoKey.update({ where: { id: keyId }, data: { hidden: true, main: false } }).catch(() => undefined);
}

// ───────────────────────── manual positions ─────────────────────────

export async function positionRows(includeInactive = false): Promise<PositionRow[]> {
  await ensureSeo();
  const qs = await db.seoQuery.findMany({
    where: includeInactive ? {} : { active: true },
    orderBy: { createdAt: "asc" },
    include: { positions: { orderBy: { date: "desc" } } },
  });
  return qs.map((q) => {
    const [last, before] = q.positions;
    const nums = q.positions.map((p) => p.position).filter((p): p is number => p != null);
    return {
      id: q.id, query: q.query, page: q.page, note: q.note, active: q.active,
      current: last ? last.position : undefined, currentDate: last ? dayKey(last.date) : null,
      prev: before ? before.position : undefined,
      best: nums.length ? Math.min(...nums) : null,
    };
  });
}

export async function addQuery(text: string, page?: string | null, note?: string | null) {
  await ensureSeo();
  const query = normKey(text);
  if (!query) throw new SeoError("Вкажіть запит");
  const dup = await db.seoQuery.findUnique({ where: { query } });
  if (dup) {
    if (!dup.active) return db.seoQuery.update({ where: { id: dup.id }, data: { active: true } });
    throw new SeoError("Такий запит уже відстежується");
  }
  return db.seoQuery.create({ data: { query, page: page?.trim() || null, note: note?.trim() || null } });
}

export async function updateQuery(id: string, data: { active?: boolean; page?: string | null; note?: string | null }) {
  await ensureSeo();
  await db.seoQuery.update({
    where: { id },
    data: {
      ...(typeof data.active === "boolean" ? { active: data.active } : {}),
      ...(data.page !== undefined ? { page: data.page?.trim() || null } : {}),
      ...(data.note !== undefined ? { note: data.note?.trim() || null } : {}),
    },
  });
}

export async function deleteQuery(id: string) {
  await ensureSeo();
  await db.seoQuery.delete({ where: { id } }).catch(() => undefined);
}

/** «Внести позиції»: one date, a value per query; all-or-nothing (the caller validated the values) */
export async function savePositions(date: string, items: { queryId: string; position: number | null }[]) {
  await ensureSeo();
  const d = toDay(date);
  await db.$transaction(items.map((it) => db.seoPosition.upsert({
    where: { queryId_date: { queryId: it.queryId, date: d } },
    create: { queryId: it.queryId, date: d, position: it.position },
    update: { position: it.position },
  })));
}

export async function positionHistory(queryId: string) {
  await ensureSeo();
  const q = await db.seoQuery.findUnique({ where: { id: queryId }, include: { positions: { orderBy: { date: "desc" } } } });
  if (!q) return null;
  // Search Console for the same query (90 days) — next to the manual history
  const gsc = await db.$queryRaw<(RawAgg & { date: Date })[]>`SELECT date, ${SUMS} FROM "GscQueryDay" WHERE query = ${q.query} AND date >= ${toDay(addDays(gscEndDay(), -89))} GROUP BY date ORDER BY date`;
  return {
    id: q.id, query: q.query, page: q.page, note: q.note, active: q.active,
    positions: q.positions.map((p) => ({ id: p.id, date: dayKey(p.date), position: p.position })),
    gsc: gsc.map((r) => ({ date: dayKey(r.date), position: totals(r).position, clicks: totals(r).clicks, impressions: totals(r).impressions })),
  };
}

export async function deletePosition(id: string) {
  await ensureSeo();
  await db.seoPosition.delete({ where: { id } }).catch(() => undefined);
}
