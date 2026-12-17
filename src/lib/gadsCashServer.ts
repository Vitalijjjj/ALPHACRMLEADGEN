// Google Ads spend → cashflow (server). Runs after «Google → CRM» was imported (runGoogleAdsSync), only when the owner turned it on.
import { db, ensureSchema } from "@/lib/db";
import { ensureContextSchema } from "@/lib/contextSchema";
import { getFinance } from "@/lib/financeServer";
import { ADS_CAT } from "@/lib/finance";
import { GOOGLE_CASH_PLATFORM } from "@/lib/adsContext";
import { nameKey } from "@/lib/adsFeed";
import { dayKey } from "@/lib/seo";
import { GADS_CASH_CREATED_BY, GADS_CASH_KEY, normalizeGadsCash, planGadsCash, type GadsCashSettings, type GSpendRow } from "@/lib/gadsCash";

export async function getGadsCash(): Promise<GadsCashSettings> {
  const row = await db.setting.findUnique({ where: { key: GADS_CASH_KEY } });
  return normalizeGadsCash(row?.value);
}

export type GadsCashResult = { off?: true; error?: string; days?: number; created?: number; updated?: number; deleted?: number; uah?: number; manualDays?: string[]; dryRun?: boolean };

/** GAdsDaily → «Реклама / Google Ads» expenses. Idempotent: a second run changes nothing; a changed day is corrected. */
export async function syncGoogleCashflow(opts: { dryRun?: boolean; settings?: GadsCashSettings } = {}): Promise<GadsCashResult> {
  await ensureSchema();
  await ensureContextSchema();
  const s = opts.settings ?? (await getGadsCash());
  if (!s.enabled) return { off: true };
  const fin = await getFinance();
  if (!s.accountId || !fin.accounts.some((a) => a.id === s.accountId)) return { error: "рахунок для витрат Google Ads не вибрано (Налаштування → Джерела й реклама)" };
  const from = s.from ? new Date(`${s.from}T00:00:00.000Z`) : new Date(0);
  const rows = (await db.$queryRaw<{ day: Date; cid: string; name: string; uah: number; amt: number; cur: string }[]>`
    SELECT date AS day, "campaignId" AS cid, MAX("campaignName") AS name, SUM("spendUah")::float AS uah, SUM(spend)::float AS amt, MIN(currency) AS cur
    FROM "GAdsDaily" WHERE date >= ${from} GROUP BY date, "campaignId" ORDER BY date, "campaignId"`).map((r): GSpendRow => ({ ...r, day: dayKey(r.day) }));
  const own = (await db.transaction.findMany({ where: { createdBy: GADS_CASH_CREATED_BY }, select: { id: true, date: true, amount: true, accountId: true, adCampaignId: true, comment: true } }))
    .map((t) => ({ ...t, day: dayKey(t.date) }));
  // a manual «Google Ads» expense on a day → that day stays manual (no double count)
  const manual = await db.transaction.findMany({
    where: { kind: "expense", category: ADS_CAT, counterparty: { equals: GOOGLE_CASH_PLATFORM, mode: "insensitive" }, OR: [{ createdBy: null }, { createdBy: { not: GADS_CASH_CREATED_BY } }] }, // NULL-safe: a plain NOT drops manual rows (createdBy IS NULL)
    select: { date: true },
  });
  const camps = await db.adCampaign.findMany({ where: { trafficType: { equals: "Контекст", mode: "insensitive" } }, select: { id: true, name: true } });
  const plan = planGadsCash({
    rows, own, manualDays: new Set(manual.map((m) => dayKey(m.date))), accountId: s.accountId, from: s.from,
    campaignOf: (name) => camps.find((c) => nameKey(c.name) === nameKey(name))?.id ?? null,
  });
  const res = { days: plan.days, created: plan.create.length, updated: plan.update.length, deleted: plan.remove.length, uah: Math.round(plan.uah), manualDays: plan.manualDays };
  if (opts.dryRun) return { ...res, dryRun: true };
  for (const c of plan.create) {
    await db.transaction.create({ data: {
      date: new Date(`${c.day}T12:00:00.000Z`), kind: "expense", amount: c.uah, currency: "UAH", rate: 1, amountUah: c.uah, accountId: s.accountId,
      counterparty: GOOGLE_CASH_PLATFORM, category: ADS_CAT, adCampaignId: c.adCampaignId, comment: c.comment, createdBy: GADS_CASH_CREATED_BY,
    } });
  }
  for (const u of plan.update) await db.transaction.update({ where: { id: u.id }, data: { amount: u.uah, amountUah: u.uah, accountId: s.accountId, comment: u.comment } });
  if (plan.remove.length) await db.transaction.deleteMany({ where: { id: { in: plan.remove }, createdBy: GADS_CASH_CREATED_BY } });
  return res;
}
