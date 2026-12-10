// «Платний трафік»: one report per traffic type (Таргет, Автопрозвон, Контекст …) — sales funnel and payback.
// Pure types + helpers (no DB). Server side: paidTrafficServer.ts.

export interface PaidMetrics {
  spend: number;        // ₴ витрачено (Таргет — з рекламного кабінету, решта — з кешфлоу)
  fbLeads: number;      // ліди за Facebook (лише Таргет)
  leads: number;        // ліди в CRM
  targeted: number;     // дійшли до «Цільовий лід» або далі, без «не ЦА»
  unprocessed: number;  // стоять на «Новий лід» / «Кваліфікація» понад 24 год
  invoices: number;     // дійшли до «Інвойс» або далі
  won: number;          // продажі
  contract: number;     // ₴ сума договорів (поле «Сума» виграних лідів)
  received: number;     // ₴ отримано від цих клієнтів (оплати у фінансах) — «брудні»
  costs: number;        // ₴ підрядники + витрати на проєкт + податок 6%
  net: number;          // ₴ чистий прибуток з клієнтів = received − costs
  planGross: number;    // ₴ плановано отримати: договір (або вже отримане, якщо більше)
  planNet: number;      // ₴ плановано чистими: net + недоплачене за договором − 6% податку з нього
}
export const ZERO_PAID: PaidMetrics = { spend: 0, fbLeads: 0, leads: 0, targeted: 0, unprocessed: 0, invoices: 0, won: 0, contract: 0, received: 0, costs: 0, net: 0, planGross: 0, planNet: 0 };

export interface PaidLine extends PaidMetrics { key: string; name: string; parent?: string; sub?: string }
export interface PaidClient {
  id: string; number: number; name: string;
  campaign: string | null; ad: string | null;
  leadDay: string; wonDay: string | null;
  contract: number; received: number; costs: number; net: number; left: number; planNet: number;
  paid: boolean;          // є хоч одна оплата у фінансах
  deals: number[];        // номери угод «Операційки», з яких узято гроші
}
export interface PaidMonth extends PaidMetrics { month: string }
export interface PaidAlertItem { name: string; date?: string; value: string }
export interface PaidAlert {
  tone: "red" | "amber";
  kind: "dead" | "cpl" | "unprocessed" | "gap" | "unpaid";
  title: string;
  value: string;
  note?: string;
  items?: PaidAlertItem[];
}
export interface PaidReport {
  type: { name: string; color: string; mode: string };
  from: string; to: string;
  isFb: boolean;                 // Таргет: кампанії / оголошення з Facebook
  feed: { lastDay: string | null; at: string | null; sheetUrl: string | null } | null;
  total: PaidMetrics;
  campaigns: PaidLine[];         // key "" — ліди без кампанії
  ads: PaidLine[];               // Таргет: parent = campaign key
  clients: PaidClient[];
  months: PaidMonth[];
  alerts: PaidAlert[];
}
export interface PaidSummary { types: { name: string; color: string; total: PaidMetrics }[] }

export const addPaid = (a: PaidMetrics, b: Partial<PaidMetrics>) => {
  for (const k of Object.keys(ZERO_PAID) as (keyof PaidMetrics)[]) a[k] += b[k] ?? 0;
  return a;
};
/** what the ads earned net: clients' net profit minus the ad spend */
export const afterAds = (m: PaidMetrics) => m.net - m.spend;
/** what the ads will earn net once every sold contract is paid */
export const planAfterAds = (m: PaidMetrics) => m.planNet - m.spend;
export const PLAN_TAX = 0.06; // податок з ще не отриманих грошей — для плану
export const planOf = (contract: number, received: number, net: number) => ({
  planGross: Math.max(contract, received),
  planNet: net + Math.max(0, contract - received) * (1 - PLAN_TAX),
});
/** ROI of the ads on net profit, or null */
export const roi = (m: PaidMetrics) => (m.spend > 0 ? (m.net - m.spend) / m.spend : null);
export const perOf = (spend: number, n: number) => (spend > 0 && n > 0 ? spend / n : null);
/** URL slug of a traffic type */
export const typeSlug = (name: string) => encodeURIComponent(name.trim().toLowerCase());

/** traffic types hidden for now (menu, overview) — still counted on their own page if opened directly */
export const HIDDEN_TYPES = ["Автопрозвон"];
export const isHiddenType = (name: string) => HIDDEN_TYPES.some((h) => h.toLowerCase() === name.trim().toLowerCase());
