// Facebook Ads: Google Sheet «FB → CRM» → AdDaily (daily cron / «Оновити»), and the efficiency report for «Реклама».
import { db, ensureSchema } from "@/lib/db";
import { ensureAdsSchema } from "@/lib/adsSchema";
import { a1, adsSheetId, ensureSheet, readValues, sheetTitles } from "@/lib/sheetsApi";
import { normPhone } from "@/lib/adsExport";
import { intakeLead } from "@/lib/leadIntakeServer";
import { normSiteWhen } from "@/lib/leadOptions";
import { getFinance, rateOn } from "@/lib/financeServer";
import { getFx } from "@/lib/fxServer";
import { toEur, type FxRates } from "@/lib/currency";
import { getCrmSettings } from "@/lib/crmSettingsServer";
import { leadFacts } from "@/lib/leadFactsServer";
import { ADS_CAT } from "@/lib/finance";
import { addDays, addMonths } from "@/lib/seo";
import { kyivToday } from "@/lib/site";
import {
  FB_CAMPAIGN_MAP_KEY, FB_CASH, FB_CASH_PLATFORM, FB_COLUMNS, bareName, FB_LEAD_SOURCES, FB_SHEET, ZERO_FB, leadAdKeys, median, nameKey, parseFbSheet, skipSummary,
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
    // leads first: the campaign map behind the cashflow uses the campaign_id they bring
    const fbLeads = await linkFbLeads(sheet).catch((e) => ({ read: 0, matched: 0, updated: 0, unmatched: 0, error: e instanceof Error ? e.message : String(e) }));
    if (fbLeads) state.fbLeads = fbLeads;
    if (state.ok) {
      const cash = await syncFbCashflow().catch((e) => ({ days: 0, created: 0, updated: 0, deleted: 0, uah: 0, error: e instanceof Error ? e.message : String(e) }));
      state.cash = cash;
    }
  } catch (e) {
    state = { ...base, error: e instanceof Error ? e.message : String(e) };
  }
  await saveState(state);
  return state;
}

// ── Daily spend → cashflow, by campaign ──

/**
 * Facebook campaign_id → CRM campaign («Таргет»): (1) the sourceDetail most leads with this campaign_id carry (from «FB ліди → CRM»);
 * (2) the same name, with or without the date in front; (3) else a new CRM campaign named as in Facebook.
 * Saved to Setting FB_CAMPAIGN_MAP_KEY so «Реклама» can also count leads by their campaign_id.
 */
async function fbCampaignMap(): Promise<Map<string, string>> {
  const type = FB_CASH.trafficType;
  const fbCamps = await db.$queryRaw<{ cid: string; name: string; last: Date; first: Date }[]>`
    SELECT "campaignId" AS cid, MAX("campaignName") AS name, MAX(date) AS last, MIN(date) AS first FROM "AdDaily" GROUP BY "campaignId"`;
  const byLeads = await db.$queryRaw<{ cid: string; detail: string; n: bigint }[]>`
    SELECT "customFields"->>'campaign_id' AS cid, TRIM("sourceDetail") AS detail, COUNT(*) AS n FROM "Lead"
    WHERE "customFields" ? 'campaign_id' AND COALESCE(TRIM("sourceDetail"), '') <> '' GROUP BY 1, 2 ORDER BY 3 DESC`;
  const detailOf = new Map<string, string>();
  for (const r of byLeads) if (!detailOf.has(r.cid)) detailOf.set(r.cid, r.detail);
  let camps = await db.adCampaign.findMany({ where: { trafficType: type }, select: { id: true, name: true } });
  const find = (name: string | undefined) => {
    if (!name) return undefined;
    return camps.find((c) => nameKey(c.name) === nameKey(name)) ?? camps.find((c) => bareName(c.name) === bareName(name));
  };
  const map = new Map<string, string>();
  const recent = Date.now() - 14 * 86_400_000;
  for (const f of fbCamps) {
    let c = find(detailOf.get(f.cid)) ?? find(f.name);
    if (!c) {
      const name = (f.name || `Facebook ${f.cid}`).trim();
      c = await db.adCampaign.create({ data: { name, trafficType: type, active: f.last.getTime() >= recent, startDate: f.first }, select: { id: true, name: true } });
      camps = [...camps, c];
    }
    map.set(f.cid, c.id);
  }
  const value = Object.fromEntries(map);
  await db.setting.upsert({ where: { key: FB_CAMPAIGN_MAP_KEY }, create: { key: FB_CAMPAIGN_MAP_KEY, value }, update: { value } });
  return map;
}

