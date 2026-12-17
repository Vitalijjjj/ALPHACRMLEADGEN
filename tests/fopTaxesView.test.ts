// Block 9 (night 17.12): «Податки» restyled like the cashflow — the sums shown are the same as before (old inline formulas).
import { test } from "node:test";
import assert from "node:assert/strict";
import { r2, type FopTaxMonth, type TaxLine } from "@/lib/fopTaxes";
import { fopSummary, lineDiffs, monthTotals } from "@/lib/fopTaxesView";

const L = (key: string, calc: number, accountant: number | null, paid: number): TaxLine => ({ key: key as TaxLine["key"], label: key, calc, accountant, paid });
const mk = (lines: TaxLine[]): FopTaxMonth => {
  const calc = r2(lines.reduce((s, l) => s + l.calc, 0));
  const acc = lines.some((l) => l.accountant != null) ? r2(lines.reduce((s, l) => s + (l.accountant ?? l.calc), 0)) : null;
  return { group: "ФОП", fopGroup: 3, month: "2026-11", closed: true, due: "2026-12-09", base: 0, incomes: [], moved: { conv: 0, wd: 0, fx: 0 },
    lines, calc, accountant: acc, paid: r2(lines.reduce((s, l) => s + l.paid, 0)), payAccountId: "", note: "", status: "wait" };
};
// the card's code before the restyle, copied verbatim
function before(m: FopTaxMonth) {
  const target = (l: TaxLine) => l.accountant ?? l.calc;
  const left = r2(m.lines.reduce((s, l) => s + Math.max(0, target(l) - l.paid), 0));
  const diff = m.accountant == null ? null : r2(m.accountant - m.calc);
  const paidDiff = m.paid ? r2(m.lines.reduce((s, l) => s + (l.paid ? l.paid - target(l) : 0), 0)) : null;
  return { left, diff, paidDiff, lines: m.lines.map((l) => ({ d: l.accountant == null ? null : r2(l.accountant - l.calc), pd: l.paid ? r2(l.paid - target(l)) : null })) };
}

const fixtures = [
  mk([L("tax5", 2500, null, 0), L("mil1", 500, null, 0), L("esv", 1902.34, null, 0)]),
  mk([L("tax5", 2500, 2510.4, 0), L("mil1", 500, 500, 0), L("esv", 1902.34, null, 0)]),
  mk([L("tax5", 2500, 2500, 2500), L("mil1", 500, 500, 480), L("esv", 1902.34, 1902.34, 1902.34)]),
  mk([L("tax5", 1076.61, null, 1076.61), L("mil1", 215.32, null, 0), L("esv", 1902.34, null, 2000)]),
];

test("sums before and after the restyle are equal", () => {
  for (const m of fixtures) {
    const b = before(m);
    assert.deepEqual({ ...fopSummary(m), lines: m.lines.map(lineDiffs) }, b);
  }
});

test("month totals = sum of its ФОПs", () => {
  const t = monthTotals(fixtures);
  assert.equal(t.calc, r2(fixtures.reduce((s, m) => s + m.calc, 0)));
  assert.equal(t.left, r2(fixtures.reduce((s, m) => s + before(m).left, 0)));
  assert.equal(t.paid, r2(fixtures.reduce((s, m) => s + m.paid, 0)));
});
