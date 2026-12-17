// «Звідки» in the lead card — everything found about where a lead came from, as label / value rows (pure, client-safe).
// Sources: the lead's technical keys (customFields: utm_*, gclid, keyword, matchtype, landing_page, page_url, site_form, scroll …),
// the GA4 match (LeadAttribution: level + method + delta, device, city, landing) and the matched GA4 event's page (pagePath).
// For older leads «Форма» / «Звідки на сайті» are read from the comment (the site's answers were written there as «Форма: …»).

export type OriginAttr = { level: number; method: string; deltaSec: number | null; landingPage: string; device: string; city: string; sourceMedium: string; campaign: string } | null;
export type OriginInput = {
  cf: Record<string, unknown>;
  comment?: string | null;
  attr?: OriginAttr;
  eventPage?: string | null; // pagePath of the matched GA4 event
  channel?: { channel: string; campaignType: string; campaign?: string; keyword?: string; landing?: string; device?: string; city?: string; certainty: string; manual?: boolean } | null;
};
export type OriginView = { rows: [string, string][]; how: string };

const s = (v: unknown) => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");
const NOT_SET = /^\(?(not set|none|other)\)?$/i;
const val = (v: unknown) => { const x = s(v); return NOT_SET.test(x) ? "" : x; };

const MATCH: Record<string, string> = { e: "точна", exact: "точна", p: "фразова", phrase: "фразова", b: "широка", broad: "широка" };
export const matchTypeName = (m: string) => MATCH[m.trim().toLowerCase()] ?? m.trim();

/** «Форма: …» / «Звідки на сайті: …» line of the comment (older leads, before site_form / site_place) */
export function fromComment(comment: string | null | undefined, label: string): string {
  const re = new RegExp(`^\\s*${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*:\\s*(.+)$`, "im");
  return (comment ?? "").match(re)?.[1]?.trim() ?? "";
}

/** how the lead was found — «за ID заявки» / «за мітками (gclid)» / «за часом ±3 хв (GA4 −40 с)» … */
export function howFound(attr: OriginAttr | undefined, manual?: boolean): string {
  if (manual) return "вручну (менеджер)";
  if (!attr) return "ще не звірено з GA4";
  const m = attr.method;
  if (m === "site_lead_id") return "за ID заявки сайту (site_lead_id)";
  if (m === "gclid" || m === "gbraid" || m === "wbraid") return `за мітками (${m})`;
  if (m === "utm") return "за мітками (utm)";
  if (m === "time") {
    const d = attr.deltaSec;
    return `за часом ±3 хв${d == null ? "" : ` (подія GA4 ${d > 0 ? "+" : d < 0 ? "−" : ""}${Math.abs(d)} с від заявки)`}`;
  }
  if (m === "ambiguous") return "у GA4 кілька заявок у той самий час — не визначено";
  return "у GA4 не знайдено";
}

/** every non-empty fact, in a fixed order; nothing personal (no name / phone / e-mail) */
export function originView(i: OriginInput): OriginView {
  const cf = i.cf ?? {};
  const a = i.attr ?? null;
  const ch = i.channel ?? null;
  const kw = val(cf.keyword) || val(cf.utm_term) || val(ch?.keyword);
  const mt = val(cf.matchtype);
  const scroll = val(cf.max_scroll_pct) ? `${val(cf.max_scroll_pct).replace(/%$/, "")}%` : val(cf.scroll_depth);
  const time = val(cf.time_on_page);
  const rows: [string, string][] = [
    ["Канал", ch ? [ch.channel, ch.campaignType].filter(Boolean).join(" · ") : ""],
    ["Кампанія", val(ch?.campaign) || val(a?.campaign) || val(cf.utm_campaign)],
    ["utm_source", val(cf.utm_source)],
    ["utm_medium", val(cf.utm_medium)],
    ["utm_campaign", val(cf.utm_campaign)],
    ["utm_term", val(cf.utm_term)],
    ["utm_content", val(cf.utm_content)],
    ["gclid", val(cf.gclid) ? "так" : (val(cf.gbraid) || val(cf.wbraid)) ? "ні (є gbraid / wbraid)" : "ні"],
    ["Ключове слово", kw ? `${kw}${mt ? ` (${matchTypeName(mt)})` : ""}` : ""],
    ["Лендинг (перша сторінка)", val(cf.landing_page) || val(a?.landingPage) || val(ch?.landing)],
    ["Сторінка заявки", val(i.eventPage) || val(cf.page_url)],
    ["Форма", val(cf.site_form) || fromComment(i.comment, "Форма")],
    ["Звідки на сайті", val(cf.site_place) || fromComment(i.comment, "Звідки на сайті")],
    ["Пристрій", val(a?.device) || val(ch?.device)],
    ["Місто (GA4)", val(a?.city) || val(ch?.city)],
    ["GA4 джерело / канал", val(a?.sourceMedium)],
    ["Глибина скролу", scroll],
    ["Час на сторінці", time ? (/^\d+$/.test(time) ? `${time} с` : time) : ""],
  ];
  return { rows: rows.filter(([, v]) => v), how: howFound(a ?? undefined, ch?.manual) };
}