/**
 * AdDaily → one «Реклама» expense per day × Facebook campaign on FB_CASH.accountId, tied to the matching CRM campaign.
 * Idempotent: our operations (createdBy = FB_CASH.createdBy) are created / corrected / removed to match the sheet;
 * operations entered by people are never touched.
 */
async function syncFbCashflow() {
  const fin = await getFinance();
  if (!fin.accounts.some((a) => a.id === FB_CASH.accountId)) throw new Error(`рахунок ${FB_CASH.accountId} не знайдено у фінансах`);
  const map = await fbCampaignMap();
  const rows = await db.$queryRaw<{ day: Date; cid: string; name: string; uah: number; amt: number; cur: string }[]>`
    SELECT date AS day, "campaignId" AS cid, MAX("campaignName") AS name, SUM("spendUah")::float AS uah, SUM(spend)::float AS amt, MIN(currency) AS cur
    FROM "AdDaily" WHERE date >= ${dayDate(FB_CASH.from)} GROUP BY date, "campaignId" ORDER BY date`;
  const at = (d: Date) => new Date(`${dayKey(d)}T12:00:00.000Z`);
  const keyOf = (day: string, campaignId: string | null, fbId: string) => `${day}|${campaignId ?? ""}|${fbId}`;
  const mine = await db.transaction.findMany({ where: { createdBy: FB_CASH.createdBy }, select: { id: true, date: true, amount: true, adCampaignId: true, accountId: true, comment: true } });
  // the Facebook campaign_id sits at the end of our comment: «… · fb:123»
  const fbIdOf = (comment: string | null) => comment?.match(/fb:(\d+)\s*$/)?.[1] ?? "";
  const byKey = new Map(mine.map((t) => [keyOf(dayKey(t.date), t.adCampaignId, fbIdOf(t.comment)), t]));
  let created = 0, updated = 0, total = 0;
  const keep = new Set<string>();
  const days = new Set<string>();
  for (const r of rows) {
    const uah = Math.round(r.uah * 100) / 100;
    if (!(uah > 0)) continue;
    const day = dayKey(r.day), campaignId = map.get(r.cid) ?? null;
    days.add(day);
    total += uah;
    const comment = `Facebook Ads · ${r.name}: ${r.amt.toFixed(2)} ${r.cur} · fb:${r.cid}`;
    const ex = byKey.get(keyOf(day, campaignId, r.cid));
    if (!ex) {
      const t = await db.transaction.create({ data: {
        date: at(r.day), kind: "expense", amount: uah, currency: "UAH", rate: 1, amountUah: uah, accountId: FB_CASH.accountId,
        counterparty: FB_CASH_PLATFORM, category: ADS_CAT, adCampaignId: campaignId, comment, createdBy: FB_CASH.createdBy,
      }, select: { id: true } });
      keep.add(t.id);
      created++;
    } else {
      keep.add(ex.id);
      if (Math.abs(ex.amount - uah) >= 0.01 || ex.accountId !== FB_CASH.accountId || ex.comment !== comment) {
        await db.transaction.update({ where: { id: ex.id }, data: { amount: uah, amountUah: uah, accountId: FB_CASH.accountId, comment } });
        updated++;
      }
    }
  }
  const stale = mine.filter((t) => !keep.has(t.id)).map((t) => t.id);
  const deleted = stale.length ? (await db.transaction.deleteMany({ where: { id: { in: stale } } })).count : 0;
  // the old one-sum-per-day campaign: drop it once nothing points at it
  const legacy = await db.adCampaign.findFirst({ where: { name: FB_CASH.legacyCampaign }, select: { id: true } });
  if (legacy && !(await db.transaction.count({ where: { adCampaignId: legacy.id } }))) await db.adCampaign.delete({ where: { id: legacy.id } }).catch(() => undefined);
  return { days: days.size, created, updated, deleted, uah: Math.round(total) };
}

// ── «FB ліди → CRM»: which ad every Facebook-form lead came from ──

export const FB_LEADS_SHEET = "FB ліди → CRM";
const MATCH_DAYS = 30; // a phone match counts only if the CRM lead was created within ±30 days of the Facebook lead
// From this moment Facebook-form leads nobody entered by hand become CRM leads by themselves (older rows only get linked).
const AUTO_CREATE_FROM = Date.parse("2026-12-10T00:00:00+02:00");
const goodId = (v: unknown) => { const t = String(v ?? "").trim(); return /^\d{5,25}$/.test(t) ? t : ""; };

