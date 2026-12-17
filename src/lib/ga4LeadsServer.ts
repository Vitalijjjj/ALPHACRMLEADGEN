// GA4 «success_send_form» by minute → Ga4LeadEvent (server). Runs with the daily GA4 sync (/api/site/sync) and «Оновити».
import { refreshLeadChannels } from "@/lib/leadChannelServer";
import { db } from "@/lib/db";
import { ensureContextSchema } from "@/lib/contextSchema";
import { keyInfo } from "@/lib/gscApi";
import { availableDimensions, ga4PropertyId, runReport, type Ga4Row } from "@/lib/ga4Api";
import { LEAD_EVENT } from "@/lib/site";
import { daysToReplace, dayList, fetchWithFallback, toLeadRows, type LeadField } from "@/lib/ga4Leads";
import { runLeadAttribution, type AttributionRunResult } from "@/lib/leadAttributionServer";
import { MIN_STEP_MS, SKIPPED, isBudgetError, type Budget } from "@/lib/timeBudget";

/** the last N days (today included) are fetched again on every run — GA4 keeps refining them */
export const GA4_LEADS_WINDOW_DAYS = 3;
const LOG_KEEP_DAYS = 90;
/**
 * The GA4 property's reporting time zone (dateHourMinute is in it). The Admin API is off for our Google project,
 * so it can't be read automatically: set GA4_TIME_ZONE if the property is not on Kyiv time.
 */
export const ga4TimeZone = () => process.env.GA4_TIME_ZONE?.trim() || "Europe/Kyiv";

