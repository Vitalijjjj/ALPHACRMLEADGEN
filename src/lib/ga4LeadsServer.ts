// GA4 «success_send_form» by minute → Ga4LeadEvent (server). Runs with the daily GA4 sync (/api/site/sync) and «Оновити».
import { db } from "@/lib/db";
import { ensureContextSchema } from "@/lib/contextSchema";
import { keyInfo } from "@/lib/gscApi";
import { availableDimensions, ga4PropertyId, runReport } from "@/lib/ga4Api";
import { LEAD_EVENT } from "@/lib/site";
import { daysToReplace, dayList, fetchWithFallback, toLeadRows, type LeadField } from "@/lib/ga4Leads";
import { runLeadAttribution, type AttributionRunResult } from "@/lib/leadAttributionServer";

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
  /** part C: lead ↔ GA4 matching right after the sync (also when GA4 failed — level 2 needs no GA4) */
  attribution?: AttributionRunResult | { error: string };
};

export async function runGa4LeadSync(now = new Date()): Promise<Ga4LeadSyncResult> {
  const tz = ga4TimeZone();
  const to = todayIn(tz, now), from = shift(to, -(GA4_LEADS_WINDOW_DAYS - 1));
  const base: Ga4LeadSyncResult = { ok: false, from, to, rows: 0, dimsUsed: [], dropped: {}, skippedDays: [] };
  const property = ga4PropertyId();
  if (keyInfo().state !== "ok") return { ...base, error: "Ключ службового акаунта Google не підключено" };
  if (!property) return { ...base, error: "GA4_PROPERTY_ID не підключено" };
  await ensureContextSchema();

  let quota: unknown = null;
  let result = base;
  try {
    const available = await availableDimensions(property).then((d) => new Set(d)).catch(() => null);
    const got = await fetchWithFallback(
      (dimensions) => runReport(property, { from, to, dimensions, metrics: ["eventCount"], events: [LEAD_EVENT], onQuota: (q) => { quota = q; } }),
      available,
    );
    const days = dayList(from, to);
    const { rows } = toLeadRows(got.rows, got.fields, tz);
    const droppedFields = Object.keys(got.dropped) as LeadField[];

    // which stored days have values in the fields this run had to drop
    const filled = new Map<string, Set<string>>();
    if (droppedFields.length) {
      const old = await db.ga4LeadEvent.findMany({ where: { day: { gte: toDay(from), lte: toDay(to) } }, select: Object.fromEntries([["day", true], ...droppedFields.map((f) => [f, true])]) as { day: true } });
      for (const r of old as unknown as Record<string, unknown>[]) {
        const d = (r.day as Date).toISOString().slice(0, 10);
        const s = filled.get(d) ?? new Set<string>();
        for (const f of droppedFields) if (r[f]) s.add(f);
        filled.set(d, s);
      }
    }
    const { replace, skip } = daysToReplace(days, droppedFields, filled);
    const keep = new Set(replace);
    const data = rows.filter((r) => keep.has(r.day)).map((r) => ({ ...r, day: toDay(r.day) }));
    await db.$transaction([
      db.ga4LeadEvent.deleteMany({ where: { day: { in: replace.map(toDay) } } }),
      db.ga4LeadEvent.createMany({ data, skipDuplicates: true }),
    ]);
    result = { ok: true, from, to, rows: data.length, dimsUsed: got.fields, dropped: got.dropped, skippedDays: skip };
  } catch (e) {
    result = { ...base, error: `Google Analytics: ${(e instanceof Error ? e.message : String(e)).slice(0, 300)}` };
  }
  // the log holds counts, field names and Google's messages only — never lead data
  await db.ga4LeadSyncLog.create({
    data: {
      from: toDay(from), to: toDay(to), rows: result.rows, dimsUsed: result.dimsUsed, dropped: result.dropped as object,
      skippedDays: result.skippedDays, quota: (quota ?? undefined) as object | undefined, error: result.error ?? null,
    },
  }).catch(() => null);
  await db.ga4LeadSyncLog.deleteMany({ where: { at: { lt: new Date(now.getTime() - LOG_KEEP_DAYS * 86_400_000) } } }).catch(() => null);
  const attribution = await runLeadAttribution(tz, now).catch((e) => ({ error: (e instanceof Error ? e.message : String(e)).slice(0, 300) }));
  return { ...result, attribution };
}
