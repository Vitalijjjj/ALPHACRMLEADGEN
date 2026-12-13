// GA4 «success_send_form» by minute → Ga4LeadEvent. Pure part (no DB, no network): dimensions, fallbacks, row parsing,
// the data-loss guard. Server part: src/lib/ga4LeadsServer.ts.
import { createHash } from "crypto";
import { MIN_RETRY_MS, TimeBudgetError, type Budget } from "@/lib/timeBudget";
import { zonedToUtc } from "@/lib/tz";

/** Our field → GA4 dimension. lead_id is the event parameter the site sends with success_send_form. */
export const LEAD_DIMS = {
  siteLeadId: "customEvent:lead_id",
  dhm: "dateHourMinute",
  sourceMedium: "sessionSourceMedium",
  campaign: "sessionCampaignName",
  adsCampaignType: "sessionGoogleAdsCampaignType",
  landingPage: "landingPage",
  pagePath: "pagePath",
  device: "deviceCategory",
  city: "city",
} as const;
export type LeadField = keyof typeof LEAD_DIMS;
export const LEAD_FIELDS = Object.keys(LEAD_DIMS) as LeadField[];
/** Fields stored as text values (everything but the minute) */
export const VALUE_FIELDS = LEAD_FIELDS.filter((f) => f !== "dhm") as Exclude<LeadField, "dhm">[];

/**
 * Which field to give up when GA4 refuses the request and its message names none of ours.
 * lead_id goes last; dateHourMinute is never dropped — without the minute the rows are useless, the run fails instead.
 */
export const DROP_ORDER: LeadField[] = ["adsCampaignType", "city", "pagePath", "device", "campaign", "landingPage", "sourceMedium", "siteLeadId"];

/** GA4 says «no value» this way — stored as empty */
const NOT_SET = new Set(["(not set)", "(data not available)", "not set"]);
export const cleanValue = (v: string | undefined) => {
  const s = (v ?? "").trim();
  return NOT_SET.has(s.toLowerCase()) ? "" : s.slice(0, 300);
};

/** The field the GA4 error message is about (e.g. «Field customEvent:lead_id is not a valid dimension»), if it is one we still ask for */
export function fieldNamedInError(message: string, fields: LeadField[]): LeadField | null {
  // longest names first: «landingPage» must not be found inside «landingPagePlusQueryString» and the like
  const sorted = [...fields].filter((f) => f !== "dhm").sort((a, b) => LEAD_DIMS[b].length - LEAD_DIMS[a].length);
  for (const f of sorted) {
    const name = LEAD_DIMS[f].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`(^|[^A-Za-z0-9:_])${name}($|[^A-Za-z0-9_])`).test(message)) return f;
  }
  return null;
}

/** Next field to drop after a 400: the one the message names, else by DROP_ORDER; null = nothing left to drop */
export function nextDrop(message: string, fields: LeadField[]): LeadField | null {
  const named = fieldNamedInError(message, fields);
  if (named) return named;
  return DROP_ORDER.find((f) => fields.includes(f)) ?? null;
}

export type LeadEventRow = {
  key: string; day: string; minuteAt: Date; dhm: string; count: number; dims: string[];
} & Record<Exclude<LeadField, "dhm">, string>;

/** «YYYYMMDDHHmm» in the property zone → { day, UTC instant } */
export function parseDhm(dhm: string, tz: string): { day: string; at: Date } | null {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(dhm.trim());
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  return { day: `${m[1]}-${m[2]}-${m[3]}`, at: zonedToUtc(y, mo, d, h, mi, tz) };
}

/**
 * GA4 rows (dims in the order of `fields`, metric eventCount) → table rows. Rows that come out identical are summed.
 * Fields not requested are empty; `dims` lists the requested ones (so a later run knows what a row could have had).
 */