const toDay = (k: string) => new Date(`${k}T00:00:00Z`);
const todayIn = (tz: string, now = new Date()) => new Intl.DateTimeFormat("sv-SE", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
const shift = (k: string, n: number) => new Date(Date.parse(`${k}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export type Ga4LeadSyncResult = {
  ok: boolean; from: string; to: string; rows: number; dimsUsed: LeadField[];
  dropped: Partial<Record<LeadField, string>>; skippedDays: string[]; error?: string;
  /** the first pages were stored, the rest was not fetched for lack of time (the next run catches up — the window is 3 days) */
  partial?: boolean;
  /** part C: lead ↔ GA4 matching right after the sync (also when GA4 failed — level 2 needs no GA4) */
  attribution?: AttributionRunResult | { error: string } | { skipped: string };
};

export type LeadLogEntry = {
  from: string; to: string; rows: number; dimsUsed: LeadField[]; dropped: Partial<Record<LeadField, string>>;
  skippedDays: string[]; quota?: unknown; error: string | null;
};

/** everything the sync needs from the outside — real (GA4 + DB) in production, fakes in tests */
export interface LeadSyncIo {
  available(budget?: Budget): Promise<Set<string> | null>;
  report(dimensions: string[], range: { from: string; to: string }, o: { budget?: Budget; onQuota: (q: unknown) => void; onPartial: () => void }): Promise<Ga4Row[]>;
  filledDays(fields: LeadField[], from: string, to: string): Promise<Map<string, Set<string>>>;
  store(a: { replace: string[]; rows: ReturnType<typeof toLeadRows>["rows"]; partial: boolean }): Promise<void>;
  log(e: LeadLogEntry): Promise<void>;
  attribution(budget?: Budget): Promise<AttributionRunResult | { error: string }>;
}

/**
 * GA4 events step, then lead ↔ GA4 matching. With a `budget` (the function's deadline):
 *  · a step starts only with ≥ 15 s left — otherwise it is skipped and the journal gets «skipped: time budget (…)»;
 *  · a retry with fewer dimensions and the next page of a report start only with ≥ 10 s left (what is fetched is stored);
 *  · every GA4 request has a timeout of min(30 s, left − 5 s) (see ga4Api).
 */
export async function leadSyncCore(io: LeadSyncIo, tz: string, now: Date, budget?: Budget): Promise<Ga4LeadSyncResult> {
  const to = todayIn(tz, now), from = shift(to, -(GA4_LEADS_WINDOW_DAYS - 1));
  const base: Ga4LeadSyncResult = { ok: false, from, to, rows: 0, dimsUsed: [], dropped: {}, skippedDays: [] };
  const enough = () => !budget || budget.left() >= MIN_STEP_MS;

  let quota: unknown = null;
  let result = base;
  if (!enough()) {
    result = { ...base, error: `${SKIPPED} (GA4 events)` };
  } else {
    try {
      const available = await io.available(budget);
      let partial = false;
      const got = await fetchWithFallback(
        (dimensions) => io.report(dimensions, { from, to }, { budget, onQuota: (q) => { quota = q; }, onPartial: () => { partial = true; } }),
        available, budget,
      );
      const days = dayList(from, to);
      const { rows } = toLeadRows(got.rows, got.fields, tz);
      const droppedFields = Object.keys(got.dropped) as LeadField[];
      // which stored days have values in the fields this run had to drop
      const filled = droppedFields.length ? await io.filledDays(droppedFields, from, to) : new Map<string, Set<string>>();
      const { replace, skip } = daysToReplace(days, droppedFields, filled);
      const keep = new Set(replace);
      const data = rows.filter((r) => keep.has(r.day));
      // a truncated report never replaces whole days (that would delete good rows) — it only adds what it got
      await io.store({ replace: partial ? [] : replace, rows: data, partial });
      result = { ok: true, from, to, rows: data.length, dimsUsed: got.fields, dropped: got.dropped, skippedDays: skip, ...(partial ? { partial: true, error: `partial: ${SKIPPED}` } : {}) };
    } catch (e) {
      result = { ...base, error: isBudgetError(e) ? e.message : `Google Analytics: ${(e instanceof Error ? e.message : String(e)).slice(0, 300)}` };
    }
  }
  // the log holds counts, field names and Google's messages only — never lead data
  await io.log({ from, to, rows: result.rows, dimsUsed: result.dimsUsed, dropped: result.dropped, skippedDays: result.skippedDays, quota, error: result.error ?? null }).catch(() => null);

  let attribution: Ga4LeadSyncResult["attribution"];
  if (!enough()) {
    attribution = { skipped: SKIPPED };
    await io.log({ from, to, rows: 0, dimsUsed: [], dropped: {}, skippedDays: [], error: `${SKIPPED} (attribution)` }).catch(() => null);
  } else {
    attribution = await io.attribution(budget).catch((e) => ({ error: (e instanceof Error ? e.message : String(e)).slice(0, 300) }));
  }
  return { ...result, attribution };
}

function realIo(property: string, tz: string, now: Date): LeadSyncIo {
  return {
    available: (budget) => availableDimensions(property, budget).then((d) => new Set(d)).catch(() => null),
    report: (dimensions, { from, to }, o) => runReport(property, { from, to, dimensions, metrics: ["eventCount"], events: [LEAD_EVENT], onQuota: o.onQuota, budget: o.budget, onPartial: o.onPartial }),
    async filledDays(fields, from, to) {
      const filled = new Map<string, Set<string>>();
      const old = await db.ga4LeadEvent.findMany({ where: { day: { gte: toDay(from), lte: toDay(to) } }, select: Object.fromEntries([["day", true], ...fields.map((f) => [f, true])]) as { day: true } });
      for (const r of old as unknown as Record<string, unknown>[]) {
        const d = (r.day as Date).toISOString().slice(0, 10);
        const s = filled.get(d) ?? new Set<string>();
        for (const f of fields) if (r[f]) s.add(f);
        filled.set(d, s);
      }
      return filled;
    },
    async store({ replace, rows, partial }) {
      const data = rows.map((r) => ({ ...r, day: toDay(r.day) }));
      if (partial) { await db.ga4LeadEvent.createMany({ data, skipDuplicates: true }); return; }
      await db.$transaction([
        db.ga4LeadEvent.deleteMany({ where: { day: { in: replace.map(toDay) } } }),
        db.ga4LeadEvent.createMany({ data, skipDuplicates: true }),
      ]);
    },
    async log(e) {
      await db.ga4LeadSyncLog.create({
        data: { from: toDay(e.from), to: toDay(e.to), rows: e.rows, dimsUsed: e.dimsUsed, dropped: e.dropped as object, skippedDays: e.skippedDays, quota: (e.quota ?? undefined) as object | undefined, error: e.error },
      });
      await db.ga4LeadSyncLog.deleteMany({ where: { at: { lt: new Date(now.getTime() - LOG_KEEP_DAYS * 86_400_000) } } }).catch(() => null);
    },
    attribution: async (budget) => {
      const r = await runLeadAttribution(tz, now, { budget });
      // «Звідки лід»: leads of the last 5 days (+ those without a row) after every sync; never fails the sync
      await refreshLeadChannels(now).catch((e) => console.error("lead channels:", e));
      return r;
    },
  };
}

export async function runGa4LeadSync(now = new Date(), opts: { budget?: Budget } = {}): Promise<Ga4LeadSyncResult> {
  const tz = ga4TimeZone();
  const to = todayIn(tz, now), from = shift(to, -(GA4_LEADS_WINDOW_DAYS - 1));
  const base: Ga4LeadSyncResult = { ok: false, from, to, rows: 0, dimsUsed: [], dropped: {}, skippedDays: [] };
  const property = ga4PropertyId();
  if (keyInfo().state !== "ok") return { ...base, error: "Ключ службового акаунта Google не підключено" };
  if (!property) return { ...base, error: "GA4_PROPERTY_ID не підключено" };
  await ensureContextSchema();
  return leadSyncCore(realIo(property, tz, now), tz, now, opts.budget);
}

/** a step of /api/site/sync that did not run (e.g. the Google sheets with too little time left) → the same journal (Ga4LeadSyncLog) */
export async function logSiteStepSkipped(reason: string, now = new Date()): Promise<void> {
  const day = toDay(now.toISOString().slice(0, 10));
  await db.ga4LeadSyncLog.create({ data: { from: day, to: day, rows: 0, dimsUsed: [], dropped: {}, skippedDays: [], error: reason } });
}
