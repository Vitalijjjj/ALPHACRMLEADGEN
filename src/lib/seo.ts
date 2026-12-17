// SEO / Search Console: pure helpers shared by the server and the page (dates, totals, deltas, formats, brand queries).
// Ported from the marketing CRM (lib/gsc.ts, lib/seoKeys.ts) for one site — alphadigitalua.com.

export const SEO_SITE = "https://www.alphadigitalua.com";
export const SEO_DOMAIN = "alphadigitalua.com";
export const GSC_HISTORY_MONTHS = 16;
export const GSC_LAG_DAYS = 2;      // Search Console gives final data ~2 days late
export const GSC_REFETCH_DAYS = 5;  // the last days are re-downloaded on every run (Google refines them)
export const SEO_STALE_DAYS = 14;   // a manual position older than this is shown red

// «Брендові» — our brand in any spelling. One expression for Postgres (`query ~ …`, queries are lower-case) and JS.
export const BRAND_PATTERN = "alpha ?digital|alphadigital|альфа ?ді[дж]+[иі]тал|альфа ?ди[дж]+итал|альфадіджитал|альфа діджитал|альфа диджитал|alpha ?діджитал|alphadigitalua";
const BRAND_RE = new RegExp(BRAND_PATTERN);
export const isBrandQuery = (q: string) => BRAND_RE.test(q.toLowerCase());
export type BrandMode = "all" | "nonbrand" | "brand";
export const BRAND_MODES: [BrandMode, string][] = [["all", "Усі"], ["nonbrand", "Небрендові"], ["brand", "Брендові"]];
export const parseBrandMode = (v: unknown): BrandMode => (v === "brand" || v === "nonbrand" ? v : "all");

export const POSITION_HINT = "Позиція — чим менше, тим краще (1 = перше місце).";

export const DEVICES: [string, string][] = [["DESKTOP", "Комп'ютер"], ["MOBILE", "Телефон"], ["TABLET", "Планшет"]];
export const deviceName = (d: string) => DEVICES.find(([k]) => k === d)?.[1] ?? d;

const COUNTRIES: Record<string, string> = {
  ukr: "Україна", pol: "Польща", usa: "США", deu: "Німеччина", gbr: "Велика Британія", cze: "Чехія", esp: "Іспанія", ita: "Італія",
  fra: "Франція", nld: "Нідерланди", bel: "Бельгія", aut: "Австрія", che: "Швейцарія", swe: "Швеція", nor: "Норвегія", dnk: "Данія",
  fin: "Фінляндія", ltu: "Литва", lva: "Латвія", est: "Естонія", svk: "Словаччина", hun: "Угорщина", rou: "Румунія", mda: "Молдова",
  bgr: "Болгарія", grc: "Греція", prt: "Португалія", irl: "Ірландія", tur: "Туреччина", isr: "Ізраїль", can: "Канада", aus: "Австралія",
  geo: "Грузія", kaz: "Казахстан", are: "ОАЕ", cyp: "Кіпр", rus: "Росія", blr: "Білорусь", ind: "Індія", chn: "Китай", jpn: "Японія",
  bra: "Бразилія", mex: "Мексика", srb: "Сербія", hrv: "Хорватія", svn: "Словенія", lux: "Люксембург", mlt: "Мальта", isl: "Ісландія",
};
export const countryName = (c: string) => COUNTRIES[c.toLowerCase()] ?? c.toUpperCase();

