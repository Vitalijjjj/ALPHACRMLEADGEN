// «Податки» view sums (night 17.12, block 9: the tab is restyled like the cashflow; the numbers are the same formulas
// the card had inline — moved here so a test can hold them equal). Calculation of taxes itself lives in fopTaxesServer.ts (unchanged).
import { r2, type FopTaxMonth, type TaxLine } from "@/lib/fopTaxes";

export const lineTarget = (l: TaxLine) => l.accountant ?? l.calc;

/** left to pay, accountant − CRM, paid − to pay (only lines with a payment) */
export function fopSummary(m: Pick<FopTaxMonth, "lines" | "accountant" | "calc" | "paid">) {
  const left = r2(m.lines.reduce((s, l) => s + Math.max(0, lineTarget(l) - l.paid), 0));
  const diff = m.accountant == null ? null : r2(m.accountant - m.calc);
  const paidDiff = m.paid ? r2(m.lines.reduce((s, l) => s + (l.paid ? l.paid - lineTarget(l) : 0), 0)) : null;
  return { left, diff, paidDiff };
}

export function lineDiffs(l: TaxLine) {
  return { d: l.accountant == null ? null : r2(l.accountant - l.calc), pd: l.paid ? r2(l.paid - lineTarget(l)) : null };
}

/** a month block: totals over its ФОПs (header of the group) */
export function monthTotals(list: Pick<FopTaxMonth, "lines" | "accountant" | "calc" | "paid">[]) {
  return {
    calc: r2(list.reduce((s, m) => s + m.calc, 0)),
    paid: r2(list.reduce((s, m) => s + m.paid, 0)),
    left: r2(list.reduce((s, m) => s + fopSummary(m).left, 0)),
  };
}
