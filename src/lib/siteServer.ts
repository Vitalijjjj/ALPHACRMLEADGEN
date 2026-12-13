// «Дашборд → Сайт» on the server: GA4 → CRM sync (by days, idempotent) and the report.
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { ensureSiteSchema } from "@/lib/siteSchema";
import { keyInfo } from "@/lib/gscApi";
import { customDimensions, ga4PropertyId, runPeriodTotals, runReport, type Ga4Row } from "@/lib/ga4Api";
import { isBudgetError, type Budget } from "@/lib/timeBudget";
import { addDays, dayKey, prevRange, type DayRange } from "@/lib/seo";
import {
  EMPTY_SITE, FORM_PARAMS, LEAD_EVENT, SITE_LEAD_SOURCES, SITE_RANGES, SITE_REFETCH_DAYS, customDim, normPath, siteEndDay, siteHistoryStart,
  type FormParam, type SiteReport, type SiteRow, type SiteStatus, type SiteTotals,
} from "@/lib/site";

const toDay = (k: string) => new Date(`${k}T00:00:00Z`);
const num = (v: unknown) => (v == null ? 0 : Number(v));

// ───────────────────────── sync ─────────────────────────

/** Slices stored in Ga4SliceDay: our name → GA4 dimension */
export const SLICES = {
  channel: "sessionDefaultChannelGroup",
  source: "sessionSourceMedium",
  landing: "landingPagePlusQueryString",
  device: "deviceCategory",
  page: "pagePath",
} as const;
export type SliceKey = keyof typeof SLICES;
const SLICE_KEYS = Object.keys(SLICES) as SliceKey[];
const SESSION_METRICS = ["sessions", "totalUsers", "newUsers", "engagedSessions", "averageSessionDuration"];

/** GA4 API rows of one date range — everything the CRM stores */
export type Ga4RangeRows = {
  totals: Ga4Row[];                         // [date] × SESSION_METRICS
  slices: Record<SliceKey, Ga4Row[]>;       // [date, slice] × SESSION_METRICS
  leads: Ga4Row[];                          // [date, channel, source, landing, device, page] × eventCount (success_send_form)
  events: Ga4Row[];                         // [date, eventName] × [eventCount, totalUsers]
  forms: Ga4Row[];                          // [date, pagePath, ...formDims] × eventCount (success_send_form)
  formDims: FormParam[];                    // which form params were requested (registered custom dimensions)
};

export async function fetchGa4Range(property: string, r: DayRange, registered: string[], budget?: Budget): Promise<Ga4RangeRows> {
  const formDims = FORM_PARAMS.filter((p) => registered.includes(customDim(p)));
  const q = (dimensions: string[], metrics: string[], events?: string[]) => runReport(property, { from: r.from, to: r.to, dimensions, metrics, events, budget });
  // ≤ 5 at a time (GA4 allows 10 concurrent requests per property)
  const [totals, channel, source, landing, device] = await Promise.all([
    q(["date"], SESSION_METRICS),
    ...(["channel", "source", "landing", "device"] as const).map((k) => q(["date", SLICES[k]], SESSION_METRICS)),
  ]);
  const [page, leads, events, forms] = await Promise.all([
    q(["date", SLICES.page], SESSION_METRICS),
    q(["date", ...SLICE_KEYS.map((k) => SLICES[k])], ["eventCount"], [LEAD_EVENT]),
    q(["date", "eventName"], ["eventCount", "totalUsers"]),
    q(["date", "pagePath", ...formDims.map(customDim)], ["eventCount"], [LEAD_EVENT]),
  ]);
  return { totals, slices: { channel, source, landing, device, page }, leads, events, forms, formDims };
}

type Acc = { sessions: number; users: number; newUsers: number; engagedSessions: number; durationSec: number; leads: number };
const zero = (): Acc => ({ sessions: 0, users: 0, newUsers: 0, engagedSessions: 0, durationSec: 0, leads: 0 });
const addSession = (a: Acc, m: number[]) => {
  a.sessions += m[0]; a.users += m[1]; a.newUsers += m[2]; a.engagedSessions += m[3]; a.durationSec += m[4] * m[0];
};
const sliceValue = (k: SliceKey, v: string) => (k === "landing" || k === "page" ? normPath(v) : v.trim() || "(not set)").slice(0, 300);
const clean = (v: string | undefined) => (!v || v === "(not set)" ? "" : v.trim().slice(0, 200));