// ── days «YYYY-MM-DD» ──
const ms = (k: string) => Date.parse(`${k}T00:00:00Z`);
export const dayKey = (d: Date) => d.toISOString().slice(0, 10);
/** Today «YYYY-MM-DD» by Kyiv time (for manual entries; stored dates stay UTC keys) */
export const kyivToday = (now = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Kyiv" }).format(now);
export const addDays = (k: string, n: number) => new Date(ms(k) + n * 86_400_000).toISOString().slice(0, 10);
export const diffDays = (a: string, b: string) => Math.round((ms(b) - ms(a)) / 86_400_000);
export const isDayKey = (k: unknown): k is string => typeof k === "string" && /^\d{4}-\d{2}-\d{2}$/.test(k) && new Date(ms(k)).toISOString().slice(0, 10) === k;
export const addMonths = (k: string, n: number) => {
  const d = new Date(ms(k));
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
};
/** The last day whose Search Console data is final */
export const gscEndDay = (now = new Date()) => addDays(dayKey(now), -GSC_LAG_DAYS);

export type DayRange = { from: string; to: string };
/** The previous period of the same length, ending the day before */
export function prevRange(r: DayRange): DayRange {
  const n = diffDays(r.from, r.to) + 1;
  return { from: addDays(r.from, -n), to: addDays(r.from, -1) };
}
export function chunkRange(r: DayRange, days: number): DayRange[] {
  const out: DayRange[] = [];
  for (let f = r.from; f <= r.to; f = addDays(f, days)) out.push({ from: f, to: addDays(f, days - 1) < r.to ? addDays(f, days - 1) : r.to });
  return out;
}

// ── totals ──
export type Totals = { clicks: number; impressions: number; ctr: number; position: number | null };
export const EMPTY_TOTALS: Totals = { clicks: 0, impressions: 0, ctr: 0, position: null };

export const fmtInt = (n: number) => Math.round(n).toLocaleString("uk-UA").replace(/ /g, " ");
export const fmtCtr = (v: number) => `${(v * 100).toLocaleString("uk-UA", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
export const fmtPos = (v: number | null) => (v == null ? "—" : v.toLocaleString("uk-UA", { minimumFractionDigits: 1, maximumFractionDigits: 1 }));

/** Change vs the previous period: relative for clicks / impressions, p.p. for CTR, places for position (lower = better) */
export type Delta = { abs: number; pct: number | null; good: boolean | null };
export type DeltaKind = "count" | "ctr" | "position";
export function deltaOf(cur: number | null, prev: number | null, kind: DeltaKind): Delta | null {
  if (cur == null || prev == null) return null;
  const abs = cur - prev;
  if (kind === "position") return { abs: -abs, pct: null, good: Math.abs(abs) < 0.05 ? null : abs < 0 };
  if (kind === "ctr") return { abs: abs * 100, pct: null, good: Math.abs(abs) < 0.0005 ? null : abs > 0 };
  return { abs, pct: prev ? abs / prev : cur ? null : 0, good: abs === 0 ? null : abs > 0 };
}
export function fmtDelta(d: Delta | null, kind: DeltaKind): string {
  if (!d) return "—";
  const sign = (n: number) => (n > 0 ? "+" : n < 0 ? "−" : "");
  // position: no sign — the arrow and colour say the direction (green ↑ = moved up, the number got smaller)
  if (kind === "position") return d.good === null ? "0" : Math.abs(d.abs).toLocaleString("uk-UA", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  if (kind === "ctr") return `${sign(d.abs)}${Math.abs(d.abs).toLocaleString("uk-UA", { maximumFractionDigits: 1 })} п.п.`;
  return d.pct == null ? (d.abs ? `${sign(d.abs)}${fmtInt(Math.abs(d.abs))}` : "0%") : `${sign(d.pct)}${Math.abs(d.pct * 100).toLocaleString("uk-UA", { maximumFractionDigits: 1 })}%`;
}

export const normKey = (q: string) => q.toLowerCase().replace(/\s+/g, " ").trim().slice(0, 300);
/**
 * The only Search Console properties the CRM imports, in order of preference (the domain property first).
 * Anything else the service account can see (other clients' sites) is ignored.
 */
export const GSC_PROPERTIES = [`sc-domain:${SEO_DOMAIN}`, `${SEO_SITE}/`] as const;
export function pickGscProperty<T extends { siteUrl: string; permissionLevel: string }>(entries: T[]): T | null {
  for (const want of GSC_PROPERTIES) {
    const hit = entries.find((e) => e.siteUrl.toLowerCase() === want && e.permissionLevel !== "siteUnverifiedUser");
    if (hit) return hit;
  }
  return null;
}
/** Placeholder `permission` of a GscProperty row while the service account has no access yet */
export const GSC_NO_ACCESS = "none";

/** `sc-domain:Example.com` / `https://www.example.com/path/` → `example.com` */
export function propertyDomain(property: string): string {
  return property.replace(/^sc-domain:/i, "").replace(/^https?:\/\//i, "").replace(/\/.*$/, "").replace(/^www\./i, "").trim().toLowerCase();
}

// ── manual positions ──
/** «3» → 3; «-», «0», «100+», «>50», «поза…», > 1000 → null (поза топом); anything else → undefined (invalid) */
export function parsePosition(raw: string): number | null | undefined {
  const s = raw.trim().toLowerCase().replace(",", ".");
  if (!s) return undefined;
  if (s === "-" || s === "—" || s === "0" || /\+$/.test(s) || /^>/.test(s) || s.startsWith("поза")) return null;
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0) return undefined;
  const r = Math.round(n);
  return r < 1 ? null : r > 1000 ? null : r;
}

// ── report filters (URL / API params) ──
export type SeoFilters = { range: DayRange; countries: string[]; devices: string[]; q: string; brand: BrandMode };
const list = (v: string | null) => (v ?? "").split("|").map((x) => x.trim()).filter(Boolean);
export function parseFilters(sp: URLSearchParams, endDay: string): SeoFilters {
  let from = sp.get("from") ?? "", to = sp.get("to") ?? "";
  if (!isDayKey(to)) to = endDay;
  if (!isDayKey(from)) from = addDays(to, -27);
  if (from > to) [from, to] = [to, from];
  const earliest = addMonths(endDay, -GSC_HISTORY_MONTHS - 1);
  if (from < earliest) from = earliest;
  return {
    range: { from, to },
    countries: list(sp.get("country")).map((c) => c.toLowerCase()).filter((c) => /^[a-z]{2,3}$/.test(c)),
    devices: list(sp.get("device")).map((d) => d.toUpperCase()).filter((d) => DEVICES.some(([k]) => k === d)),
    q: normKey(sp.get("q") ?? ""),
    brand: parseBrandMode(sp.get("brand")),
  };
}

// ── report shape (API → page) ──
export type Row = Totals & { key: string };
export type QueryRow = Row & { prev: Totals | null };
export type KeyRow = { id: string; query: string; main: boolean; cur: Totals; prev: Totals; series: (number | null)[] };
export type KeyBlock = { id: string; name: string; kind: string; page: string | null; cur: Totals; prev: Totals; series: (number | null)[]; keys: KeyRow[] };
export type SeoStatus = {
  key: { state: "no_env" | "no_file" | "bad_file" | "ok"; email?: string; reason?: string };
  property: { property: string; access: boolean; historyDone: boolean; cursor: string | null; lastSyncAt: string | null; lastError: string | null } | null;
  dataFrom: string | null; dataTo: string | null; end: string;
};
export type SeoReport = {
  status: SeoStatus;
  range: DayRange; prevRange: DayRange; fromQueryTable: boolean;
  cur: Totals; prev: Totals;
  days: { date: string; clicks: number; impressions: number; ctr: number; position: number | null }[];
  devices: Row[]; countries: Row[]; queries: QueryRow[]; pages: Row[];
  countryOptions: string[];
  keys: KeyBlock[];
};
// ── export (CSV) ──
export type ExportQueryRow = Totals & { query: string; page: string; country: string; device: string; positionChange: number | null; impressionsChange: number };
export type ExportPageRow = Totals & { page: string; positionChange: number | null; impressionsChange: number };
/** A query that looks like someone's contact (e-mail; a phone = 9+ digits) — never exported */
export const isPersonalQuery = (q: string) => /[^\s@]+@[^\s@]+\.[a-z]{2,}/i.test(q) || /(?:\d[\s()+-]*){9,}/.test(q);
const csvCell = (v: unknown) => { const s = String(v ?? ""); return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export const toCsv = (rows: unknown[][]) => "\ufeff" + rows.map((r) => r.map(csvCell).join(",")).join("\n") + "\n";
const n1 = (v: number | null) => (v == null ? "" : (Math.round(v * 10) / 10).toFixed(1));
const ctrPct = (v: number) => (Math.round(v * 10000) / 100).toFixed(2);
export const POSITION_CHANGE_HEAD = "Зміна позиції (+ = вище)";
export function queriesCsv(rows: ExportQueryRow[]): string {
  return toCsv([
    ["Запит", "Сторінка", "Країна", "Пристрій", "Кліки", "Покази", "CTR, %", "Позиція", POSITION_CHANGE_HEAD, "Зміна показів"],
    ...rows.map((r) => [r.query, r.page, countryName(r.country), deviceName(r.device), r.clicks, r.impressions, ctrPct(r.ctr), n1(r.position), n1(r.positionChange), r.impressionsChange]),
  ]);
}
export function pagesCsv(rows: ExportPageRow[]): string {
  return toCsv([
    ["Сторінка", "Кліки", "Покази", "CTR, %", "Позиція", POSITION_CHANGE_HEAD, "Зміна показів"],
    ...rows.map((r) => [r.page, r.clicks, r.impressions, ctrPct(r.ctr), n1(r.position), n1(r.positionChange), r.impressionsChange]),
  ]);
}

export type PositionRow = {
  id: string; query: string; page: string | null; note: string | null; active: boolean;
  current: number | null | undefined; currentDate: string | null; prev: number | null | undefined; best: number | null;
};
