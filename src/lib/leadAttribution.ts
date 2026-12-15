// Context analytics, part C (pure): which GA4 «success_send_form» event a site lead is.
// Levels: 3 — the event carries the lead's site_lead_id; 2 — the lead has gclid / gbraid / wbraid / utm_source;
// 1 — estimate: exactly one free GA4 event within ±3 min of the lead; 0 — unknown.
// The highest level wins and a lower result never overwrites a higher stored one. Nothing here touches Lead.
import { KYIV_TZ, parseZoned } from "@/lib/tz";
import { parseDhm } from "@/lib/ga4Leads";
import { SITE_LEAD_SOURCES } from "@/lib/site";

export const WINDOW_SEC = 180;
/** leads at levels 0–2 whose moment is younger than this are looked at again on every GA4 sync */
export const RECHECK_DAYS = 5;

export type Level = 0 | 1 | 2 | 3;
export const GA4_COPY = ["sourceMedium", "campaign", "adsCampaignType", "landingPage", "device", "city"] as const;
export type Ga4Copy = Record<(typeof GA4_COPY)[number], string>;

/** a lead as the matcher needs it: no name / phone / email, only the technical keys of customFields */
export type AttrLead = { id: string; createdAt: Date; source: string | null; tech: Record<string, string | null | undefined>; submittedAt?: Date | null };
export type AttrEvent = { key: string; dhm: string; siteLeadId: string; count: number } & Ga4Copy;
export type Attribution = {
  leadId: string; level: Level; method: string; ga4Key: string | null; deltaSec: number | null;
  matchedAt: Date; checkedAt: Date;
} & Ga4Copy;

const EMPTY: Ga4Copy = { sourceMedium: "", campaign: "", adsCampaignType: "", landingPage: "", device: "", city: "" };
const t = (l: AttrLead, k: string) => (l.tech[k] ?? "").toString().trim();
const SITE = new Set(SITE_LEAD_SOURCES.map((s) => s.toLowerCase()));

export const siteLeadIdOf = (l: AttrLead) => t(l, "site_lead_id");

/** only site leads are matched: source «Контекст» / «Сайт» / «Органіка» / «Прямий» (any case) or a site_lead_id */
export const isSiteLead = (l: AttrLead) => SITE.has((l.source ?? "").trim().toLowerCase()) || !!siteLeadIdOf(l);

/** «Час заявки» (submittedAt) when set; else lead_date + lead_time (Kyiv, DST-aware) when present and valid; else createdAt (UTC) */
export function leadMoment(l: AttrLead): Date {
  if (l.submittedAt && !Number.isNaN(new Date(l.submittedAt).getTime())) return new Date(l.submittedAt);
  const d = t(l, "lead_date"), tm = t(l, "lead_time");
  return (d && tm && parseZoned(d, tm, KYIV_TZ)) || l.createdAt;
}

/** a lead is (re)checked when it has no row yet, or is below level 3 and younger than RECHECK_DAYS */
export function needsCheck(stored: Pick<Attribution, "level"> | undefined, moment: Date, now: Date): boolean {
  if (!stored) return true;
  if (stored.level >= 3) return false;
  return now.getTime() - moment.getTime() < RECHECK_DAYS * 86_400_000;
}

/** GA4 dateHourMinute (property zone) → UTC minute start */
export const eventMinute = (e: Pick<AttrEvent, "dhm">, tz: string) => parseDhm(e.dhm, tz)?.at ?? null;

/**
 * The event's minute [m, m+60 s) overlaps [T − 3 min, T + 3 min] — GA4 only knows the minute.
 * deltaSec = m − T (negative: the GA4 minute starts before the lead moment).
 */
export function inWindow(minute: Date, moment: Date): boolean {
  const m = minute.getTime(), T = moment.getTime();
  return m + 60_000 > T - WINDOW_SEC * 1000 && m <= T + WINDOW_SEC * 1000;
}

const copy = (e: Ga4Copy): Ga4Copy => Object.fromEntries(GA4_COPY.map((f) => [f, e[f] ?? ""])) as Ga4Copy;

type Fresh = Omit<Attribution, "matchedAt" | "checkedAt">;

function byTech(l: AttrLead): Fresh | null {
  const id = l.id;
  for (const m of ["gclid", "gbraid", "wbraid"] as const) {
    if (t(l, m)) {
      const src = t(l, "utm_source") || "google";
      return { leadId: id, level: 2, method: m, ga4Key: null, deltaSec: null, ...EMPTY, sourceMedium: `${src} / ${t(l, "utm_medium") || "cpc"}`, campaign: t(l, "utm_campaign") };
    }
  }
  if (t(l, "utm_source")) {
    return { leadId: id, level: 2, method: "utm", ga4Key: null, deltaSec: null, ...EMPTY, sourceMedium: `${t(l, "utm_source")} / ${t(l, "utm_medium") || "(none)"}`, campaign: t(l, "utm_campaign") };
  }
  return null;
}

