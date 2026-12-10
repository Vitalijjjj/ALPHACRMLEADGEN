// «Платний трафік» → one traffic type: sales funnel by campaign (and by ad for Таргет) + payback by client.
//  spend   — Таргет: AdDaily (the owner's Facebook sheet; the same sums are in the cashflow);
//            others: cashflow «Реклама» on the type's campaigns (+ without a campaign but with the type's platform, e.g. «Google Ads»);
//  leads   — the type's lead sources (Контекст also «Сайт»); Таргет also every lead tied to a Facebook form lead;
//  money   — a won lead's own payments + the «Операційка» deals made from it (transfer) or with the same phone:
//            received = income, costs = contractors + project expenses + 6% tax, net = received − costs.
import { db, ensureSchema } from "@/lib/db";
import { ensureAdsSchema } from "@/lib/adsSchema";
import { getAdSettings } from "@/lib/adTypesServer";
import { findType } from "@/lib/adTypes";
import { getCrmSettings } from "@/lib/crmSettingsServer";
import { getFinance } from "@/lib/financeServer";
import { getFx } from "@/lib/fxServer";
import { toEur } from "@/lib/currency";
import { ADS_CAT, projectMoney } from "@/lib/finance";
import { addDays, addMonths } from "@/lib/seo";
import { kyivToday } from "@/lib/site";
import { leadFacts } from "@/lib/leadFactsServer";
import { getFeedState } from "@/lib/adsFeedServer";
import { adsSheetId } from "@/lib/sheetsApi";
import { FB_CASH, FB_CASH_PLATFORM, leadAdKeys, median, nameKey } from "@/lib/adsFeed";
import { CONTEXT_LEAD_SOURCES, GOOGLE_CASH_PLATFORM } from "@/lib/adsContext";
import { normPhone } from "@/lib/adsExport";
import {
  ZERO_PAID, addPaid, planOf, isHiddenType,
  type PaidAlert, type PaidClient, type PaidLine, type PaidMetrics, type PaidMonth, type PaidReport,
} from "@/lib/paidTraffic";

const dayDate = (k: string) => new Date(`${k}T00:00:00.000Z`);
const dayKey = (d: Date) => d.toISOString().slice(0, 10);
const money = (v: number) => `${Math.round(v).toLocaleString("uk-UA").replace(/ /g, " ")} ₴`;
const last9 = (p: string | null | undefined) => { const n = normPhone(p); return n && n.length >= 9 ? n.slice(-9) : null; };

export class PaidTypeNotFound extends Error {}