/**
 * Writes GA4 rows of a date range: deletes the range in every table, then inserts —
 * re-running the same days overwrites, never duplicates. Landing pages / pages are normalised (no query string),
 * the rows that become the same path are summed.
 */
export async function writeGa4Range(r: DayRange, rows: Ga4RangeRows) {
  const SEP = "\u0001";
  const leadsByDay = new Map<string, number>();
  for (const x of rows.events) if (x.dims[1] === LEAD_EVENT) leadsByDay.set(x.dims[0], (leadsByDay.get(x.dims[0]) ?? 0) + x.mets[0]);
  const daily = rows.totals.map((x) => {
    const a = zero(); addSession(a, x.mets);
    return { date: toDay(x.dims[0]), ...a, durationSec: a.durationSec, leads: leadsByDay.get(x.dims[0]) ?? 0 };
  });
  // a day with form events but no sessions row (shouldn't happen) — still counted
  for (const [d, n] of leadsByDay) if (!rows.totals.some((x) => x.dims[0] === d)) daily.push({ date: toDay(d), ...zero(), leads: n });

  const slice = new Map<string, Acc>();
  const get = (k: string) => { let a = slice.get(k); if (!a) slice.set(k, (a = zero())); return a; };
  for (const k of SLICE_KEYS) for (const x of rows.slices[k]) addSession(get([x.dims[0], k, sliceValue(k, x.dims[1])].join(SEP)), x.mets);
  for (const x of rows.leads) SLICE_KEYS.forEach((k, i) => { get([x.dims[0], k, sliceValue(k, x.dims[i + 1])].join(SEP)).leads += x.mets[0]; });

  const ev = new Map<string, { count: number; users: number }>();
  for (const x of rows.events) {
    const k = [x.dims[0], x.dims[1].slice(0, 100)].join(SEP);
    const a = ev.get(k) ?? { count: 0, users: 0 };
    a.count += x.mets[0]; a.users += x.mets[1]; ev.set(k, a);
  }
  const fm = new Map<string, number>();
  for (const x of rows.forms) {
    const p: Record<string, string> = {};
    rows.formDims.forEach((name, i) => { p[name] = clean(x.dims[i + 2]); });
    const page = p.page ? normPath(p.page) : normPath(x.dims[1]);
    const k = [x.dims[0], p.form ?? "", page, p.source ?? "", p.service ?? "", p.channel ?? ""].join(SEP);
    fm.set(k, (fm.get(k) ?? 0) + x.mets[0]);
  }

  const range = { gte: toDay(r.from), lte: toDay(r.to) };
  const round = (a: Acc) => ({ ...a, durationSec: Math.round(a.durationSec * 100) / 100 });
  await db.$transaction(async (tx) => {
    await tx.ga4Daily.deleteMany({ where: { date: range } });
    await tx.ga4SliceDay.deleteMany({ where: { date: range } });
    await tx.ga4EventDay.deleteMany({ where: { date: range } });
    await tx.ga4FormDay.deleteMany({ where: { date: range } });
    if (daily.length) await tx.ga4Daily.createMany({ data: daily.map((d) => ({ ...d, durationSec: Math.round(d.durationSec * 100) / 100 })), skipDuplicates: true });
    const sd = [...slice].map(([k, a]) => { const [date, dim, value] = k.split(SEP); return { date: toDay(date), dim, value, ...round(a) }; });
    for (let i = 0; i < sd.length; i += 3000) await tx.ga4SliceDay.createMany({ data: sd.slice(i, i + 3000), skipDuplicates: true });
    const ed = [...ev].map(([k, a]) => { const [date, eventName] = k.split(SEP); return { date: toDay(date), eventName, ...a }; });
    if (ed.length) await tx.ga4EventDay.createMany({ data: ed, skipDuplicates: true });
    const fd = [...fm].map(([k, count]) => { const [date, form, page, source, service, channel] = k.split(SEP); return { date: toDay(date), form, page, source, service, channel, count }; });
    if (fd.length) await tx.ga4FormDay.createMany({ data: fd, skipDuplicates: true });
  }, { timeout: 60_000, maxWait: 15_000 });
}

const CHUNK_DAYS = 31;

/** The preset periods ending at `end` + the previous period of each (what the page's chips ask for) */
export function presetRanges(end: string): DayRange[] {
  const out = new Map<string, DayRange>();
  for (const p of SITE_RANGES) {
    const r = { from: p.from(end), to: end }, pr = prevRange(r);
    out.set(`${r.from}|${r.to}`, r); out.set(`${pr.from}|${pr.to}`, pr);
  }
  return [...out.values()];
}