/**
 * Fresh results for `leads`, merged with what is stored (no downgrade).
 * - stored: every stored row that holds an event (ga4Key) + the rows of `leads` — other leads' keys are «taken»;
 * - siteLeadOwners: site_lead_id → lead id over the whole CRM — an event with a site_lead_id of another lead is taken;
 * - an event row with count n can be n leads; level 1 needs exactly one free unit in the window;
 * - if several leads of this run pick the same last free unit, none of them gets it (ambiguous → 0).
 */
export function matchLeads(args: {
  leads: AttrLead[]; events: AttrEvent[]; stored: Attribution[]; siteLeadOwners: Map<string, string>; tz: string; now: Date;
}): Attribution[] {
  const { leads, events, stored, siteLeadOwners, tz, now } = args;
  const storedBy = new Map(stored.map((s) => [s.leadId, s]));
  const claimers = new Map<string, Set<string>>();
  for (const s of stored) if (s.ga4Key && s.level >= 1) {
    const set = claimers.get(s.ga4Key) ?? new Set<string>();
    set.add(s.leadId);
    claimers.set(s.ga4Key, set);
  }
  const takenBy = (key: string, ids: Set<string>) => [...(claimers.get(key) ?? [])].filter((id) => !ids.has(id)).length;
  const minutes = new Map(events.map((e) => [e.key, eventMinute(e, tz)]));
  const bySiteId = new Map<string, AttrEvent>();
  for (const e of events) if (e.siteLeadId && !bySiteId.has(e.siteLeadId)) bySiteId.set(e.siteLeadId, e);

  const fresh = new Map<string, Fresh>();
  const picks = new Map<string, string[]>(); // ga4Key → leads of this run that picked it at level 1
  for (const l of leads) {
    const T = leadMoment(l);
    const delta = (e: AttrEvent) => { const m = minutes.get(e.key); return m ? Math.round((m.getTime() - T.getTime()) / 1000) : null; };
    const sid = siteLeadIdOf(l);
    const exact = sid ? bySiteId.get(sid) : undefined;
    if (exact) { fresh.set(l.id, { leadId: l.id, level: 3, method: "site_lead_id", ga4Key: exact.key, deltaSec: delta(exact), ...copy(exact) }); continue; }
    const tech = byTech(l);
    if (tech) { fresh.set(l.id, tech); continue; }

    const self = new Set([l.id]);
    let free = 0;
    let only: AttrEvent | null = null;
    for (const e of events) {
      const m = minutes.get(e.key);
      if (!m || !inWindow(m, T)) continue;
      if (e.siteLeadId) {
        const owner = siteLeadOwners.get(e.siteLeadId);
        if (owner && owner !== l.id) continue; // another lead's request
        if (sid && e.siteLeadId !== sid) continue; // the event names a different request
      }
      const units = e.count - takenBy(e.key, self);
      if (units <= 0) continue;
      free += units;
      only = e;
    }
    if (free === 1 && only) {
      fresh.set(l.id, { leadId: l.id, level: 1, method: "time", ga4Key: only.key, deltaSec: delta(only), ...copy(only) });
      picks.set(only.key, [...(picks.get(only.key) ?? []), l.id]);
    } else {
      fresh.set(l.id, { leadId: l.id, level: 0, method: free > 1 ? "ambiguous" : "none", ga4Key: null, deltaSec: null, ...EMPTY });
    }
  }
  // two leads of this run on the same last free unit → neither
  for (const [key, ids] of picks) {
    const e = events.find((x) => x.key === key)!;
    if (ids.length > e.count - takenBy(key, new Set(ids))) {
      for (const id of ids) fresh.set(id, { leadId: id, level: 0, method: "ambiguous", ga4Key: null, deltaSec: null, ...EMPTY });
    }
  }

  return leads.map((l) => mergeAttribution(storedBy.get(l.id), fresh.get(l.id)!, now));
}

/** the stored row wins when the fresh one is lower; matchedAt moves only when the level or the event changes */
export function mergeAttribution(old: Attribution | undefined, next: Fresh, now: Date): Attribution {
  if (!old) return { ...next, matchedAt: now, checkedAt: now };
  if (next.level < old.level) return { ...old, checkedAt: now };
  const same = next.level === old.level && next.ga4Key === old.ga4Key;
  return { ...next, matchedAt: same ? old.matchedAt : now, checkedAt: now };
}