export async function paidReport(typeName: string, from: string, to: string): Promise<PaidReport> {
  await ensureSchema();
  await ensureAdsSchema();
  const [adSettings, crm, fin, fx] = await Promise.all([getAdSettings(), getCrmSettings(), getFinance(), getFx()]);
  const type = findType(adSettings, typeName);
  if (!type) throw new PaidTypeNotFound(typeName);
  const isFb = type.name.toLowerCase() === FB_CASH.trafficType.toLowerCase();
  const platform = isFb ? FB_CASH_PLATFORM : type.name.toLowerCase() === "контекст" ? GOOGLE_CASH_PLATFORM : null;
  const sources = type.name.toLowerCase() === "контекст" ? CONTEXT_LEAD_SOURCES : [type.name];

  const monthsFrom = addMonths(`${to.slice(0, 7)}-01`, -5);
  const qFrom = from < monthsFrom ? from : monthsFrom;
  const inP = (d: string) => d >= from && d <= to;
  const uah = (amount: number | null, currency: string | null) => Math.round(toEur(amount, currency, fx) * fx.eurUah);

  // ── leads ──
  const fbLinked = isFb ? (await db.$queryRaw<{ id: string }[]>`SELECT id FROM "Lead" WHERE "customFields" ? 'meta_lead_id'`).map((x) => x.id) : [];
  const leadsRaw = await db.lead.findMany({
    where: {
      OR: [{ source: { in: sources, mode: "insensitive" } }, ...(fbLinked.length ? [{ id: { in: fbLinked } }] : [])],
      createdAt: { gte: dayDate(addDays(qFrom, -1)), lte: dayDate(addDays(to, 2)) },
    },
    select: {
      id: true, number: true, name: true, projectName: true, phone: true, sourceDetail: true, customFields: true,
      status: true, funnelId: true, closeReason: true, amount: true, currency: true, createdAt: true, closedAt: true,
      activities: { where: { type: "STATUS_CHANGE" }, select: { content: true, createdAt: true } },
    },
  });

  // ── campaigns: who a lead belongs to, and the spend rows ──
  const names = new Map<string, string>(); // campaign key → name
  const adNames = new Map<string, { name: string; parent: string; sub?: string }>();
  let matchLead: (l: (typeof leadsRaw)[number]) => { campaign: string | null; ad: string | null };
  type SpendRow = { day: string; campaign: string; ad: string | null; uah: number; fbLeads: number };
  const spendRows: SpendRow[] = [];

  if (isFb) {
    const [adRows, allIds] = await Promise.all([
      db.adDaily.findMany({ where: { date: { gte: dayDate(qFrom), lte: dayDate(to) } } }),
      db.adDaily.findMany({ select: { adId: true, adName: true, adsetName: true, campaignId: true, campaignName: true }, orderBy: { date: "desc" }, distinct: ["adId"] }),
    ]);
    const campOfAd = new Map<string, string>();
    const byName = new Map<string, string>();
    for (const r of allIds) {
      campOfAd.set(r.adId, r.campaignId);
      if (!names.has(r.campaignId) && r.campaignName) names.set(r.campaignId, r.campaignName.replace(/\s+/g, " ").trim());
      if (!adNames.has(r.adId)) adNames.set(r.adId, { name: r.adName || r.adId, parent: r.campaignId, sub: r.adsetName || undefined });
    }
    for (const [cid, n] of names) if (!byName.has(nameKey(n))) byName.set(nameKey(n), cid);
    matchLead = (l) => {
      const k = leadAdKeys(l.customFields);
      const detail = l.sourceDetail?.trim() ?? "";
      if (k.adId && campOfAd.has(k.adId)) return { campaign: campOfAd.get(k.adId)!, ad: k.adId };
      if (k.campaignId && names.has(k.campaignId)) return { campaign: k.campaignId, ad: null };
      if (detail && names.has(detail)) return { campaign: detail, ad: null };
      if (detail && campOfAd.has(detail)) return { campaign: campOfAd.get(detail)!, ad: detail };
      return { campaign: byName.get(nameKey(detail)) ?? null, ad: null };
    };
    for (const r of adRows) spendRows.push({ day: dayKey(r.date), campaign: r.campaignId, ad: r.adId, uah: r.spendUah, fbLeads: r.leads });
  } else {
    const camps = await db.adCampaign.findMany({ where: { trafficType: { equals: type.name, mode: "insensitive" } }, select: { id: true, name: true } });
    for (const c of camps) names.set(c.id, c.name);
    const byName = new Map(camps.map((c) => [nameKey(c.name), c.id]));
    matchLead = (l) => ({ campaign: byName.get(nameKey(l.sourceDetail)) ?? null, ad: null });
    const txs = await db.transaction.findMany({
      where: {
        kind: "expense", category: ADS_CAT, date: { gte: dayDate(addDays(qFrom, -1)), lte: dayDate(addDays(to, 2)) },
        OR: [
          { adCampaignId: { in: camps.map((c) => c.id) } },
          ...(platform ? [{ adCampaignId: null, counterparty: { equals: platform, mode: "insensitive" as const } }] : []),
        ],
      },
      select: { date: true, amountUah: true, adCampaignId: true },
    });
    for (const t of txs) spendRows.push({ day: kyivToday(t.date), campaign: t.adCampaignId ?? "", ad: null, uah: t.amountUah, fbLeads: 0 });
  }

  // ── lead facts ──
  const now = Date.now();
  const leads = leadsRaw.map((l) => {
    const f = leadFacts(crm, l, now);
    const m = matchLead(l);
    return { l, ...f, ...m, day: kyivToday(l.createdAt) };
  });

  // ── money of the clients (won leads of the period + of the months chart) ──
  const wonLeads = leads.filter((x) => x.won && x.day >= qFrom && x.day <= to);
  const payFunnels = crm.funnels.filter((f) => f.payments).map((f) => f.id);
  const deals = wonLeads.length && payFunnels.length
    ? await db.lead.findMany({ where: { funnelId: { in: payFunnels } }, select: { id: true, number: true, phone: true, sourceLeadId: true } })
    : [];
  const dealsOf = new Map<string, { id: string; number: number }[]>();
  for (const w of wonLeads) {
    const p = last9(w.l.phone);
    dealsOf.set(w.l.id, deals.filter((d) => d.id !== w.l.id && (d.sourceLeadId === w.l.id || (p && last9(d.phone) === p))));
  }
  const moneyIds = [...new Set(wonLeads.flatMap((w) => [w.l.id, ...(dealsOf.get(w.l.id) ?? []).map((d) => d.id)]))];
  const txs = moneyIds.length
    ? await db.transaction.findMany({
        where: { leadId: { in: moneyIds }, kind: { in: ["income", "tax", "contractor", "expense"] } },
        select: { id: true, date: true, kind: true, amount: true, currency: true, amountUah: true, accountId: true, leadId: true, projectId: true, category: true, period: true, createdAt: true },
      })
    : [];
  const txBy = new Map<string, typeof txs>();
  for (const t of txs) txBy.set(t.leadId!, [...(txBy.get(t.leadId!) ?? []), t]);
  const usedTx = new Set<string>(); // a deal shared by two leads (same phone) counts once
  const clientMoney = new Map<string, { received: number; costs: number; net: number; paid: boolean; deals: number[] }>();
  for (const w of [...wonLeads].sort((a, b) => a.l.createdAt.getTime() - b.l.createdAt.getTime())) {
    const ds = dealsOf.get(w.l.id) ?? [];
    const list = [w.l.id, ...ds.map((d) => d.id)].flatMap((id) => txBy.get(id) ?? []).filter((t) => !usedTx.has(t.id));
    list.forEach((t) => usedTx.add(t.id));
    const m = projectMoney(list, fin);
    clientMoney.set(w.l.id, { received: m.income, costs: m.costs + m.tax, net: m.cash, paid: m.income > 0, deals: ds.map((d) => d.number) });
  }

  type Lx = (typeof leads)[number];
  const leadPart = (x: Lx): Partial<PaidMetrics> => {
    const cm = x.won ? clientMoney.get(x.l.id) : undefined;
    const contract = x.won ? uah(x.l.amount, x.l.currency) : 0;
    const received = cm?.received ?? 0, net = cm?.net ?? 0;
    return {
      leads: 1, targeted: +x.targeted, unprocessed: +x.unprocessed, invoices: +x.invoice, won: +x.won,
      contract, received, costs: cm?.costs ?? 0, net,
      ...(x.won ? planOf(contract, received, net) : {}),
    };
  };

  // ── period: total, campaigns, ads ──
  const total = { ...ZERO_PAID };
  const camps = new Map<string, PaidLine>();
  const ads = new Map<string, PaidLine>();
  const campLine = (k: string) => {
    if (!camps.has(k)) camps.set(k, { key: k, name: k ? names.get(k) ?? k : isFb ? "Ліди без кампанії" : type.mode === "spend" ? `Усі витрати «${type.name}»` : "Без кампанії", ...ZERO_PAID });
    return camps.get(k)!;
  };
  const adLine = (k: string, parent: string) => {
    if (!ads.has(k)) { const a = adNames.get(k); ads.set(k, { key: k, name: a?.name ?? k, parent: a?.parent ?? parent, sub: a?.sub, ...ZERO_PAID }); }
    return ads.get(k)!;
  };
  for (const r of spendRows.filter((r) => inP(r.day))) {
    const part = { spend: r.uah, fbLeads: r.fbLeads };
    addPaid(total, part);
    addPaid(campLine(r.campaign), part);
    if (r.ad) addPaid(adLine(r.ad, r.campaign), part);
  }
  const pLeads = leads.filter((x) => inP(x.day));
  for (const x of pLeads) {
    const part = leadPart(x);
    addPaid(total, part);
    addPaid(campLine(x.campaign ?? ""), part);
    if (x.ad) addPaid(adLine(x.ad, x.campaign ?? ""), part);
  }

  // ── clients of the period (won among the period's leads) ──
  const clients: PaidClient[] = pLeads.filter((x) => x.won).map((x) => {
    const cm = clientMoney.get(x.l.id) ?? { received: 0, costs: 0, net: 0, paid: false, deals: [] };
    const contract = uah(x.l.amount, x.l.currency);
    return {
      id: x.l.id, number: x.l.number, name: x.l.projectName?.trim() || x.l.name?.trim() || `#${x.l.number}`,
      campaign: x.campaign ? names.get(x.campaign) ?? x.campaign : null, ad: x.ad ? adNames.get(x.ad)?.name ?? x.ad : null,
      leadDay: x.day, wonDay: x.l.closedAt ? kyivToday(x.l.closedAt) : null,
      contract, received: cm.received, costs: cm.costs, net: cm.net, left: Math.max(0, contract - cm.received),
      planNet: planOf(contract, cm.received, cm.net).planNet,
      paid: cm.paid, deals: cm.deals,
    };
  }).sort((a, b) => b.net - a.net || b.contract - a.contract);

  // ── months (6, ending with the period's last month) ──
  const months: PaidMonth[] = Array.from({ length: 6 }, (_, i) => ({ month: addMonths(monthsFrom, i).slice(0, 7), ...ZERO_PAID }));
  const mOf = (d: string) => (d <= to ? months.find((m) => m.month === d.slice(0, 7)) : undefined);
  for (const r of spendRows) { const m = mOf(r.day); if (m) addPaid(m, { spend: r.uah, fbLeads: r.fbLeads }); }
  for (const x of leads) { const m = mOf(x.day); if (m) addPaid(m, leadPart(x)); }

  // ── what needs attention ──
  const alerts: PaidAlert[] = [];
  const list = [...camps.values()].filter((c) => c.key);
  // "[02.12.2026] Україна / 5 міст" → { date: "02.12", name: "Україна / 5 міст" }
  const split = (raw: string) => {
    const t = raw.replace(/\s+/g, " ").trim();
    const m = t.match(/^\[?(\d{1,2}\.\d{1,2})(?:\.\d{2,4})?\]?\s+(.+)$/);
    return m ? { date: m[1], name: m[2] } : { name: t };
  };
  const n = (v: number, one: string, few: string, many: string) => {
    const a = Math.abs(v) % 100, b = a % 10;
    return `${v} ${a > 10 && a < 20 ? many : b === 1 ? one : b >= 2 && b <= 4 ? few : many}`;
  };
  const dead = list.filter((c) => c.spend > 0 && !c.leads && !c.fbLeads).sort((a, b) => b.spend - a.spend);
  if (dead.length) alerts.push({
    tone: "red", kind: "dead",
    title: dead.length === 1 ? "Кампанія без жодного ліда" : `${n(dead.length, "кампанія", "кампанії", "кампаній")} без жодного ліда`,
    value: money(dead.reduce((s, c) => s + c.spend, 0)),
    note: "Гроші йдуть, лідів немає — перевір форму або вимкни",
    items: dead.map((c) => ({ ...split(c.name), value: money(c.spend) })),
  });
  const priced = list.filter((c) => c.spend > 0 && c.leads > 0).map((c) => ({ c, cpl: c.spend / c.leads }));
  if (priced.length >= 2) {
    const med = median(priced.map((p) => p.cpl));
    const dear = priced.filter((p) => p.cpl > med * 1.5).sort((a, b) => b.cpl - a.cpl);
    if (dear.length) alerts.push({
      tone: "amber", kind: "cpl",
      title: "Дорогий лід",
      value: `норма ${money(med)}`,
      note: "Ціна ліда в 1,5+ раза вища за звичайну по цьому трафіку",
      items: dear.map((p) => ({ ...split(p.c.name), value: money(p.cpl) })),
    });
  }
  if (total.unprocessed) alerts.push({
    tone: "amber", kind: "unprocessed",
    title: "Ліди без обробки понад 24 год",
    value: n(total.unprocessed, "лід", "ліди", "лідів"),
    note: "Досі на «Новий» / «Кваліфікація» — подзвони або закрий",
  });
  if (isFb && total.fbLeads > total.leads) alerts.push({
    tone: "amber", kind: "gap",
    title: "Ліди з Facebook, яких немає в CRM",
    value: n(total.fbLeads - total.leads, "лід", "ліди", "лідів"),
    note: "Порівняй «Ліди FB» і «Ліди CRM» у таблиці кампаній",
  });
  const unpaid = clients.filter((c) => !c.paid).length;
  if (unpaid) alerts.push({
    tone: "amber", kind: "unpaid",
    title: "Продажі без оплат у фінансах",
    value: n(unpaid, "продаж", "продажі", "продажів"),
    note: "Прибуток по них не рахується — внеси оплати в угоду «Операційки»",
  });

  const state = isFb ? await getFeedState() : null;
  const lastDay = isFb ? (await db.adDaily.aggregate({ _max: { date: true } }))._max.date : null;
  const sheet = adsSheetId();
  return {
    type: { name: type.name, color: type.color, mode: type.mode },
    from, to, isFb,
    feed: isFb ? { lastDay: lastDay ? dayKey(lastDay) : null, at: state?.at ?? null, sheetUrl: sheet ? `https://docs.google.com/spreadsheets/d/${sheet}/edit` : null } : null,
    total,
    campaigns: [...camps.values()].sort((a, b) => (a.key ? 0 : 1) - (b.key ? 0 : 1) || b.spend - a.spend || b.leads - a.leads),
    ads: [...ads.values()].sort((a, b) => b.spend - a.spend || b.leads - a.leads),
    clients, months, alerts,
  };
}

/** All types in one go — for the «Платний трафік» overview */
export async function paidSummary(from: string, to: string) {
  const s = await getAdSettings();
  const types = [];
  for (const t of s.types.filter((x) => !isHiddenType(x.name))) {
    const r = await paidReport(t.name, from, to);
    types.push({ name: t.name, color: t.color, total: r.total, alerts: r.alerts.length });
  }
  return { types };
}