/** Whole-period totals of the preset periods (replaces the old set — only the current `end` is kept) */
async function syncPeriods(propertyId: string, end: string, budget?: Budget) {
  const ranges = presetRanges(end);
  const mets = await runPeriodTotals(propertyId, ranges, SESSION_METRICS, budget);
  const data = ranges.map((r, i) => {
    const a = zero(); addSession(a, mets[i]);
    return { from: toDay(r.from), to: toDay(r.to), sessions: a.sessions, users: a.users, newUsers: a.newUsers, engagedSessions: a.engagedSessions, durationSec: Math.round(a.durationSec * 100) / 100 };
  });
  await db.$transaction([db.ga4Period.deleteMany({}), db.ga4Period.createMany({ data })]);
}

const errText = (e: unknown, propertyId: string) => {
  const msg = (e instanceof Error ? e.message : String(e)).slice(0, 400);
  const status = (e as { status?: number })?.status;
  if (status === 403) return `Службовий акаунт не має доступу до ресурсу GA4 ${propertyId}. Додайте його email у Google Analytics (Адміністратор → Керування доступом до ресурсу → «Глядач»). Відповідь Google: ${msg}`;
  return `Google Analytics: ${msg}`;
};

export type SiteSyncResult = { ok: boolean; refreshed: DayRange | null; history: DayRange | null; historyDone: boolean; error?: string; /** stopped for lack of time (not an error): what was loaded is stored, the next run continues */ partial?: boolean };

/**
 * One run (Vercel cron once a day, or the owner's «Оновити»):
 * 1) re-download the last 3 days (from the last loaded day − 2, so a missed cron is caught up);
 * 2) load older history backwards by months, until 16 months are there. Stops before the deadline.
 * `budget` (the function's deadline, see timeBudget.ts): every GA4 request of the run is capped by what is left of it.
 */
export async function runSiteSync(deadlineMs = 45_000, budget?: Budget): Promise<SiteSyncResult> {
  await ensureSiteSchema();
  const none = { refreshed: null, history: null, historyDone: false };
  if (keyInfo().state !== "ok") return { ok: false, ...none, error: "Ключ службового акаунта Google не підключено" };
  const propertyId = ga4PropertyId();
  if (!propertyId) return { ok: false, ...none, error: "GA4_PROPERTY_ID не підключено" };
  const stop = Date.now() + deadlineMs;
  const state = await db.ga4State.upsert({ where: { id: propertyId }, create: { id: propertyId }, update: {} });

  const end = siteEndDay(), start = siteHistoryStart(end);
  let refreshed = null as DayRange | null, history = null as DayRange | null;
  try {
    const registered = await customDimensions(propertyId, budget);
    // 1) the recent days
    const last = (await db.ga4Daily.aggregate({ _max: { date: true } }))._max.date;
    let from = addDays(end, -(SITE_REFETCH_DAYS - 1));
    if (last) { const l = addDays(dayKey(last), -(SITE_REFETCH_DAYS - 1)); if (l < from) from = l < start ? start : l; }
    for (let f = from; f <= end && Date.now() < stop; f = addDays(f, CHUNK_DAYS)) {
      const t = addDays(f, CHUNK_DAYS - 1) < end ? addDays(f, CHUNK_DAYS - 1) : end;
      await writeGa4Range({ from: f, to: t }, await fetchGa4Range(propertyId, { from: f, to: t }, registered, budget));
      refreshed = { from: refreshed?.from ?? f, to: t };
    }
    // 2) history backwards (cursor = the earliest day already loaded)
    let cursor = state.cursor ? dayKey(state.cursor) : from;
    if (!state.cursor) await db.ga4State.update({ where: { id: propertyId }, data: { cursor: toDay(cursor) } });
    while (cursor > start && Date.now() < stop - 8_000) {
      const t = addDays(cursor, -1);
      const f = addDays(t, -(CHUNK_DAYS - 1)) > start ? addDays(t, -(CHUNK_DAYS - 1)) : start;
      await writeGa4Range({ from: f, to: t }, await fetchGa4Range(propertyId, { from: f, to: t }, registered, budget));
      cursor = f;
      history = { from: f, to: history?.to ?? t };
      await db.ga4State.update({ where: { id: propertyId }, data: { cursor: toDay(cursor) } });
    }
    const historyDone = cursor <= start;
    if (Date.now() < stop) await syncPeriods(propertyId, end, budget);
    await db.ga4State.update({ where: { id: propertyId }, data: { historyDone, customDims: registered, lastSyncAt: new Date(), lastError: null, lastErrorAt: null } });
    return { ok: true, refreshed, history, historyDone };
  } catch (e) {
    // no time left for the next GA4 request: not an error — what was written stays, the next run continues
    if (isBudgetError(e)) return { ok: true, refreshed, history, historyDone: false, partial: true };
    const error = errText(e, propertyId);
    await db.ga4State.update({ where: { id: propertyId }, data: { lastError: error, lastErrorAt: new Date() } });
    return { ok: false, refreshed, history, historyDone: false, error };
  }
}

