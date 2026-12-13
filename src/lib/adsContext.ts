// «Реклама» → Google Ads (контекст). No Google Ads API: spend = cashflow «Реклама» with platform «Google Ads»,
// leads / sales — CRM leads with a context source. Pure constants + report types (API → page).

/** Lead.source values that are Google Ads (context). On prod «Сайт» was renamed to «Контекст»; old bases still have «Сайт».
 *  Deliberately NOT the same list as SITE_LEAD_SOURCES: the site's free channels («Органіка», «Прямий») are not Google Ads. */
export const CONTEXT_LEAD_SOURCES = ["Контекст", "Сайт"];
/** Cashflow «Реклама» platform (counterparty) whose expenses are the Google Ads spend */
export const GOOGLE_CASH_PLATFORM = "Google Ads";
/** Where the owner enters the monthly spend */
export const GOOGLE_SPEND_HINT = "внеси витрату: Облік → Кешфлоу → Реклама → Google Ads";

export interface CtxMetrics {
  spend: number;     // ₴, операції кешфлоу «Реклама / Google Ads»
  txCount: number;   // скільки операцій
  leads: number;     // ліди «Контекст» / «Сайт», створені в періоді
  targeted: number;  // усі, крім програшу «не ЦА»
  notTargeted: number;
  won: number; revenue: number; // ₴, сума виграних лідів
}
export interface CtxMonth extends CtxMetrics { month: string } // YYYY-MM, календарний місяць
export interface CtxReport {
  from: string; to: string;
  sources: string[];
  total: CtxMetrics;
  months: CtxMonth[]; // 6 місяців, що закінчуються місяцем кінця періоду
}
export const ZERO_CTX: CtxMetrics = { spend: 0, txCount: 0, leads: 0, targeted: 0, notTargeted: 0, won: 0, revenue: 0 };
