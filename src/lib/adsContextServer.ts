// «Реклама» → Google Ads report: spend from the cashflow, leads / targeted / sales from the CRM (cohort of the period).
import { db, ensureSchema } from "@/lib/db";
import { getFx } from "@/lib/fxServer";
import { toEur, type FxRates } from "@/lib/currency";
import { getCrmSettings } from "@/lib/crmSettingsServer";
import { resolveStage } from "@/lib/crmSettings";
import { ADS_CAT } from "@/lib/finance";
import { addDays, addMonths } from "@/lib/seo";
import { kyivToday } from "@/lib/site";
import { CONTEXT_LEAD_SOURCES, GOOGLE_CASH_PLATFORM, ZERO_CTX, type CtxMetrics, type CtxMonth, type CtxReport } from "@/lib/adsContext";

const dayDate = (k: string) => new Date(`${k}T00:00:00.000Z`);
const add = (a: CtxMetrics, b: Partial<CtxMetrics>) => {
  for (const k of Object.keys(ZERO_CTX) as (keyof CtxMetrics)[]) a[k] += b[k] ?? 0;
};

/**
 * Period from / to (YYYY-MM-DD, inclusive, Kyiv days).
 * Spend — expenses «Реклама» with counterparty «Google Ads» (₴, amountUah) by Kyiv day of the operation;
 * leads — Lead.source in CONTEXT_LEAD_SOURCES created in the period; targeted = all but «не ЦА»;
 * sales / revenue — the won ones among those leads.
 */
export async function ctxReport(from: string, to: string, opts: { fx?: FxRates } = {}): Promise<CtxReport> {
  await ensureSchema();
  const monthsFrom = addMonths(`${to.slice(0, 7)}-01`, -5);
  const qFrom = from < monthsFrom ? from : monthsFrom;
  const range = { gte: dayDate(addDays(qFrom, -1)), lte: dayDate(addDays(to, 2)) }; // ±1 day: Kyiv vs UTC

  const [crm, fx, leadsRaw, cash] = await Promise.all([
    getCrmSettings(),
    opts.fx ?? getFx(),
    db.lead.findMany({
      where: { source: { in: CONTEXT_LEAD_SOURCES, mode: "insensitive" }, createdAt: range },
      select: { status: true, funnelId: true, closeReason: true, amount: true, currency: true, createdAt: true },
    }),
    db.transaction.findMany({
      where: { kind: "expense", category: ADS_CAT, counterparty: { equals: GOOGLE_CASH_PLATFORM, mode: "insensitive" }, date: range },
      select: { date: true, amountUah: true },
    }),
  ]);

  const leads = leadsRaw.map((l) => {
    const won = resolveStage(crm, l).stage.kind === "win";
    const notTarget = l.status === "NOT_TARGET" || l.closeReason === "NOT_TARGET";
    return {
      day: kyivToday(l.createdAt),
      part: {
        leads: 1, targeted: notTarget ? 0 : 1, notTargeted: notTarget ? 1 : 0, won: won ? 1 : 0,
        revenue: won ? Math.round(toEur(l.amount, l.currency, fx) * fx.eurUah) : 0,
      } satisfies Partial<CtxMetrics>,
    };
  });
  const spends = cash.map((t) => ({ day: kyivToday(t.date), part: { spend: Math.abs(t.amountUah), txCount: 1 } }));
  const all = [...leads, ...spends];

  const months: CtxMonth[] = Array.from({ length: 6 }, (_, i) => ({ month: addMonths(monthsFrom, i).slice(0, 7), ...ZERO_CTX }));
  const total: CtxMetrics = { ...ZERO_CTX };
  for (const x of all) {
    const m = months.find((m) => m.month === x.day.slice(0, 7));
    if (m && x.day <= to) add(m, x.part);
    if (x.day >= from && x.day <= to) add(total, x.part);
  }
  for (const m of months) m.spend = Math.round(m.spend * 100) / 100;
  total.spend = Math.round(total.spend * 100) / 100;
  return { from, to, sources: CONTEXT_LEAD_SOURCES, total, months };
}