// ───────────────────────── report ─────────────────────────

type RawTotals = { sessions: unknown; users: unknown; newUsers: unknown; engagedSessions: unknown; durationSec: unknown; leads: unknown };
const SUMS = Prisma.sql`COALESCE(SUM(sessions),0) AS sessions, COALESCE(SUM(users),0) AS users, COALESCE(SUM("newUsers"),0) AS "newUsers",
  COALESCE(SUM("engagedSessions"),0) AS "engagedSessions", COALESCE(SUM("durationSec"),0) AS "durationSec", COALESCE(SUM(leads),0) AS leads`;
const totals = (r?: RawTotals): SiteTotals => (r ? {
  sessions: num(r.sessions), users: num(r.users), newUsers: num(r.newUsers), engagedSessions: num(r.engagedSessions), durationSec: num(r.durationSec), leads: num(r.leads),
} : { ...EMPTY_SITE });
const between = (r: DayRange) => Prisma.sql`date BETWEEN ${toDay(r.from)} AND ${toDay(r.to)}`;
/** Lead.createdAt (UTC) → the Kyiv day */
const LEAD_DAY = Prisma.sql`(("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Europe/Kyiv')::date`;

export async function siteStatus(): Promise<SiteStatus> {
  await ensureSiteSchema();
  const k = keyInfo();
  const propertyId = ga4PropertyId();
  const [s, bounds] = await Promise.all([
    propertyId ? db.ga4State.findUnique({ where: { id: propertyId } }) : null,
    db.ga4Daily.aggregate({ _min: { date: true }, _max: { date: true } }),
  ]);
  return {
    key: k.state === "ok" ? { state: "ok", email: k.email } : k.state === "bad_file" ? { state: "bad_file", reason: k.reason } : { state: k.state },
    propertyId,
    historyDone: !!s?.historyDone, cursor: s?.cursor ? dayKey(s.cursor) : null, lastSyncAt: s?.lastSyncAt?.toISOString() ?? null, lastError: s?.lastError ?? null,
    customDims: s?.customDims ?? [],
    dataFrom: bounds._min.date ? dayKey(bounds._min.date) : null,
    dataTo: bounds._max.date ? dayKey(bounds._max.date) : null,
    end: siteEndDay(),
  };
}