/**
 * Reads the owner's sheet «FB ліди → CRM» (meta_lead_id, created_time, ad_id, adset_id, campaign_id, form_id, platform, phone)
 * and writes ad_id / adset_id / campaign_id / meta_lead_id into the matching CRM lead's customFields — then the report
 * counts that lead (and its sale) for its ad. Match: meta_lead_id already stored → that lead; else the same phone,
 * the CRM lead created closest in time (±30 days). Each CRM lead gets at most one Facebook lead. Idempotent.
 * Returns null when the sheet has no such tab.
 */
async function linkFbLeads(sheet: string) {
  if (!(await sheetTitles(sheet)).includes(FB_LEADS_SHEET)) return null;
  const values = await readValues(sheet, a1(FB_LEADS_SHEET, "A1:Z"));
  const head = (values[0] ?? []).map((h) => String(h ?? "").trim().toLowerCase());
  const col = (n: string) => head.indexOf(n);
  const c = { meta: col("meta_lead_id"), at: col("created_time"), ad: col("ad_id"), adset: col("adset_id"), camp: col("campaign_id"), form: col("form_id"), platform: col("platform"), phone: col("phone"),
    name: col("full_name") >= 0 ? col("full_name") : col("name"), email: col("email"), campName: col("campaign_name"),
    budget: head.findIndex((h) => /бюджет|budget/.test(h)), when: head.findIndex((h) => /коли|when/.test(h)) };
  if (c.ad < 0 || (c.phone < 0 && c.meta < 0)) throw new Error(`аркуш «${FB_LEADS_SHEET}»: немає колонок ad_id і phone / meta_lead_id`);
  const cell = (r: unknown[], i: number) => (i < 0 ? "" : String(r[i] ?? "").trim());
  const fb = values.slice(1).map((r) => ({
    meta: goodId(cell(r, c.meta)), at: new Date(cell(r, c.at)), ad: goodId(cell(r, c.ad)), adset: goodId(cell(r, c.adset)),
    camp: goodId(cell(r, c.camp)), form: goodId(cell(r, c.form)), platform: cell(r, c.platform), phone: normPhone(cell(r, c.phone)),
    rawPhone: cell(r, c.phone), name: cell(r, c.name), email: cell(r, c.email), campName: cell(r, c.campName),
    budget: cell(r, c.budget).replace(/_/g, " "), when: normSiteWhen(cell(r, c.when)),
  })).filter((x) => x.ad);

  const leads = await db.lead.findMany({ where: { phone: { not: null } }, select: { id: true, phone: true, createdAt: true, customFields: true, budget: true, siteWhen: true } });
  const byPhone = new Map<string, typeof leads>();
  const byMeta = new Map<string, (typeof leads)[number]>();
  for (const l of leads) {
    for (const part of (l.phone ?? "").split(/[,;/\n]/)) {
      const p = normPhone(part);
      if (p) byPhone.set(p, [...(byPhone.get(p) ?? []).filter((x) => x.id !== l.id), l]);
    }
    const m = goodId((l.customFields as Record<string, unknown> | null)?.meta_lead_id);
    if (m) byMeta.set(m, l);
  }
  // best FB lead per CRM lead (closest in time)
  const best = new Map<string, { lead: (typeof leads)[number]; f: (typeof fb)[number]; gap: number }>();
  let unmatched = 0;
  const orphans: string[] = []; // rows that stay without a CRM lead (alert «лід є в FB, немає в CRM»)
  const toCreate: (typeof fb)[number][] = [];
  for (const f of fb) {
    let lead = f.meta ? byMeta.get(f.meta) : undefined;
    let gap = 0;
    if (!lead && f.phone) {
      const t = isNaN(f.at.getTime()) ? null : f.at.getTime();
      const cands = (byPhone.get(f.phone) ?? []).map((l) => ({ l, gap: t == null ? 0 : Math.abs(l.createdAt.getTime() - t) }))
        .filter((x) => x.gap <= MATCH_DAYS * 86_400_000).sort((a, b) => a.gap - b.gap);
      if (cands[0]) { lead = cands[0].l; gap = cands[0].gap; }
    }
    if (!lead) {
      if (f.at.getTime() >= AUTO_CREATE_FROM && (f.phone || f.email)) toCreate.push(f);
      else { unmatched++; if (f.at.getTime() >= AUTO_CREATE_FROM) orphans.push(f.at.toISOString()); }
      continue;
    }
    const prev = best.get(lead.id);
    if (!prev || gap < prev.gap) best.set(lead.id, { lead, f, gap });
  }
  let updated = 0;
  for (const { lead, f } of best.values()) {
    const cf = (lead.customFields && typeof lead.customFields === "object" ? lead.customFields : {}) as Record<string, unknown>;
    const next: Record<string, unknown> = { ...cf, ad_id: f.ad };
    if (f.adset) next.adset_id = f.adset;
    if (f.camp) next.campaign_id = f.camp;
    if (f.meta) next.meta_lead_id = f.meta;
    if (f.form) next.fb_form_id = f.form;
    if (f.platform) next.fb_platform = f.platform;
    const fill = { ...(f.budget && !lead.budget ? { budget: f.budget } : {}), ...(f.when && !lead.siteWhen ? { siteWhen: f.when } : {}) };
    if (!Object.keys(fill).length && Object.keys(next).every((k) => String(cf[k] ?? "") === String(next[k] ?? ""))) continue;
    await db.lead.update({ where: { id: lead.id }, data: { customFields: next as object, ...fill } });
    updated++;
  }
  let created = 0;
  for (const f of toCreate) {
    const tech: Record<string, string> = { ad_id: f.ad };
    if (f.adset) tech.adset_id = f.adset;
    if (f.camp) tech.campaign_id = f.camp;
    if (f.meta) tech.meta_lead_id = f.meta;
    if (f.form) tech.fb_form_id = f.form;
    if (f.platform) tech.fb_platform = f.platform;
    const r = await intakeLead({ name: f.name, phone: f.rawPhone, email: f.email, source: "Таргет", sourceDetail: f.campName || undefined, at: f.at, tech, answers: [], budget: f.budget || undefined, siteWhen: f.when || undefined }, "sheet");
    if (r.ok && r.created) created++;
    else if (!r.ok) { unmatched++; if (!isNaN(f.at.getTime())) orphans.push(f.at.toISOString()); }
  }
  return { read: fb.length, matched: best.size, updated, unmatched, created, orphans };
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
    // «Таргет» leads + every lead tied to a Facebook form lead («FB ліди → CRM»), whatever its source in the CRM
    db.$queryRaw<{ id: string }[]>`SELECT id FROM "Lead" WHERE "customFields" ? 'meta_lead_id'`.then((ids) => db.lead.findMany({
      where: {
        OR: [{ source: { in: FB_LEAD_SOURCES, mode: "insensitive" } }, { id: { in: ids.map((x) => x.id) } }],
        createdAt: { gte: dayDate(addDays(qFrom, -1)), lte: dayDate(addDays(qTo, 2)) },
      },
      select: {
        id: true, sourceDetail: true, customFields: true, status: true, funnelId: true, closeReason: true, amount: true, currency: true, createdAt: true,
        activities: { where: { type: "STATUS_CHANGE" }, select: { content: true, createdAt: true } },
      },
    })),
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
    const { won, invoice, targeted, unprocessed, notTarget } = leadFacts(crm, l);
    return {
      day: kyivDay(l.createdAt), adId, campaignId, won, invoice, targeted, unprocessed, notTarget,
      revenue: won ? Math.round(toEur(l.amount, l.currency, fx) * fx.eurUah) : 0,
    };
  });
  type L = (typeof leads)[number];
  const crmPart = (ls: L[]): Partial<FbMetrics> => ({
    crmLeads: ls.length, targeted: ls.filter((l) => l.targeted).length, unprocessed: ls.filter((l) => l.unprocessed).length, invoices: ls.filter((l) => l.invoice).length,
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
    const a = line(ads, r.adId, r.adName || r.adId, [campName.get(r.campaignId) || r.campaignId, r.adsetName].filter(Boolean).join(" · "));
    a.campaignKey = r.campaignId;
    add(a, adPart(r));
  }
  const byAd = pLeads.some((l) => l.adId);
  for (const l of pLeads) {
    if (l.campaignId) add(line(camps, l.campaignId, campName.get(l.campaignId) || l.campaignId), crmPart([l]));
    if (l.adId) { const a = line(ads, l.adId, l.adId); a.campaignKey ??= campOfAd.get(l.adId); add(a, crmPart([l])); }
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
