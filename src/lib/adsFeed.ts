// Facebook Ads → CRM via the Google Sheet (ADS_SHEET_ID, sheet «FB → CRM»). Format: docs/ads-feed.md.
// Pure helpers (no DB / network): column list, row validation, lead ↔ campaign matching keys, report types.
import { isDayKey } from "@/lib/seo";

export const FB_SHEET = "FB → CRM";
export const FB_COLUMNS = ["date", "campaign_id", "campaign_name", "adset_id", "adset_name", "ad_id", "ad_name", "spend", "currency", "impressions", "reach", "clicks", "leads"] as const;
export type FbColumn = (typeof FB_COLUMNS)[number];
export const FB_CURRENCIES = ["UAH", "USD", "EUR"] as const;
/** Lead.source values that are Facebook / Instagram ads */
export const FB_LEAD_SOURCES = ["Таргет"];
/** Cashflow «Реклама» platform (counterparty) used to cross-check the sheet spend */
export const FB_CASH_PLATFORM = "Facebook Ads";
/**
 * Daily Facebook spend from the sheet → the cashflow: one «Реклама» expense per day × Facebook campaign (₴ at the NBU rate),
 * from the owner's chosen account, tied to the matching CRM campaign of «Таргет» — so «Реклама» shows spend, price per lead
 * and per sale for every campaign. Operations made this way carry createdBy = FB_CASH.createdBy and are rewritten on every import.
 */
export const FB_CASH = {
  accountId: "a_fb_ads",            // «Рекламний кабінет Facebook»: витрати за таблицею; списання з карток — перекази сюди (10.12.2026)
  from: "2025-09-01",               // уся історія з таблиці
  createdBy: "Facebook Ads (таблиця)",
  trafficType: "Таргет",
  legacyCampaign: "Facebook Ads (кабінет)", // was used for one sum per day — removed once empty
};
/** Setting key: Facebook campaign_id → CRM AdCampaign.id (written by the import, read by «Реклама») */
export const FB_CAMPAIGN_MAP_KEY = "adsFeedCampaigns";
/** «[26.11.2026] Україна / 5 міст» → «україна / 5 міст»: the dates people put in front of campaign names */
export const bareName = (s: string | null | undefined) => nameKey((s ?? "").replace(/^\s*\[[^\]]*\]\s*/, "").replace(/^\s*\d{1,2}\.\d{1,2}(\.\d{2,4})?\s+/, ""));

export interface FbRow {
  date: string; campaignId: string; campaignName: string; adsetId: string; adsetName: string; adId: string; adName: string;
  spend: number; currency: (typeof FB_CURRENCIES)[number]; impressions: number; reach: number; clicks: number; leads: number;
}
export interface FbSkip { row: number; reason: string } // row — number in the sheet (1 = header)
export interface FbParsed { rows: FbRow[]; skipped: FbSkip[]; duplicates: number; headerError?: string }

const str = (v: unknown) => (v === null || v === undefined ? "" : String(v).trim());
// Google serial date (days since 1899-12-30) → YYYY-MM-DD
const serialDay = (n: number) => new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 86_400_000).toISOString().slice(0, 10);

function day(v: unknown): string | null {
  if (typeof v === "number" && v > 20000 && v < 80000) return serialDay(v);
  const s = str(v);
  return isDayKey(s) ? s : null;
}
// "12.5" / 12.5 / "1 234.5" / "12,5" (a lone comma = decimal point) → number
function num(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  let s = str(v).replace(/[\s ]/g, "");
  if (!s) return null;
  if (s.includes(",") && !s.includes(".") && s.split(",").length === 2) s = s.replace(",", ".");
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  return Number(s);
}
// an id from a number cell can come as 1.2345e+17 — ids must be text
function id(v: unknown): string {
  if (typeof v === "number") return Number.isSafeInteger(v) ? String(v) : "";
  return str(v);
}

/**
 * Sheet values (header + rows) → valid rows + skipped rows with the reason.
 * Columns are found by header name (any order). Empty rows are ignored silently.
 * The same date + ad_id twice → the LAST row wins (counted in duplicates).
 */