export async function siteReport(range: DayRange): Promise<SiteReport> {
  const status = await siteStatus();
  const prev = prevRange(range);
  const slice = (dim: SliceKey, limit: number) =>
    db.$queryRaw<(RawTotals & { value: string })[]>`SELECT value, ${SUMS} FROM "Ga4SliceDay" WHERE dim = ${dim} AND ${between(range)}
      GROUP BY value ORDER BY SUM(sessions) DESC, SUM(leads) DESC LIMIT ${limit}`;
  const crmWhere = (r: DayRange) => Prisma.sql`source IN (${Prisma.join(SITE_LEAD_SOURCES)}) AND ${LEAD_DAY} BETWEEN ${toDay(r.from)}::date AND ${toDay(r.to)}::date`;
  const [cur, prv, series, channels, sources, landings, devices, pages, events, eventsPrev, forms, params, crmDays, crmPrev, crmBySource] = await Promise.all([
    db.$queryRaw<RawTotals[]>`SELECT ${SUMS} FROM "Ga4Daily" WHERE ${between(range)}`,
    db.$queryRaw<RawTotals[]>`SELECT ${SUMS} FROM "Ga4Daily" WHERE ${between(prev)}`,
    db.$queryRaw<(RawTotals & { date: Date })[]>`SELECT date, ${SUMS} FROM "Ga4Daily" WHERE ${between(range)} GROUP BY date ORDER BY date`,
    slice("channel", 50), slice("source", 100), slice("landing", 100), slice("device", 10), slice("page", 500),
    db.$queryRaw<{ eventName: string; count: unknown; users: unknown }[]>`SELECT "eventName", SUM(count) AS count, SUM(users) AS users FROM "Ga4EventDay" WHERE ${between(range)} GROUP BY "eventName" ORDER BY SUM(count) DESC`,
    db.$queryRaw<{ eventName: string; count: unknown }[]>`SELECT "eventName", SUM(count) AS count FROM "Ga4EventDay" WHERE ${between(prev)} GROUP BY "eventName"`,
    db.$queryRaw<{ form: string; page: string; count: unknown }[]>`SELECT form, page, SUM(count) AS count FROM "Ga4FormDay" WHERE ${between(range)} GROUP BY form, page ORDER BY SUM(count) DESC LIMIT 100`,
    db.$queryRaw<{ param: "source" | "service" | "channel"; key: string; count: unknown }[]>`
      SELECT 'source' AS param, source AS key, SUM(count) AS count FROM "Ga4FormDay" WHERE ${between(range)} AND source <> '' GROUP BY source
      UNION ALL SELECT 'service', service, SUM(count) FROM "Ga4FormDay" WHERE ${between(range)} AND service <> '' GROUP BY service
      UNION ALL SELECT 'channel', channel, SUM(count) FROM "Ga4FormDay" WHERE ${between(range)} AND channel <> '' GROUP BY channel
      ORDER BY count DESC`,
    db.$queryRaw<{ day: Date; n: unknown }[]>`SELECT ${LEAD_DAY} AS day, COUNT(*) AS n FROM "Lead" WHERE ${crmWhere(range)} GROUP BY 1`,
    db.$queryRaw<{ n: unknown }[]>`SELECT COUNT(*) AS n FROM "Lead" WHERE ${crmWhere(prev)}`,
    db.$queryRaw<{ source: string; n: unknown }[]>`SELECT source, COUNT(*) AS n FROM "Lead" WHERE ${crmWhere(range)} GROUP BY source ORDER BY COUNT(*) DESC`,
  ]);
  // a preset period → GA4's own whole-period sessions / unique users (the sum of days differs a little: GA4 estimates)
  const periods = await db.ga4Period.findMany({ where: { OR: [range, prev].map((r) => ({ from: toDay(r.from), to: toDay(r.to) })) } });
  const exactOf = (r: DayRange, t: SiteTotals): SiteTotals | null => {
    const p = periods.find((x) => dayKey(x.from) === r.from && dayKey(x.to) === r.to);
    return p ? { ...t, sessions: p.sessions, users: p.users, newUsers: p.newUsers, engagedSessions: p.engagedSessions, durationSec: p.durationSec } : null;
  };
  const curT = totals(cur[0]), prevT = totals(prv[0]);
  const curX = exactOf(range, curT), prevX = exactOf(prev, prevT);
  const byDay = new Map(series.map((r) => [dayKey(r.date), totals(r)]));
  const crmByDay = new Map(crmDays.map((r) => [dayKey(r.day), num(r.n)]));
  const days: SiteReport["days"] = [];
  for (let d = range.from; d <= range.to; d = addDays(d, 1)) days.push({ date: d, ...(byDay.get(d) ?? EMPTY_SITE), crmLeads: crmByDay.get(d) ?? 0 });
  const rows = (x: (RawTotals & { value: string })[]): SiteRow[] => x.map((r) => ({ key: r.value, ...totals(r) }));
  const pageSessions = new Map(pages.map((p) => [p.value, num(p.sessions)]));
  const prevEv = new Map(eventsPrev.map((e) => [e.eventName, num(e.count)]));
  return {
    status, range, prevRange: prev,
    cur: curX ?? curT, prev: curX && prevX ? prevX : prevT, exact: !!curX,
    crm: { cur: [...crmByDay.values()].reduce((a, b) => a + b, 0), prev: num(crmPrev[0]?.n), bySource: crmBySource.map((r) => ({ key: r.source, count: num(r.n) })) },
    days,
    channels: rows(channels), sources: rows(sources), landings: rows(landings), devices: rows(devices),
    events: events.map((e) => ({ key: e.eventName, count: num(e.count), users: num(e.users), prev: prevEv.get(e.eventName) ?? 0 })),
    forms: forms.map((f) => ({ form: f.form, page: f.page, count: num(f.count), sessions: pageSessions.get(f.page) ?? 0 })),
    formParams: params.map((p) => ({ param: p.param, key: p.key, count: num(p.count) })),
  };
}
