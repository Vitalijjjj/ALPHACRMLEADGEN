// «Дашборд → Сайт» (Google Analytics 4): pure helpers shared by the server and the page.
// Dates are days «YYYY-MM-DD» in Kyiv time (the GA4 property's day).
import { addDays, addMonths, diffDays, isDayKey, type DayRange } from "@/lib/seo";

export const SITE_URL = "https://www.alphadigitalua.com";
export const SITE_HISTORY_MONTHS = 16;
export const SITE_REFETCH_DAYS = 3;      // the last days are re-downloaded on every run (GA4 refines them ~2 days)
export const LEAD_EVENT = "success_send_form";
/** Free channels of the site: the site sends them as `source` (organic = search / referral / any unpaid mark, direct = no marks and no referrer).
 *  They are site leads, but NOT advertising: no spend, never Google Ads / Таргет (see CONTEXT_LEAD_SOURCES, FB_LEAD_SOURCES). */
export const SITE_FREE_SOURCES = ["Органіка", "Прямий"];
/** CRM lead sources that come from the site: «Контекст» (Google Ads; «Сайт» is its old name on prod) + the free channels */
export const SITE_LEAD_SOURCES = ["Сайт", "Контекст", ...SITE_FREE_SOURCES];
/** Event parameters of success_send_form → GA4 custom dimensions (event scope) the sync uses when they are registered */
export const FORM_PARAMS = ["form", "source", "service", "channel", "page"] as const;
export type FormParam = (typeof FORM_PARAMS)[number];
export const customDim = (p: FormParam) => `customEvent:${p}`;

/** Today in Kyiv */
export const kyivToday = (now = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Kyiv" }).format(now);
/** The last full day (yesterday, Kyiv) — today's GA4 data is partial */
export const siteEndDay = (now = new Date()) => addDays(kyivToday(now), -1);
export const siteHistoryStart = (end = siteEndDay()) => addDays(addMonths(end, -SITE_HISTORY_MONTHS), 1);

/** «/landing?content=&ri=20#x» / «https://www.alphadigitalua.com/Cases/» → «/landing» / «/cases»; empty → «(not set)» */
export function normPath(raw: string): string {
  let s = (raw ?? "").trim();
  if (!s || s === "(not set)") return "(not set)";
  s = s.replace(/^https?:\/\/[^/]+/i, "");
  s = s.replace(/[?#].*$/, "");
  try { s = decodeURI(s); } catch { /* keep as is */ }
  s = s.toLowerCase().replace(/\/{2,}/g, "/");
  if (!s.startsWith("/")) s = `/${s}`;
  if (s.length > 1) s = s.replace(/\/+$/, "");
  return s.slice(0, 300) || "/";
}

const CHANNELS: Record<string, string> = {
  "Organic Search": "Пошук (органіка)", "Paid Search": "Пошук (реклама)", Direct: "Прямі заходи", Referral: "Переходи з сайтів",
  "Organic Social": "Соцмережі (органіка)", "Paid Social": "Соцмережі (реклама)", Email: "Email", "Organic Video": "Відео (органіка)",
  "Paid Video": "Відео (реклама)", Display: "Медійна реклама", "Paid Other": "Інша реклама", "Cross-network": "Кілька мереж (PMax)",
  Affiliates: "Партнери", "Organic Shopping": "Покупки (органіка)", "Paid Shopping": "Покупки (реклама)", SMS: "SMS",
  "Mobile Push Notifications": "Пуш-сповіщення", Audio: "Аудіо", Unassigned: "Не визначено",
};
export const channelName = (c: string) => CHANNELS[c] ?? c;
const DEVICES: Record<string, string> = { mobile: "Телефон", desktop: "Комп'ютер", tablet: "Планшет", "smart tv": "Smart TV" };
export const siteDeviceName = (d: string) => DEVICES[d.toLowerCase()] ?? d;

/** Period chips of the page; their totals (and the previous periods') are also fetched from GA4 as whole periods */
export const SITE_RANGES: { key: string; label: string; from: (end: string) => string }[] = [
  { key: "7", label: "7 днів", from: (e) => addDays(e, -6) },
  { key: "28", label: "28 днів", from: (e) => addDays(e, -27) },
  { key: "3m", label: "3 міс", from: (e) => addDays(addMonths(e, -3), 1) },
  { key: "6m", label: "6 міс", from: (e) => addDays(addMonths(e, -6), 1) },
  { key: "12m", label: "12 міс", from: (e) => addDays(addMonths(e, -12), 1) },
];

// ── report filters ──
export function parseSiteRange(sp: URLSearchParams, end = siteEndDay()): DayRange {
  let from = sp.get("from") ?? "", to = sp.get("to") ?? "";
  if (!isDayKey(to) || to > end) to = end;
  if (!isDayKey(from)) from = addDays(to, -27);
  if (from > to) [from, to] = [to, from];
  const earliest = addMonths(end, -SITE_HISTORY_MONTHS - 1);
  if (from < earliest) from = earliest;
  return { from, to };
}
export const rangeDays = (r: DayRange) => diffDays(r.from, r.to) + 1;

// ── report shape (API → page) ──
export type SiteTotals = { sessions: number; users: number; newUsers: number; engagedSessions: number; durationSec: number; leads: number };
export const EMPTY_SITE: SiteTotals = { sessions: 0, users: 0, newUsers: 0, engagedSessions: 0, durationSec: 0, leads: 0 };
export type SiteRow = SiteTotals & { key: string };
export type SiteStatus = {
  key: { state: "no_env" | "no_file" | "bad_file" | "ok"; email?: string; reason?: string };
  propertyId: string | null;
  historyDone: boolean; cursor: string | null; lastSyncAt: string | null; lastError: string | null;
  customDims: string[];
  dataFrom: string | null; dataTo: string | null; end: string;
};
export type SiteReport = {
  status: SiteStatus;
  range: DayRange; prevRange: DayRange;
  cur: SiteTotals; prev: SiteTotals;
  /** cur / prev sessions & users are GA4's whole-period numbers (a preset period); false → sums of days */
  exact: boolean;
  crm: { cur: number; prev: number; bySource: { key: string; count: number }[] };
  days: (SiteTotals & { date: string; crmLeads: number })[];
  channels: SiteRow[]; sources: SiteRow[]; landings: SiteRow[]; devices: SiteRow[];
  events: { key: string; count: number; users: number; prev: number }[];
  forms: { form: string; page: string; count: number; sessions: number }[];
  formParams: { param: "source" | "service" | "channel"; key: string; count: number }[];
};

// ── formats ──
export const conv = (leads: number, sessions: number) => (sessions ? leads / sessions : 0);
export const fmtPct = (v: number) => `${(v * 100).toLocaleString("uk-UA", { minimumFractionDigits: 1, maximumFractionDigits: 2 })}%`;
export function fmtDur(sec: number): string {
  const s = Math.round(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