export function parseFbSheet(values: unknown[][], today: string): FbParsed {
  const head = (values[0] ?? []).map((h) => str(h).toLowerCase());
  const col = Object.fromEntries(FB_COLUMNS.map((c) => [c, head.indexOf(c)])) as Record<FbColumn, number>;
  const missing = (["date", "campaign_id", "ad_id", "spend", "currency"] as const).filter((c) => col[c] < 0);
  if (missing.length) return { rows: [], skipped: [], duplicates: 0, headerError: `У першому рядку аркуша немає колонок: ${missing.join(", ")}` };

  const byKey = new Map<string, FbRow>();
  const skipped: FbSkip[] = [];
  let duplicates = 0;
  values.slice(1).forEach((cells, i) => {
    const row = i + 2;
    const get = (c: FbColumn) => (col[c] >= 0 ? cells[col[c]] : undefined);
    if (!cells.some((c) => str(c))) return;
    const date = day(get("date"));
    if (!date) return void skipped.push({ row, reason: "дата не у форматі YYYY-MM-DD" });
    if (date > today) return void skipped.push({ row, reason: "дата в майбутньому" });
    const adId = id(get("ad_id"));
    if (!adId) return void skipped.push({ row, reason: "немає ad_id" });
    const campaignId = id(get("campaign_id"));
    if (!campaignId) return void skipped.push({ row, reason: "немає campaign_id" });
    const spend = num(get("spend"));
    if (spend === null || spend < 0) return void skipped.push({ row, reason: "spend — не число (потрібна крапка: 123.45)" });
    const currency = str(get("currency")).toUpperCase();
    if (!(FB_CURRENCIES as readonly string[]).includes(currency)) return void skipped.push({ row, reason: "currency — не UAH / USD / EUR" });
    const ints: Partial<Record<"impressions" | "reach" | "clicks" | "leads", number>> = {};
    for (const c of ["impressions", "reach", "clicks", "leads"] as const) {
      const raw = get(c);
      const n = str(raw) === "" ? 0 : num(raw);
      if (n === null || n < 0 || !Number.isInteger(n)) return void skipped.push({ row, reason: `${c} — не ціле число ≥ 0` });
      ints[c] = n;
    }
    const key = `${date}|${adId}`;
    if (byKey.has(key)) { duplicates++; byKey.delete(key); }
    byKey.set(key, {
      date, adId, campaignId, spend: Math.round(spend * 100) / 100, currency: currency as FbRow["currency"],
      campaignName: str(get("campaign_name")), adsetId: id(get("adset_id")), adsetName: str(get("adset_name")), adName: str(get("ad_name")),
      impressions: ints.impressions!, reach: ints.reach!, clicks: ints.clicks!, leads: ints.leads!,
    });
  });
  return { rows: [...byKey.values()], skipped, duplicates };
}

/** Group skipped rows by reason: «дата в майбутньому — 2 (рядки 5, 9)» */
export function skipSummary(skipped: FbSkip[]): { reason: string; count: number; rows: number[] }[] {
  const m = new Map<string, number[]>();
  for (const s of skipped) m.set(s.reason, [...(m.get(s.reason) ?? []), s.row]);
  return [...m.entries()].map(([reason, rows]) => ({ reason, count: rows.length, rows: rows.slice(0, 20) })).sort((a, b) => b.count - a.count);
}

/** Campaign name match: case, extra spaces and quotes don't matter */
export const nameKey = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[«»"'`]/g, "").replace(/\s+/g, " ").trim();

/** ad_id / campaign_id a lead may carry in its custom fields (utm_content = ad_id, utm_campaign = campaign_id) */
export function leadAdKeys(customFields: unknown): { adId: string | null; campaignId: string | null } {
  const f = customFields && typeof customFields === "object" ? (customFields as Record<string, unknown>) : {};
  const pick = (...keys: string[]) => {
    for (const k of keys) { const v = id(f[k]); if (v) return v; }
    return null;
  };
  return { adId: pick("ad_id", "utm_content"), campaignId: pick("campaign_id", "utm_campaign") };
}

export const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// ── report types (API → page) ──
export interface FbMetrics {
  spend: number;       // ₴ з таблиці
  impressions: number; clicks: number;
  fbLeads: number;     // ліди за Facebook
  crmLeads: number;    // ліди CRM (Таргет), зведені з кампанією / оголошенням
  targeted: number;    // дійшли до «Цільовий лід» або далі (без «не ЦА»)
  unprocessed: number; // стоять на «Новий лід» / «Кваліфікація» понад 24 год
  invoices: number;    // дійшли до «Інвойс» (або далі — передоплата, виграш)
  won: number; revenue: number; // ₴, сума виграних лідів
}
export interface FbLine extends FbMetrics { key: string; name: string; sub?: string; crmKnown: boolean; campaignKey?: string } // crmKnown=false → CRM-лідів на цьому рівні не зведено (ціна ліда — за FB)
export interface FbMonth extends FbMetrics { month: string; cash: number } // cash — ₴ «Facebook Ads» у кешфлоу
export interface FbBurn { kind: "no_leads" | "cpl" | "no_sales"; level: "campaign" | "ad"; name: string; spend: number; detail: string }
export interface FbImportState {
  at: string; ok: boolean; error?: string; created?: boolean;
  read: number; saved: number; days: number; duplicates: number;
  skipped: number; reasons: { reason: string; count: number; rows: number[] }[];
  /** «FB ліди → CRM»: leads of Facebook forms tied to CRM leads (by meta_lead_id / phone) → ad_id in the CRM lead */
  fbLeads?: { read: number; matched: number; updated: number; unmatched: number; created?: number; error?: string; orphans?: string[] }; // created — нові ліди, яких ніхто не вносив; orphans — created_time (ISO) рядків, що після імпорту так і не стали лідом CRM («Що горить»)
  /** daily spend written to the cashflow */
  cash?: { days: number; created: number; updated: number; deleted: number; uah: number; error?: string };
}
export interface FbReport {
  configured: boolean; sheetUrl: string | null; state: FbImportState | null; lastDay: string | null;
  from: string; to: string;
  total: FbMetrics & { cash: number; unmatched: number }; // unmatched — ліди Таргет без кампанії з таблиці
  months: FbMonth[];
  campaigns: FbLine[];
  ads: FbLine[];
  burn: FbBurn[];
}
export const ZERO_FB: FbMetrics = { spend: 0, impressions: 0, clicks: 0, fbLeads: 0, crmLeads: 0, targeted: 0, unprocessed: 0, invoices: 0, won: 0, revenue: 0 };
export { str as cellStr, day as cellDay, num as cellNum, id as cellId };
