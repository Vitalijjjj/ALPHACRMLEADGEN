// Google Ads from the owner's Google Sheet (same table as «FB → CRM»): «Google → CRM» (daily, by keyword),
// «Google запити» (search terms, snapshot), «GA зміни» (change history), «GA аудит: …» (snapshots).
// Pure parsers — no DB, no network. Server part: src/lib/gadsFeedServer.ts.
import { cellDay, cellId, cellNum, cellStr, skipSummary } from "@/lib/adsFeed";
import { KYIV_TZ, parseZoned, zonedToUtc } from "@/lib/tz";

export const GOOGLE_DAILY_SHEET = "Google → CRM";
export const GOOGLE_TERMS_SHEET = "Google запити";
export const GOOGLE_CHANGES_SHEET = "GA зміни";
export const GOOGLE_AUDIT_PREFIX = "GA аудит";
export const GOOGLE_CURRENCIES = ["UAH", "USD", "EUR"] as const;
export { skipSummary };

/** Columns that could hold a person (who changed what, contacts) — never stored, whatever the sheet */
const PERSONAL = /^(user|user_email|email|e-mail|phone|phone_number)$/i;

export type Skip = { row: number; reason: string };

/** Header row → lower-case column names + the «оновлено YYYY-MM-DD HH:mm» stamp (Kyiv) the export script puts there */
export function readHeader(values: unknown[][]): { cols: string[]; snapshotAt: Date | null } {
  const raw = (values[0] ?? []).map((h) => cellStr(h));
  let snapshotAt: Date | null = null;
  const cols = raw.map((h) => {
    const m = /^оновлено\s+(\d{4}-\d{2}-\d{2})\s+(\d{1,2}:\d{2})/i.exec(h);
    if (m) { snapshotAt = parseZoned(m[1], m[2], KYIV_TZ); return ""; }
    return h.toLowerCase();
  });
  return { cols, snapshotAt };
}

const blank = (cells: unknown[]) => !cells.some((c) => cellStr(c));
function count(v: unknown): number | null {
  if (cellStr(v) === "") return 0;
  const n = cellNum(v);
  return n === null || n < 0 || !Number.isInteger(n) ? null : n;
}
function amount(v: unknown): number | null {
  if (cellStr(v) === "") return 0;
  const n = cellNum(v);
  return n === null || n < 0 ? null : n;
}

// ── «Google → CRM» ──

export type GDailyRow = {
  date: string; campaignId: string; campaignName: string; adgroupId: string; adgroupName: string; keywordId: string; keyword: string;
  matchType: string; channel: string; spend: number; currency: (typeof GOOGLE_CURRENCIES)[number]; impressions: number; clicks: number; conversions: number;
};
export type GDailyParsed = { rows: GDailyRow[]; skipped: Skip[]; duplicates: number; headerError?: string };

