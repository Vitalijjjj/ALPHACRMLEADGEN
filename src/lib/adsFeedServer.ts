// Facebook Ads: Google Sheet «FB → CRM» → AdDaily (daily cron / «Оновити»), and the efficiency report for «Реклама».
import { db, ensureSchema } from "@/lib/db";
import { ensureAdsSchema } from "@/lib/adsSchema";
import { a1, adsSheetId, ensureSheet, readValues } from "@/lib/sheetsApi";
import { rateOn } from "@/lib/financeServer";
import { getFx } from "@/lib/fxServer";
import { toEur, type FxRates } from "@/lib/currency";
import { getCrmSettings } from "@/lib/crmSettingsServer";
import { resolveStage } from "@/lib/crmSettings";
import { ADS_CAT } from "@/lib/finance";
import { addDays, addMonths } from "@/lib/seo";
import { kyivToday } from "@/lib/site";
import {
  FB_CASH_PLATFORM, FB_COLUMNS, FB_LEAD_SOURCES, FB_SHEET, ZERO_FB, leadAdKeys, median, nameKey, parseFbSheet, skipSummary,
  type FbBurn, type FbImportState, type FbLine, type FbMetrics, type FbMonth, type FbReport, type FbRow,
} from "@/lib/adsFeed";

const STATE_KEY = "adsFeed";
type RateFn = (currency: string, date: Date) => Promise<number>;
const dayDate = (k: string) => new Date(`${k}T00:00:00.000Z`);
const dayKey = (d: Date) => d.toISOString().slice(0, 10);
const kyivDay = (d: Date) => kyivToday(d);

/**
 * Valid rows → AdDaily. Idempotent: every day present in `rows` is replaced as a whole
 * (rows of that day that are no longer in the sheet disappear; days not in the sheet stay).
 * Non-UAH spend → UAH at the NBU rate of that date (as the cashflow does); a rate already stored for the same day is reused.
 */
export async function writeAdDaily(rows: FbRow[], rate: RateFn = rateOn): Promise<{ saved: number; days: number }> {
  await ensureAdsSchema();
  if (!rows.length) return { saved: 0, days: 0 };
  const days = [...new Set(rows.map((r) => r.date))];
  const known = await db.adDaily.findMany({ where: { date: { in: days.map(dayDate) }, currency: { not: "UAH" } }, select: { date: true, currency: true, rate: true }, distinct: ["date", "currency"] });
  const rates = new Map(known.map((k) => [`${k.currency}|${dayKey(k.date)}`, k.rate]));
  const started = Date.now();
  for (const r of rows) {
    if (r.currency === "UAH") continue;
    const k = `${r.currency}|${r.date}`;
    if (rates.has(k)) continue;
    // stay inside the cron budget: past ~30 s use the current stored rate
    if (Date.now() - started < 30_000) rates.set(k, await rate(r.currency, dayDate(r.date)));
    else { const fx = await getFx(); rates.set(k, r.currency === "EUR" ? fx.eurUah : fx.usdUah); }
  }
  const data = rows.map((r) => {
    const rt = r.currency === "UAH" ? 1 : rates.get(`${r.currency}|${r.date}`)!;
    return { ...r, date: dayDate(r.date), rate: rt, spendUah: Math.round(r.spend * rt * 100) / 100 };
  });
  await db.$transaction([
    db.adDaily.deleteMany({ where: { date: { in: days.map(dayDate) } } }),
    db.adDaily.createMany({ data }),
  ]);
  return { saved: data.length, days: days.length };
}

export async function getFeedState(): Promise<FbImportState | null> {
  const row = await db.setting.findUnique({ where: { key: STATE_KEY } });
  return (row?.value as unknown as FbImportState) ?? null;
}
async function saveState(s: FbImportState) {
  await db.setting.upsert({ where: { key: STATE_KEY }, create: { key: STATE_KEY, value: s as object }, update: { value: s as object } });
}