export function toLeadRows(rows: { dims: string[]; mets: number[] }[], fields: LeadField[], tz: string): { rows: LeadEventRow[]; bad: number } {
  const di = fields.indexOf("dhm");
  if (di < 0) throw new Error("dateHourMinute is required");
  const out = new Map<string, LeadEventRow>();
  let bad = 0;
  for (const r of rows) {
    const t = parseDhm(r.dims[di] ?? "", tz);
    if (!t) { bad++; continue; }
    const vals = Object.fromEntries(VALUE_FIELDS.map((f) => [f, fields.includes(f) ? cleanValue(r.dims[fields.indexOf(f)]) : ""])) as Record<Exclude<LeadField, "dhm">, string>;
    const dhm = r.dims[di].trim();
    const key = createHash("sha1").update([dhm, ...VALUE_FIELDS.map((f) => vals[f])].join("\u0001")).digest("hex");
    const prev = out.get(key);
    if (prev) { prev.count += r.mets[0] ?? 0; continue; }
    out.set(key, { key, day: t.day, minuteAt: t.at, dhm, count: r.mets[0] ?? 0, dims: [...fields], ...vals });
  }
  return { rows: [...out.values()], bad };
}

/**
 * Data-loss guard. A run that had to drop fields would replace a day's rows with poorer ones.
 * A day is replaced only if none of its stored rows has a value in a dropped field; otherwise it is kept as it was
 * (skipped and logged) — the next full run refreshes it. Chosen over merging: with fewer dimensions GA4 groups rows
 * differently (several stored rows fold into one), so there is no safe row-to-row merge.
 */
export function daysToReplace(days: string[], dropped: LeadField[], filled: Map<string, Set<string>>): { replace: string[]; skip: string[] } {
  const replace: string[] = [], skip: string[] = [];
  for (const d of days) {
    const f = filled.get(d);
    if (dropped.length && f && dropped.some((x) => f.has(x))) skip.push(d);
    else replace.push(d);
  }
  return { replace, skip };
}

/** YYYY-MM-DD days from `from` to `to` inclusive */
export function dayList(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

export type FetchOutcome = { rows: { dims: string[]; mets: number[] }[]; fields: LeadField[]; dropped: Partial<Record<LeadField, string>> };

/**
 * Asks GA4 with every field; fields the property doesn't offer are left out up front (`available`, from metadata).
 * A 400 (unknown / incompatible dimension) → drop one field (named in the message, else by DROP_ORDER) and ask again.
 * Any other error, or nothing left to drop, is thrown. `run` gets GA4 dimension names in the order of `fields`.
 */
export async function fetchWithFallback(
  run: (dimensions: string[]) => Promise<{ dims: string[]; mets: number[] }[]>,
  available: Set<string> | null,
  budget?: Budget,
): Promise<FetchOutcome> {
  let fields = [...LEAD_FIELDS];
  const dropped: Partial<Record<LeadField, string>> = {};
  if (available) {
    if (!available.has(LEAD_DIMS.dhm)) throw new Error("GA4: немає виміру dateHourMinute");
    for (const f of fields) if (f !== "dhm" && !available.has(LEAD_DIMS[f])) dropped[f] = "немає в метаданих ресурсу (параметр не зареєстровано як вимір)";
    fields = fields.filter((f) => !(f in dropped));
  }
  for (;;) {
    try {
      return { rows: await run(fields.map((f) => LEAD_DIMS[f])), fields, dropped };
    } catch (e) {
      const status = (e as { status?: number })?.status;
      const msg = e instanceof Error ? e.message : String(e);
      if (status !== 400) throw e;
      const f = nextDrop(msg, fields);
      if (!f) throw e;
      if (budget && budget.left() < MIN_RETRY_MS) throw new TimeBudgetError("GA4 retry"); // no time for one more request — the next run asks again
      dropped[f] = `GA4 400: ${msg.slice(0, 200)}`;
      fields = fields.filter((x) => x !== f);
    }
  }
}
