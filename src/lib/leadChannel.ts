// «Звідки лід» — the lead's channel, by priority (pure; leadChannelServer.ts stores it in LeadChannel):
//  1. a GA4 event matched to the lead (LeadAttribution level 3 «Точно» or 1 «Оцінка») → sessionGoogleAdsCampaignType + campaign + source / medium;
//  2. else campaignid in the lead → campaign name and type from GAdsDaily (column `channel`: SEARCH / PERFORMANCE_MAX / …);
//  3. else gclid / gbraid / wbraid → «Google Ads (тип невідомий)»;
//  4. fbclid or utm_source facebook / instagram (or a Facebook lead form) → «Meta (Таргет)»;
//  5. utm without ads or a referrer → «Органіка / реферал» with the domain;
//  6. no marks but a «Джерело» → the channel from it (certainty «З джерела»): Контекст / Сайт → Google Ads, Таргет → Meta (Таргет),
//     Органіка → Органіка, Прямий → Прямий, anything else (Партнерка, Рекомендація …) as it is;
//  7. nothing at all → «Прямий / невідомо»; a site lead younger than 48 h with no GA4 match yet → «Очікує GA4».
// Marks win over the source; when they disagree the list shows a small mark (sourceMismatch).
// A manager's manual choice is stored with manual = true and is never overwritten.

export const CHANNELS = ["Google Ads", "Meta (Таргет)", "Органіка / реферал", "Прямий / невідомо"] as const;
/** a computed channel: one of CHANNELS, «Органіка» / «Прямий» or another «Джерело» value as it is */
export type Channel = string;
/** the filter «Канал»: the computed channels + the ones that come from «Джерело» */
export const FILTER_CHANNELS = ["Google Ads", "Meta (Таргет)", "Органіка / реферал", "Органіка", "Прямий", "Прямий / невідомо"] as const;
export const CAMPAIGN_TYPES = ["Search", "Performance Max", "Demand Gen", "Display", "Video", "Shopping"] as const;
export const UNKNOWN_TYPE = "тип невідомий";

export const CERTAINTY = { exact: "Точно", labels: "За мітками", estimate: "Оцінка", source: "З джерела", unknown: "Невідомо", pending: "Очікує GA4", manual: "Вручну" } as const;
export type Certainty = keyof typeof CERTAINTY;

export type ChannelInfo = {
  channel: Channel;
  campaignType: string; // only for Google Ads: one of CAMPAIGN_TYPES or UNKNOWN_TYPE; else ""
  campaign: string;
  keyword: string;
  landing: string;
  device: string;
  city: string;
  sourceMedium: string;
  domain: string; // organic / referral: where from
  certainty: Certainty;
  labels: string[]; // which marks decided it (gclid, utm_source=…, GA4 рівень 3 …) — names only, never values of personal data
  fromInquiry?: boolean; // taken from a repeat inquiry (LeadInquiry): never written back into «Джерело»
};

export type ChannelInput = {
  createdAt: Date;
  source?: string | null;
  cf: Record<string, unknown>; // the lead's customFields (technical keys)
  attr?: { level: number; sourceMedium: string; campaign: string; adsCampaignType: string; landingPage: string; device: string; city: string } | null;
  gads?: { campaignName: string; channel: string } | null; // GAdsDaily row of cf.campaignid
  siteLead?: boolean; // a site request (GA4 can still match it) — only those can be «Очікує GA4»
  now: Date;
};

const s = (v: unknown) => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");
const NOT_SET = /^\(?(not set|none|other)\)?$/i;
const clean = (v: unknown) => { const x = s(v); return NOT_SET.test(x) ? "" : x; };

/** GA4 sessionGoogleAdsCampaignType or the Google Ads API channel (SEARCH, PERFORMANCE_MAX …) → one name */
export function campaignTypeName(v: string): string {
  const k = clean(v).toLowerCase().replace(/[\s_-]+/g, "");
  if (!k) return "";
  if (k === "search") return "Search";
  if (k === "performancemax" || k === "pmax") return "Performance Max";
  if (k === "demandgen" || k === "discovery") return "Demand Gen";
  if (k === "display") return "Display";
  if (k === "video" || k === "youtube") return "Video";
  if (k === "shopping") return "Shopping";
  return clean(v);
}

