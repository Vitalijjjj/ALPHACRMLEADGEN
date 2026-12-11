// ФОП taxes by calendar month: CRM calculates → the accountant names the sum → the owner pays. Shared (client-safe) part.
//
// On the 9th the CRM calculates the taxes of every ФОП for the previous calendar month (Kyiv time):
//   3 група — єдиний податок 5% + військовий збір 1% (separate payments, as the accountant names them) of everything received on the ФОП's accounts (foreign currency at the NBU rate of the day it came in;
//            conversions / withdrawals don't change the tax, they're shown for reference) + ЄСВ;
//   2 група — fixed: єдиний податок + військовий збір + ЄСВ (settings of the ФОП).
// The owner types in what the accountant said, line by line; the difference is highlighted. «Сплачено» writes
// «Податок» operations marked `taxpay:<group>:<YYYY-MM>:<line>` — those are the real costs in P&L.

export const TAX_MONTHLY_FROM = "2026-11"; // first calendar month handled this way
export const TAX_LEDGER_KEY = "fopTaxLedger";
export const TAXPAY_PREFIX = "taxpay:";

export type TaxLineKey = "esv" | "single" | "military";
export const TAX_LINE_LABEL: Record<TaxLineKey, string> = {
  esv: "ЄСВ",
  single: "Єдиний податок",
  military: "Військовий збір",
};
export const TAX_LINE_KEYS = Object.keys(TAX_LINE_LABEL) as TaxLineKey[];

// 3 група: rates of the income-based lines
export const GROUP3_RATES = { single: 0.05, military: 0.01 } as const;
// Until 11.12.2026 «5% + 1%» was one payment marked `…:tax6` — it's shown split between the two lines.
export const LEGACY_TAX6 = "tax6";
export function splitLegacy6(amount: number): { single: number; military: number } {
  const single = r2((amount * 5) / 6);
  return { single, military: r2(amount - single) };
}

export interface TaxLine {
  key: TaxLineKey;
  label: string;
  calc: number;              // CRM's calculation, ₴
  accountant: number | null; // what the accountant said, ₴
  paid: number;              // «Податок» operations of this line for this month, ₴
}

export interface TaxIncome { id: string; date: string; amount: number; currency: string; rate: number; uah: number; account: string; who: string }

export interface FopTaxMonth {
  group: string;
  fopGroup: 2 | 3;
  month: string;            // YYYY-MM (calendar)
  closed: boolean;          // the month is over (taxes are due)
  due: string;              // YYYY-MM-DD — when the CRM shows it (9th of the next month)
  base: number;             // income received on the ФОП, ₴ (NBU rate of the day)
  incomes: TaxIncome[];
  moved: { conv: number; wd: number; fx: number }; // conversions / withdrawals from the ФОП this month (reference), ₴
  lines: TaxLine[];
  calc: number;
  accountant: number | null;
  paid: number;
  payAccountId: string;     // default account to pay from (ФОП settings)
  note: string;
  status: "open" | "wait" | "diff" | "ready" | "paid";
}

export const ledgerKey = (group: string, month: string) => `${group}|${month}`;
export const payMarker = (group: string, month: string, key: TaxLineKey | typeof LEGACY_TAX6) => `${TAXPAY_PREFIX}${group}:${month}:${key}`;
export const r2 = (v: number) => Math.round(v * 100) / 100;

const MONTHS = ["січень", "лютий", "березень", "квітень", "травень", "червень", "липень", "серпень", "вересень", "жовтень", "листопад", "грудень"];
export const monthName = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;

/** Status of a month: open (not over), wait (no accountant sum yet), diff (accountant ≠ CRM), ready (match, not paid), paid. */
export function taxStatus(m: Pick<FopTaxMonth, "closed" | "lines">): FopTaxMonth["status"] {
  const target = (l: TaxLine) => l.accountant ?? l.calc;
  // under 1 ₴ short = paid (the owner types what really left the account, banks and the accountant round)
  if (m.lines.every((l) => target(l) - l.paid < 1) && m.lines.some((l) => l.paid > 0)) return "paid";
  if (!m.closed) return "open";
  if (m.lines.some((l) => l.accountant == null)) return "wait";
  return m.lines.some((l) => Math.abs((l.accountant ?? 0) - l.calc) >= 1) ? "diff" : "ready";
}