/** Same rules as «FB → CRM»: columns by header name, empty rows ignored, the same key twice → the LAST row wins */
export function parseGoogleDaily(values: unknown[][], today: string): GDailyParsed {
  const { cols } = readHeader(values);
  const col = (c: string) => cols.indexOf(c);
  const missing = ["date", "campaign_id", "spend", "currency"].filter((c) => col(c) < 0);
  if (missing.length) return { rows: [], skipped: [], duplicates: 0, headerError: `У першому рядку аркуша «${GOOGLE_DAILY_SHEET}» немає колонок: ${missing.join(", ")}` };
  const byKey = new Map<string, GDailyRow>();
  const skipped: Skip[] = [];
  let duplicates = 0;
  values.slice(1).forEach((cells, i) => {
    const row = i + 2;
    const get = (c: string) => (col(c) >= 0 ? cells[col(c)] : undefined);
    if (blank(cells)) return;
    const date = cellDay(get("date"));
    if (!date) return void skipped.push({ row, reason: "дата не у форматі YYYY-MM-DD" });
    if (date > today) return void skipped.push({ row, reason: "дата в майбутньому" });
    const campaignId = cellId(get("campaign_id"));
    if (!campaignId) return void skipped.push({ row, reason: "немає campaign_id" });
    const spend = cellNum(get("spend"));
    if (spend === null || spend < 0) return void skipped.push({ row, reason: "spend — не число (потрібна крапка: 123.45)" });
    const currency = cellStr(get("currency")).toUpperCase();
    if (!(GOOGLE_CURRENCIES as readonly string[]).includes(currency)) return void skipped.push({ row, reason: "currency — не UAH / USD / EUR" });
    const impressions = count(get("impressions")), clicks = count(get("clicks"));
    if (impressions === null) return void skipped.push({ row, reason: "impressions — не ціле число ≥ 0" });
    if (clicks === null) return void skipped.push({ row, reason: "clicks — не ціле число ≥ 0" });
    const conversions = amount(get("conversions"));
    if (conversions === null) return void skipped.push({ row, reason: "conversions — не число ≥ 0" });
    const r: GDailyRow = {
      date, campaignId, campaignName: cellStr(get("campaign_name")), adgroupId: cellId(get("adgroup_id")), adgroupName: cellStr(get("adgroup_name")),
      keywordId: cellId(get("keyword_id")), keyword: cellStr(get("keyword")), matchType: cellStr(get("match_type")), channel: cellStr(get("channel")),
      spend: Math.round(spend * 100) / 100, currency: currency as GDailyRow["currency"], impressions, clicks, conversions: Math.round(conversions * 100) / 100,
    };
    const key = [r.date, r.campaignId, r.adgroupId, r.keywordId].join("|");
    if (byKey.has(key)) { duplicates++; byKey.delete(key); }
    byKey.set(key, r);
  });
  return { rows: [...byKey.values()], skipped, duplicates };
}

// ── «Google запити» ──

export type GTermRow = {
  campaign: string; adgroup: string; searchTerm: string; keyword: string; matchType: string; status: string;
  impressions: number; clicks: number; spend: number; conversions: number;
};
export type GTermsParsed = { rows: GTermRow[]; skipped: Skip[]; duplicates: number; snapshotAt: Date | null; headerError?: string };

export function parseSearchTerms(values: unknown[][]): GTermsParsed {
  const { cols, snapshotAt } = readHeader(values);
  const col = (c: string) => cols.indexOf(c);
  const missing = ["campaign", "search_term"].filter((c) => col(c) < 0);
  if (missing.length) return { rows: [], skipped: [], duplicates: 0, snapshotAt, headerError: `У першому рядку аркуша «${GOOGLE_TERMS_SHEET}» немає колонок: ${missing.join(", ")}` };
  const byKey = new Map<string, GTermRow>();
  const skipped: Skip[] = [];
  let duplicates = 0;
  values.slice(1).forEach((cells, i) => {
    const row = i + 2;
    const get = (c: string) => (col(c) >= 0 ? cells[col(c)] : undefined);
    if (blank(cells)) return;
    const campaign = cellStr(get("campaign")), searchTerm = cellStr(get("search_term"));
    if (!campaign || !searchTerm) return void skipped.push({ row, reason: "немає campaign або search_term" });
    const impressions = count(get("impressions")), clicks = count(get("clicks")), spend = amount(get("spend")), conversions = amount(get("conversions"));
    if (impressions === null || clicks === null || spend === null || conversions === null) return void skipped.push({ row, reason: "числа (impressions / clicks / spend / conversions) — не числа ≥ 0" });
    const r: GTermRow = {
      campaign, adgroup: cellStr(get("adgroup")), searchTerm, keyword: cellStr(get("keyword")), matchType: cellStr(get("match_type")), status: cellStr(get("status")),
      impressions, clicks, spend: Math.round(spend * 100) / 100, conversions: Math.round(conversions * 100) / 100,
    };
    const key = [r.campaign, r.adgroup, r.searchTerm, r.keyword, r.matchType].join("\u0001");
    if (byKey.has(key)) { duplicates++; byKey.delete(key); }
    byKey.set(key, r);
  });
  return { rows: [...byKey.values()], skipped, duplicates, snapshotAt };
}