const META_SRC = /^(facebook|fb|instagram|ig|meta|an|msg)$/i;
const domainOf = (u: string) => { try { return new URL(/^https?:\/\//.test(u) ? u : `https://${u}`).hostname.replace(/^www\./, ""); } catch { return ""; } };
const isGoogleAdsSm = (sm: string) => /^google \/ cpc$/i.test(sm) || /\/ (cpc|ppc|paid)/i.test(sm) && /google/i.test(sm);
const isMetaSm = (sm: string) => META_SRC.test(sm.split("/")[0]?.trim() ?? "") || /facebook|instagram/i.test(sm.split("/")[0] ?? "");

const HOURS48 = 48 * 3_600_000;

/** «Джерело» → channel when a lead has no technical marks; null = no source */
export function channelFromSource(source: string | null | undefined): string | null {
  const v = (source ?? "").trim();
  if (!v) return null;
  const k = v.toLowerCase();
  if (k === "контекст" || k === "сайт") return "Google Ads";
  if (k === "таргет") return "Meta (Таргет)";
  if (k === "органіка") return "Органіка";
  if (k === "прямий") return "Прямий";
  return v;
}
/** «Джерело» values that give this channel (the filter «Канал»): Google Ads ← Контекст, Сайт … ; any other channel ← itself */
export function sourcesForChannel(channel: string): string[] {
  if (channel === "Google Ads") return ["Контекст", "Сайт"];
  if (channel === "Meta (Таргет)") return ["Таргет"];
  if ((CHANNELS as readonly string[]).includes(channel)) return [];
  return [channel];
}

type ChannelHead = Pick<ChannelInfo, "channel" | "campaignType" | "certainty"> & Partial<Pick<ChannelInfo, "labels" | "domain">>;
/** a stored channel with no marks («Невідомо» / «Очікує GA4») → the channel from «Джерело»; anything else as it is */
export function withSource<T extends ChannelHead>(c: T, source: string | null | undefined): T {
  if (c.certainty !== "unknown" && c.certainty !== "pending") return c;
  const ch = channelFromSource(source);
  if (!ch) return c;
  return { ...c, channel: ch, campaignType: ch === "Google Ads" ? UNKNOWN_TYPE : "", certainty: "source", labels: ["Джерело"], domain: "" };
}

const MARKED = new Set<Certainty>(["exact", "labels", "estimate"]);
/** decided by technical marks / GA4 (not by «Джерело», not by hand, not «Невідомо») */
export const byMarks = (c: Pick<ChannelInfo, "certainty">) => MARKED.has(c.certainty);

/** repeat inquiries: the lead's own channel + the channel of its LATEST inquiry that has marks (null = none).
 *  The lead has no marks → the inquiry's channel and certainty («З джерела» / «Невідомо» give way to it);
 *  both have marks and differ → the lead's channel, `repeat` = the inquiry's channel (the list shows «повторно: …»). A manual choice stays. */
export function withInquiry<T extends ChannelInfo & { manual?: boolean }>(c: T, inq: ChannelInfo | null | undefined): { c: T; repeat: string | null } {
  if (!inq || !byMarks(inq) || c.manual || c.certainty === "manual") return { c, repeat: null };
  if (!byMarks(c)) return { c: { ...c, ...inq, labels: [...inq.labels, "повторне звернення"], fromInquiry: true, manual: c.manual } as T, repeat: null };
  const title = (x: ChannelInfo) => [x.channel, x.campaignType].filter(Boolean).join(" · ");
  return { c, repeat: c.channel !== inq.channel ? title(inq) : null };
}

const family = (ch: string) =>
  ch === "Google Ads" ? "google" : ch === "Meta (Таргет)" ? "meta" : ch === "Органіка" || ch === "Органіка / реферал" ? "organic" : ch === "Прямий" || ch === "Прямий / невідомо" ? "direct" : "";
/** marks and «Джерело» disagree (e.g. utm facebook on a lead with source Контекст) → the source value, else null.
 *  Only for channels decided by marks / GA4, and only for sources that map to a known channel (a Партнерка may well have utm). */
export function sourceMismatch(c: Pick<ChannelInfo, "channel" | "certainty">, source: string | null | undefined): string | null {
  if (c.certainty !== "exact" && c.certainty !== "labels" && c.certainty !== "estimate") return null;
  const fs = family(channelFromSource(source) ?? "");
  const fc = family(c.channel);
  return fs && fc && fs !== fc ? (source ?? "").trim() : null;
}

export function leadChannel(x: ChannelInput): ChannelInfo {
  const cf = x.cf ?? {};
  const base = {
    campaign: "", keyword: clean(cf.keyword) || clean(cf.utm_term), landing: clean(cf.landing_page), device: "", city: "",
    sourceMedium: "", domain: "", labels: [] as string[],
  };
  const google = (type: string, campaign: string, certainty: Certainty, labels: string[], extra: Partial<ChannelInfo> = {}): ChannelInfo =>
    ({ ...base, channel: "Google Ads", campaignType: type || UNKNOWN_TYPE, campaign, certainty, labels, ...extra });

  // 1) GA4 event (exact by site_lead_id, or the only event in the time window)
  const a = x.attr;
  if (a && (a.level === 3 || a.level === 1)) {
    const certainty: Certainty = a.level === 3 ? "exact" : "estimate";
    const ga = { sourceMedium: clean(a.sourceMedium), landing: clean(a.landingPage) || base.landing, device: clean(a.device), city: clean(a.city) };
    const labels = [`GA4 рівень ${a.level}`];
    const type = campaignTypeName(a.adsCampaignType);
    const campaign = clean(a.campaign);
    if (type || isGoogleAdsSm(ga.sourceMedium)) return google(type, campaign, certainty, labels, ga);
    if (isMetaSm(ga.sourceMedium)) return { ...base, ...ga, channel: "Meta (Таргет)", campaignType: "", campaign, certainty, labels };
    const src = ga.sourceMedium.split("/")[0]?.trim() ?? "";
    if (ga.sourceMedium && !/^\(direct\)/i.test(src)) return { ...base, ...ga, channel: "Органіка / реферал", campaignType: "", campaign, domain: src, certainty, labels };
    return { ...base, ...ga, channel: "Прямий / невідомо", campaignType: "", campaign: "", certainty, labels };
  }

  // 2) campaignid → GAdsDaily
  const cid = clean(cf.campaignid);
  if (cid && x.gads) return google(campaignTypeName(x.gads.channel), x.gads.campaignName, "labels", ["campaignid"]);
  // 3) click ids of Google Ads
  const click = (["gclid", "gbraid", "wbraid"] as const).find((k) => clean(cf[k]));
  if (click || cid) return google("", clean(cf.utm_campaign), "labels", [click ?? "campaignid"]);
  // 4) Meta
  const us = clean(cf.utm_source);
  if (clean(cf.fbclid) || META_SRC.test(us) || /facebook|instagram/i.test(us) || clean(cf.meta_lead_id)) {
    const labels = [clean(cf.fbclid) ? "fbclid" : clean(cf.meta_lead_id) ? "форма Facebook" : `utm_source=${us}`];
    return { ...base, channel: "Meta (Таргет)", campaignType: "", campaign: clean(cf.utm_campaign) || clean(cf.campaign_name), certainty: "labels", labels };
  }
  // 5) utm without ads, or a referrer
  const ref = clean(cf.referrer);
  const refDomain = ref ? domainOf(ref) : "";
  if (us || refDomain) {
    return {
      ...base, channel: "Органіка / реферал", campaignType: "", campaign: clean(cf.utm_campaign), domain: us || refDomain,
      sourceMedium: us ? `${us} / ${clean(cf.utm_medium) || "(none)"}` : "", certainty: "labels", labels: [us ? `utm_source=${us}` : "referrer"],
    };
  }
  // 6) no marks — the channel from «Джерело»
  const fromSource = channelFromSource(x.source);
  if (fromSource) return { ...base, channel: fromSource, campaignType: fromSource === "Google Ads" ? UNKNOWN_TYPE : "", certainty: "source", labels: ["Джерело"] };
  // 7) nothing — a fresh site lead may still get its GA4 event
  const fresh = x.now.getTime() - x.createdAt.getTime() < HOURS48;
  return { ...base, channel: "Прямий / невідомо", campaignType: "", certainty: fresh && x.siteLead ? "pending" : "unknown", labels: [] };
}

/** the row a manager typed in: channel (+ campaign type for Google Ads) */
export function manualChannel(channel: string, campaignType?: string): Pick<ChannelInfo, "channel" | "campaignType" | "certainty"> | null {
  if (!(CHANNELS as readonly string[]).includes(channel)) return null;
  const type = channel === "Google Ads" ? (campaignType && ([...CAMPAIGN_TYPES, UNKNOWN_TYPE] as string[]).includes(campaignType) ? campaignType : UNKNOWN_TYPE) : "";
  return { channel, campaignType: type, certainty: "manual" };
}

/** «Ліди за каналами»: week (Monday) or month key of a date, Kyiv calendar */
export function periodKey(d: Date, by: "week" | "month"): string {
  const k = new Date(d.toLocaleString("en-US", { timeZone: "Europe/Kyiv" }));
  if (by === "month") return `${k.getFullYear()}-${String(k.getMonth() + 1).padStart(2, "0")}`;
  const dow = (k.getDay() + 6) % 7;
  const m = new Date(k.getFullYear(), k.getMonth(), k.getDate() - dow);
  return `${m.getFullYear()}-${String(m.getMonth() + 1).padStart(2, "0")}-${String(m.getDate()).padStart(2, "0")}`;
}

export type ReportRow = { period: string; channel: string; campaignType: string; leads: number; wins: number; estimate: number; unknown: number };
/** rows per period × channel × campaign type; estimate / unknown counted separately (they are part of `leads`) */
export function channelReport(items: { createdAt: Date; won: boolean; channel: string; campaignType: string; certainty: string }[], by: "week" | "month"): ReportRow[] {
  const map = new Map<string, ReportRow>();
  for (const i of items) {
    const period = periodKey(i.createdAt, by);
    const key = `${period}|${i.channel}|${i.campaignType}`;
    const r = map.get(key) ?? { period, channel: i.channel, campaignType: i.campaignType, leads: 0, wins: 0, estimate: 0, unknown: 0 };
    r.leads++;
    if (i.won) r.wins++;
    if (i.certainty === "estimate") r.estimate++;
    if (i.certainty === "unknown" || i.certainty === "pending") r.unknown++; // «З джерела» is neither
    map.set(key, r);
  }
  const order = (c: string) => { const i = (FILTER_CHANNELS as readonly string[]).indexOf(c); return i < 0 ? 99 : i; };
  return [...map.values()].sort((a, b) => b.period.localeCompare(a.period) || order(a.channel) - order(b.channel) || b.leads - a.leads);
}