/** Sheet → AdDaily. Creates the sheet with its header row if it's missing. */
export async function runAdsFeedSync(opts: { rate?: RateFn } = {}): Promise<FbImportState> {
  await ensureSchema();
  await ensureAdsSchema();
  const base: FbImportState = { at: new Date().toISOString(), ok: false, read: 0, saved: 0, days: 0, duplicates: 0, skipped: 0, reasons: [] };
  const sheet = adsSheetId();
  if (!sheet) return { ...base, error: "ADS_SHEET_ID не підключено" };
  let state: FbImportState;
  try {
    const { created } = await ensureSheet(sheet, FB_SHEET, FB_COLUMNS);
    const values = await readValues(sheet, a1(FB_SHEET, "A1:Z"));
    const p = parseFbSheet(values, kyivToday());
    if (p.headerError) state = { ...base, created, error: p.headerError };
    else {
      const w = await writeAdDaily(p.rows, opts.rate);
      state = { ...base, ok: true, created, read: Math.max(0, values.length - 1), saved: w.saved, days: w.days, duplicates: p.duplicates, skipped: p.skipped.length, reasons: skipSummary(p.skipped) };
    }
  } catch (e) {
    state = { ...base, error: e instanceof Error ? e.message : String(e) };
  }
  await saveState(state);
  return state;
}

// ── Report ──

const add = (a: FbMetrics, b: Partial<FbMetrics>) => {
  for (const k of Object.keys(ZERO_FB) as (keyof FbMetrics)[]) a[k] += b[k] ?? 0;
};
const leadsOf = (m: FbMetrics, crmKnown = true) => (crmKnown && m.crmLeads > 0 ? m.crmLeads : m.fbLeads);
const money = (v: number) => `${Math.round(v).toLocaleString("uk-UA").replace(/ /g, " ")} ₴`;

/**
 * Period from / to (YYYY-MM-DD, inclusive, Kyiv days). Spend / impressions / clicks / FB leads — from AdDaily;
 * CRM leads — Lead.source «Таргет» created in the period (Kyiv day), matched to a campaign by ad_id → campaign_id → name;
 * targeted = all but «не ЦА»; sales / revenue — the won ones among those leads (cohort of the period).
 */
