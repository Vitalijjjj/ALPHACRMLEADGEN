// Google Ads: the owner's Google Sheet → GAdsDaily / GAdsSearchTerm / GAdsChange / GAdsAudit (daily cron / «Оновити»).
// Read-only for the sheet. After «Google → CRM» the spend goes to the cashflow when the owner turned it on (gadsCashServer.ts). State in Setting «gadsFeed».
import { db } from "@/lib/db";
import { ensureContextSchema } from "@/lib/contextSchema";
import { a1, adsSheetId, readValues, sheetTitles } from "@/lib/sheetsApi";
import { rateOn } from "@/lib/financeServer";
import { getFx } from "@/lib/fxServer";
import { kyivToday } from "@/lib/site";
import { syncGoogleCashflow, type GadsCashResult } from "@/lib/gadsCashServer";
import {
  GOOGLE_CHANGES_SHEET, GOOGLE_DAILY_SHEET, GOOGLE_TERMS_SHEET, isAuditSheet, parseAudit, parseChanges, parseGoogleDaily, parseSearchTerms, skipSummary,
  type GDailyRow,
} from "@/lib/gadsFeed";

const STATE_KEY = "gadsFeed";
type RateFn = (currency: string, date: Date) => Promise<number>;
type Reasons = { reason: string; count: number; rows: number[] }[];
type Part = { read: number; saved: number; skipped?: number; duplicates?: number; reasons?: Reasons; missing?: boolean; error?: string };
export type GAdsFeedState = {
  at: string; ok: boolean; error?: string;
  daily?: Part & { days?: number }; cash?: GadsCashResult; terms?: Part; changes?: Part & { added?: number }; audit?: Part & { sheets?: string[] };
};

const dayDate = (k: string) => new Date(`${k}T00:00:00.000Z`);
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);
const CHUNK = 3000;

/** Valid rows → GAdsDaily. Every day present in `rows` is replaced as a whole (as «FB → CRM» does). Non-UAH → UAH at the NBU rate of the day. */
export async function writeGAdsDaily(rows: GDailyRow[], rate: RateFn = rateOn): Promise<{ saved: number; days: number }> {
  if (!rows.length) return { saved: 0, days: 0 };
  const days = [...new Set(rows.map((r) => r.date))];
  const rates = new Map<string, number>();
  const started = Date.now();
  for (const r of rows) {
    if (r.currency === "UAH") continue;
    const k = `${r.currency}|${r.date}`;
    if (rates.has(k)) continue;
    if (Date.now() - started < 20_000) rates.set(k, await rate(r.currency, dayDate(r.date)));
    else { const fx = await getFx(); rates.set(k, r.currency === "EUR" ? fx.eurUah : fx.usdUah); }
  }
  const data = rows.map((r) => {
    const rt = r.currency === "UAH" ? 1 : rates.get(`${r.currency}|${r.date}`)!;
    return { ...r, date: dayDate(r.date), rate: rt, spendUah: Math.round(r.spend * rt * 100) / 100 };
  });
  await db.$transaction(async (tx) => {
    await tx.gAdsDaily.deleteMany({ where: { date: { in: days.map(dayDate) } } });
    for (let i = 0; i < data.length; i += CHUNK) await tx.gAdsDaily.createMany({ data: data.slice(i, i + CHUNK) });
  }, { timeout: 60_000, maxWait: 15_000 });
  return { saved: data.length, days: days.length };
}

async function syncDaily(sheet: string): Promise<GAdsFeedState["daily"]> {
  const values = await readValues(sheet, a1(GOOGLE_DAILY_SHEET, "A1:Z"));
  const p = parseGoogleDaily(values, kyivToday());
  const base = { read: Math.max(0, values.length - 1), saved: 0, skipped: p.skipped.length, duplicates: p.duplicates, reasons: skipSummary(p.skipped) };
  if (p.headerError) return { ...base, error: p.headerError };
  const w = await writeGAdsDaily(p.rows);
  return { ...base, saved: w.saved, days: w.days };
}

/** a snapshot: the whole table is replaced */
async function syncTerms(sheet: string): Promise<GAdsFeedState["terms"]> {
  const values = await readValues(sheet, a1(GOOGLE_TERMS_SHEET, "A1:Z"));
  const p = parseSearchTerms(values);
  const base = { read: Math.max(0, values.length - 1), saved: 0, skipped: p.skipped.length, duplicates: p.duplicates, reasons: skipSummary(p.skipped) };
  if (p.headerError) return { ...base, error: p.headerError };
  const data = p.rows.map((r) => ({ ...r, snapshotAt: p.snapshotAt }));
  await db.$transaction(async (tx) => {
    await tx.gAdsSearchTerm.deleteMany({});
    for (let i = 0; i < data.length; i += CHUNK) await tx.gAdsSearchTerm.createMany({ data: data.slice(i, i + CHUNK) });
  }, { timeout: 60_000, maxWait: 15_000 });
  return { ...base, saved: data.length };
}