// ── «GA зміни» ──

export type GChangeRow = {
  changeId: string; changedAt: Date | null; rawTime: string; tool: string; object: string; operation: string;
  campaign: string; adgroup: string; changedFields: string;
};
export type GChangesParsed = { rows: GChangeRow[]; skipped: Skip[]; duplicates: number; headerError?: string };

/** «2026-11-13 17:40:20» (Google Ads account time — Kyiv) or a sheet serial number → UTC */
export function changeTime(v: unknown): Date | null {
  if (typeof v === "number" && v > 20000 && v < 80000) {
    const ms = Math.round((v - 25569) * 86_400_000); // serial → wall time as if UTC
    const w = new Date(ms);
    return zonedToUtc(w.getUTCFullYear(), w.getUTCMonth() + 1, w.getUTCDate(), w.getUTCHours(), w.getUTCMinutes(), KYIV_TZ);
  }
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{1,2}:\d{2})(?::\d{2})?$/.exec(cellStr(v));
  return m ? parseZoned(m[1], m[2], KYIV_TZ) : null;
}

/** The «user» column (who made the change) is never read */
export function parseChanges(values: unknown[][]): GChangesParsed {
  const { cols } = readHeader(values);
  const col = (c: string) => (PERSONAL.test(c) ? -1 : cols.indexOf(c));
  const missing = ["change_id", "datetime"].filter((c) => col(c) < 0);
  if (missing.length) return { rows: [], skipped: [], duplicates: 0, headerError: `У першому рядку аркуша «${GOOGLE_CHANGES_SHEET}» немає колонок: ${missing.join(", ")}` };
  const byId = new Map<string, GChangeRow>();
  const skipped: Skip[] = [];
  let duplicates = 0;
  values.slice(1).forEach((cells, i) => {
    const row = i + 2;
    const get = (c: string) => (col(c) >= 0 ? cells[col(c)] : undefined);
    if (blank(cells)) return;
    const changeId = cellStr(get("change_id"));
    if (!changeId) return void skipped.push({ row, reason: "немає change_id" });
    const raw = get("datetime");
    const r: GChangeRow = {
      changeId, changedAt: changeTime(raw), rawTime: cellStr(raw), tool: cellStr(get("tool")), object: cellStr(get("object")), operation: cellStr(get("operation")),
      campaign: cellStr(get("campaign")), adgroup: cellStr(get("adgroup")), changedFields: cellStr(get("changed_fields")).slice(0, 2000),
    };
    if (byId.has(changeId)) duplicates++;
    byId.set(changeId, r);
  });
  return { rows: [...byId.values()], skipped, duplicates };
}

// ── «GA аудит: …» ──

export type GAuditRow = { sheet: string; row: number; data: Record<string, string | number | boolean> };

export const isAuditSheet = (title: string) => title.startsWith(GOOGLE_AUDIT_PREFIX);

/** Any audit sheet → header → value per row (empty header cells, the «оновлено» stamp and personal columns dropped) */
export function parseAudit(sheet: string, values: unknown[][]): { rows: GAuditRow[]; snapshotAt: Date | null; columns: string[] } {
  const { cols, snapshotAt } = readHeader(values);
  const keep = cols.map((c, i) => ({ c, i })).filter(({ c }) => c && !PERSONAL.test(c));
  const rows: GAuditRow[] = [];
  values.slice(1).forEach((cells, i) => {
    if (blank(cells)) return;
    const data: GAuditRow["data"] = {};
    for (const { c, i: k } of keep) {
      const v = cells[k];
      if (v === undefined || v === null || v === "") continue;
      data[c] = typeof v === "number" || typeof v === "boolean" ? v : cellStr(v);
    }
    rows.push({ sheet, row: i + 2, data });
  });
  return { rows, snapshotAt, columns: keep.map(({ c }) => c) };
}