export async function fbReport(from: string, to: string, opts: { fx?: FxRates } = {}): Promise<FbReport> {
  await ensureSchema();
  await ensureAdsSchema();
  const today = kyivToday();
  const monthsFrom = addMonths(`${to.slice(0, 7)}-01`, -5);
  const burnFrom = addDays(today, -120), burnTo = addDays(today, -30); // «ліди без продажів за 30+ днів»
  const qFrom = [from, monthsFrom, burnFrom].sort()[0];
  const qTo = [to, burnTo].sort()[1];

  const [crm, fx, state, ad, allIds, leadsRaw, cash] = await Promise.all([
    getCrmSettings(),
    opts.fx ?? getFx(),
    getFeedState(),
    db.adDaily.findMany({ where: { date: { gte: dayDate(qFrom), lte: dayDate(qTo) } } }),
    // every ad / campaign ever imported (ids → campaign, latest name) — for matching leads
    db.adDaily.findMany({ select: { adId: true, campaignId: true, campaignName: true, date: true }, orderBy: { date: "desc" }, distinct: ["adId"] }),
    db.lead.findMany({
      where: { source: { in: FB_LEAD_SOURCES, mode: "insensitive" }, createdAt: { gte: dayDate(addDays(qFrom, -1)), lte: dayDate(addDays(qTo, 2)) } },
      select: { id: true, sourceDetail: true, customFields: true, status: true, funnelId: true, closeReason: true, amount: true, currency: true, createdAt: true },
    }),
    db.transaction.findMany({
      where: { kind: "expense", category: ADS_CAT, counterparty: { equals: FB_CASH_PLATFORM, mode: "insensitive" }, date: { gte: dayDate(addDays(monthsFrom, -1)), lte: dayDate(addDays(to, 2)) } },
      select: { date: true, amountUah: true },
    }),
  ]);
  const lastDay = (await db.adDaily.aggregate({ _max: { date: true } }))._max.date;

  // matching tables
  const campOfAd = new Map<string, string>();
  const campName = new Map<string, string>();
  const campByName = new Map<string, string>();
  for (const r of allIds) {
    campOfAd.set(r.adId, r.campaignId);
    if (!campName.has(r.campaignId) && r.campaignName) campName.set(r.campaignId, r.campaignName);
  }
  for (const [cid, name] of campName) if (!campByName.has(nameKey(name))) campByName.set(nameKey(name), cid);
  for (const r of ad) if (r.campaignName && !campName.has(r.campaignId)) campName.set(r.campaignId, r.campaignName);

  const leads = leadsRaw.map((l) => {
    const k = leadAdKeys(l.customFields);
    const detail = l.sourceDetail?.trim() ?? "";
    let adId: string | null = null, campaignId: string | null = null;
    if (k.adId && campOfAd.has(k.adId)) { adId = k.adId; campaignId = campOfAd.get(k.adId)!; }
    else if (k.campaignId && campName.has(k.campaignId)) campaignId = k.campaignId;
    else if (detail && campName.has(detail)) campaignId = detail;            // sourceDetail = campaign_id
    else if (detail && campOfAd.has(detail)) { adId = detail; campaignId = campOfAd.get(detail)!; } // sourceDetail = ad_id
    else campaignId = campByName.get(nameKey(detail)) ?? null;              // sourceDetail ≈ campaign_name
    const won = resolveStage(crm, l).stage.kind === "win";
    return {
      day: kyivDay(l.createdAt), adId, campaignId, won,
      notTarget: l.status === "NOT_TARGET" || l.closeReason === "NOT_TARGET",
      revenue: won ? Math.round(toEur(l.amount, l.currency, fx) * fx.eurUah) : 0,
    };
  });
  type L = (typeof leads)[number];
  const crmPart = (ls: L[]): Partial<FbMetrics> => ({
    crmLeads: ls.length, targeted: ls.filter((l) => !l.notTarget).length,
    won: ls.filter((l) => l.won).length, revenue: ls.reduce((s, l) => s + l.revenue, 0),
  });
  const adPart = (r: (typeof ad)[number]): Partial<FbMetrics> => ({ spend: r.spendUah, impressions: r.impressions, clicks: r.clicks, fbLeads: r.leads });
  const inP = (d: string) => d >= from && d <= to;

  // months (6 ending with the period's last month)
  const months: FbMonth[] = Array.from({ length: 6 }, (_, i) => ({ month: addMonths(monthsFrom, i).slice(0, 7), cash: 0, ...ZERO_FB }));
  const mOf = (d: string) => months.find((m) => m.month === d.slice(0, 7));
  for (const r of ad) { const m = mOf(dayKey(r.date)); if (m && dayKey(r.date) <= to) add(m, adPart(r)); }
  for (const l of leads) { const m = mOf(l.day); if (m && l.day <= to) add(m, crmPart([l])); }
  for (const t of cash) { const d = kyivDay(t.date); const m = mOf(d); if (m && d <= to) m.cash += t.amountUah; }

  // campaigns / ads in the period
  const pAd = ad.filter((r) => inP(dayKey(r.date)));
  const pLeads = leads.filter((l) => inP(l.day));
  const camps = new Map<string, FbLine>();
  const ads = new Map<string, FbLine>();
  const line = (m: Map<string, FbLine>, key: string, name: string, sub?: string) => {
    if (!m.has(key)) m.set(key, { key, name, sub, crmKnown: true, ...ZERO_FB });
    return m.get(key)!;
  };
  for (const r of pAd) {
    add(line(camps, r.campaignId, campName.get(r.campaignId) || r.campaignId), adPart(r));
    add(line(ads, r.adId, r.adName || r.adId, [campName.get(r.campaignId) || r.campaignId, r.adsetName].filter(Boolean).join(" · ")), adPart(r));
  }
  const byAd = pLeads.some((l) => l.adId);
  for (const l of pLeads) {
    if (l.campaignId) add(line(camps, l.campaignId, campName.get(l.campaignId) || l.campaignId), crmPart([l]));
    if (l.adId) add(line(ads, l.adId, l.adId), crmPart([l]));
  }
  for (const a of ads.values()) a.crmKnown = byAd;
  const unmatched = pLeads.filter((l) => !l.campaignId);
  if (unmatched.length) camps.set("", { key: "", name: "Без кампанії (не зведено)", crmKnown: true, ...ZERO_FB, ...crmPart(unmatched) } as FbLine);

  const total = { ...ZERO_FB, cash: 0, unmatched: unmatched.length };
  for (const r of pAd) add(total, adPart(r));
  add(total, crmPart(pLeads));
  for (const t of cash) if (inP(kyivDay(t.date))) total.cash += t.amountUah;

  // «Де горить»
  const burn: FbBurn[] = [];
  const campList = [...camps.values()].filter((c) => c.key);
  const adList = [...ads.values()];
  const deadCamps = new Set<string>();
  for (const c of campList.filter((c) => c.spend > 0 && !c.fbLeads && !c.crmLeads).sort((a, b) => b.spend - a.spend)) {
    deadCamps.add(c.name);
    burn.push({ kind: "no_leads", level: "campaign", name: c.name, spend: c.spend, detail: `${money(c.spend)} без жодного ліда` });
  }
  for (const a of adList.filter((a) => a.spend > 0 && !a.fbLeads && !a.crmLeads && !deadCamps.has(a.sub?.split(" · ")[0] ?? "")).sort((a, b) => b.spend - a.spend)) {
    burn.push({ kind: "no_leads", level: "ad", name: a.name, spend: a.spend, detail: `${money(a.spend)} без жодного ліда${a.sub ? ` · ${a.sub}` : ""}` });
  }
  const cplFlags = (list: FbLine[], level: FbBurn["level"]) => {
    const priced = list.filter((x) => x.spend > 0 && leadsOf(x, x.crmKnown) > 0).map((x) => ({ x, cpl: x.spend / leadsOf(x, x.crmKnown) }));
    if (priced.length < 2) return;
    const med = median(priced.map((p) => p.cpl));
    for (const p of priced.filter((p) => p.cpl > med * 1.5).sort((a, b) => b.cpl - a.cpl)) {
      burn.push({ kind: "cpl", level, name: p.x.name, spend: p.x.spend, detail: `ліда по ${money(p.cpl)} — медіана ${money(med)} (×${(p.cpl / med).toFixed(1).replace(".", ",")})` });
    }
  };
  cplFlags(campList, "campaign");
  cplFlags(adList, "ad");
  // leads 30–120 days old, matched to a campaign, none of them won
  const old = new Map<string, L[]>();
  for (const l of leads) if (l.campaignId && l.day >= burnFrom && l.day <= burnTo) old.set(l.campaignId, [...(old.get(l.campaignId) ?? []), l]);
  for (const [cid, ls] of old) {
    if (ls.some((l) => l.won)) continue;
    const spend = ad.filter((r) => r.campaignId === cid && dayKey(r.date) >= burnFrom && dayKey(r.date) <= burnTo).reduce((s, r) => s + r.spendUah, 0);
    burn.push({ kind: "no_sales", level: "campaign", name: campName.get(cid) || cid, spend, detail: `${ls.length} лід(ів) старших за 30 днів — жодного продажу${spend ? ` · витрачено ${money(spend)}` : ""}` });
  }

  const sheet = adsSheetId();
  return {
    configured: !!sheet,
    sheetUrl: sheet ? `https://docs.google.com/spreadsheets/d/${sheet}/edit` : null,
    state, lastDay: lastDay ? dayKey(lastDay) : null, from, to,
    total, months,
    campaigns: [...camps.values()].sort((a, b) => (a.key ? 0 : 1) - (b.key ? 0 : 1) || b.spend - a.spend || b.crmLeads - a.crmLeads),
    ads: adList.sort((a, b) => b.spend - a.spend || b.fbLeads - a.fbLeads),
    burn,
  };
}