/** history: new change_ids are added, known ones are kept (a change never changes) */
async function syncChanges(sheet: string): Promise<GAdsFeedState["changes"]> {
  const values = await readValues(sheet, a1(GOOGLE_CHANGES_SHEET, "A1:Z"));
  const p = parseChanges(values);
  const base = { read: Math.max(0, values.length - 1), saved: 0, skipped: p.skipped.length, duplicates: p.duplicates, reasons: skipSummary(p.skipped) };
  if (p.headerError) return { ...base, error: p.headerError };
  let added = 0;
  for (let i = 0; i < p.rows.length; i += CHUNK) added += (await db.gAdsChange.createMany({ data: p.rows.slice(i, i + CHUNK), skipDuplicates: true })).count;
  return { ...base, saved: p.rows.length, added };
}

/** every «GA аудит…» sheet: its rows replaced; a sheet that is gone loses its rows; a sheet that failed to read keeps them */
async function syncAudit(sheet: string, titles: string[]): Promise<GAdsFeedState["audit"]> {
  const sheets = titles.filter(isAuditSheet);
  const parsed: ReturnType<typeof parseAudit>[] = [];
  const failed: string[] = [];
  for (const s of sheets) {
    try { parsed.push(parseAudit(s, await readValues(sheet, a1(s, "A1:AZ")))); } catch { failed.push(s); }
  }
  const data = parsed.flatMap((p) => p.rows.map((r) => ({ ...r, data: r.data as object, snapshotAt: p.snapshotAt })));
  const readOk = sheets.filter((s) => !failed.includes(s));
  await db.$transaction(async (tx) => {
    await tx.gAdsAudit.deleteMany({ where: { OR: [{ sheet: { in: readOk } }, { sheet: { notIn: sheets } }] } });
    for (let i = 0; i < data.length; i += CHUNK) await tx.gAdsAudit.createMany({ data: data.slice(i, i + CHUNK) });
  }, { timeout: 60_000, maxWait: 15_000 });
  return { read: data.length, saved: data.length, sheets: readOk, ...(failed.length ? { error: `не прочитано: ${failed.join(", ")}` } : {}) };
}

export async function getGAdsFeedState(): Promise<GAdsFeedState | null> {
  const row = await db.setting.findUnique({ where: { key: STATE_KEY } });
  return (row?.value as unknown as GAdsFeedState) ?? null;
}

/** One run: each sheet on its own — one failing doesn't stop the others. Missing sheets are noted, not errors. */
export async function runGoogleAdsSync(): Promise<GAdsFeedState> {
  const state: GAdsFeedState = { at: new Date().toISOString(), ok: false };
  const sheet = adsSheetId();
  if (!sheet) return { ...state, error: "ADS_SHEET_ID не підключено" };
  try {
    await ensureContextSchema();
    const titles = await sheetTitles(sheet);
    const part = async <T extends Part>(title: string | null, fn: () => Promise<T | undefined>): Promise<T> => {
      if (title && !titles.includes(title)) return { read: 0, saved: 0, missing: true } as T;
      try { return (await fn()) as T; } catch (e) { return { read: 0, saved: 0, error: errMsg(e) } as T; }
    };
    state.daily = await part(GOOGLE_DAILY_SHEET, () => syncDaily(sheet));
    // spend → cashflow (only when on; only after a clean daily import — a failed read never removes operations)
    if (!state.daily.error && !state.daily.missing) state.cash = await syncGoogleCashflow().catch((e) => ({ error: errMsg(e) }));
    state.terms = await part(GOOGLE_TERMS_SHEET, () => syncTerms(sheet));
    state.changes = await part(GOOGLE_CHANGES_SHEET, () => syncChanges(sheet));
    state.audit = await part(null, () => syncAudit(sheet, titles));
    state.ok = !state.daily.error && !state.terms.error && !state.changes.error && !state.audit.error;
  } catch (e) {
    state.error = errMsg(e);
  }
  await db.setting.upsert({ where: { key: STATE_KEY }, create: { key: STATE_KEY, value: state as object }, update: { value: state as object } });
  return state;
}
