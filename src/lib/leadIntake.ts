// Automatic lead intake (webhook / «FB ліди → CRM» sheet) — shared, client-safe parts.

// Technical lead fields (Lead.customFields). lead_date / lead_time — when the request really came in (Kyiv time):
// filled automatically on every new lead, editable in the card; used to compare CRM leads with GA4 / Facebook by day and hour.
export const LEAD_DATE = "lead_date"; // YYYY-MM-DD
export const LEAD_TIME = "lead_time"; // HH:mm

export const TECH_FIELDS: { key: string; label: string }[] = [
  { key: "intake", label: "Прийшов" },
  { key: "campaign_id", label: "ID кампанії" },
  { key: "adset_id", label: "ID групи" },
  { key: "ad_id", label: "ID оголошення" },
  { key: "ad_name", label: "Оголошення" },
  { key: "adset_name", label: "Група оголошень" },
  { key: "meta_lead_id", label: "ID ліда Facebook" },
  { key: "fb_form_id", label: "ID форми" },
  { key: "fb_platform", label: "Платформа" },
  { key: "utm_source", label: "utm_source" },
  { key: "utm_medium", label: "utm_medium" },
  { key: "utm_campaign", label: "utm_campaign" },
  { key: "utm_content", label: "utm_content" },
  { key: "utm_term", label: "utm_term" },
  { key: "gclid", label: "gclid" },
  { key: "fbclid", label: "fbclid" },
  { key: "page_url", label: "Сторінка" },
  // from the site form (Google Ads / GA4 attribution)
  { key: "site_lead_id", label: "ID заявки сайту" },
  { key: "gbraid", label: "gbraid" },
  { key: "wbraid", label: "wbraid" },
  { key: "campaignid", label: "Google Ads: кампанія" },
  { key: "adgroupid", label: "Google Ads: група" },
  { key: "keyword", label: "Ключове слово" },
  { key: "matchtype", label: "Тип відповідності" },
  { key: "landing_page", label: "Сторінка входу" },
  { key: "referrer", label: "Referrer" },
  { key: "ga_client_id", label: "GA client_id" },
  // the site may send these later (engagement on the page before the request) — kept as is, shown in «Звідки»
  { key: "max_scroll_pct", label: "Глибина скролу, %" },
  { key: "scroll_depth", label: "Глибина скролу" },
  { key: "time_on_page", label: "Час на сторінці, с" },
  // copies of the site form's «Форма» / «Звідки на сайті» answers (they stay in the comment as before)
  { key: "site_form", label: "Форма (сайт)" },
  { key: "site_place", label: "Звідки на сайті" },
];

/** Keys added for the site form — old payloads never produce them (compatibility tests rely on this list) */
export const SITE_TECH_KEYS = ["site_lead_id", "gbraid", "wbraid", "campaignid", "adgroupid", "keyword", "matchtype", "landing_page", "referrer", "ga_client_id", "max_scroll_pct", "scroll_depth", "time_on_page"] as const;
/** form answers the site sends in Ukrainian («Форма», «Звідки на сайті») → also kept as technical keys (answers unchanged) */
export const SITE_ANSWER_KEYS: Record<string, string> = { "форма": "site_form", "звідки_на_сайті": "site_place" };

export const INTAKE_LABEL: Record<string, string> = { webhook: "Автоматично (вебхук)", sheet: "Автоматично (таблиця FB)" };

const KYIV = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Kyiv", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
});

/** Date → { date: "YYYY-MM-DD", time: "HH:mm" } in Kyiv time. */
export function kyivDateTime(d: Date): { date: string; time: string } {
  const [date, time] = KYIV.format(d).split(" ");
  return { date, time: time.slice(0, 5) };
}

/** The lead's request moment: technical fields if set, else its creation time (Kyiv). */
export function leadMoment(lead: { createdAt: string | Date; customFields?: unknown }): { date: string; time: string } {
  const cf = (lead.customFields && typeof lead.customFields === "object" ? lead.customFields : {}) as Record<string, unknown>;
  const base = kyivDateTime(new Date(lead.createdAt));
  const date = typeof cf[LEAD_DATE] === "string" && /^\d{4}-\d{2}-\d{2}$/.test(cf[LEAD_DATE] as string) ? (cf[LEAD_DATE] as string) : base.date;
  const time = typeof cf[LEAD_TIME] === "string" && /^\d{2}:\d{2}$/.test(cf[LEAD_TIME] as string) ? (cf[LEAD_TIME] as string) : base.time;
  return { date, time };
}

/** customFields key: the webhook has completed a Meta lead the «FB ліди → CRM» sheet created (ISO time) — see completeMetaLead */
export const FORM_FILLED = "form_filled";
