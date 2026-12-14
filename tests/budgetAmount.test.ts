import { test } from "node:test";
import assert from "node:assert/strict";
import { AMOUNT_NOTE_PREFIX, BUDGET_NOTE_PREFIX, amountChangeNote, budgetNote, parseBudget } from "@/lib/budgetAmount";

test("parseBudget: one number WITH a currency → single", () => {
  const cases: [string, number, string][] = [
    ["200€", 200, "EUR"], ["€ 1 500", 1500, "EUR"], ["1.500 €", 1500, "EUR"], ["350 eur", 350, "EUR"], ["1000 євро", 1000, "EUR"],
    ["$500", 500, "USD"], ["500 $", 500, "USD"], ["700 usd", 700, "USD"], ["15000 грн", 15000, "UAH"], ["15 000 грн.", 15000, "UAH"],
    ["2000₴", 2000, "UAH"], ["1,5 €", 1.5, "EUR"], ["  300 € ", 300, "EUR"],
  ];
  for (const [raw, amount, currency] of cases) assert.deepEqual(parseBudget(raw), { kind: "single", amount, currency }, raw);
});

test("parseBudget: a number WITHOUT a currency is never moved", () => {
  for (const raw of ["500", "1 000", "1500.50"]) assert.deepEqual(parseBudget(raw), { kind: "nocurrency" }, raw);
});

test("parseBudget: ranges and text are never moved", () => {
  for (const raw of ["500–1000€", "500-1000 €", "від 500 до 800 $", "300 - 500"]) assert.equal(parseBudget(raw).kind, "range", raw);
  for (const raw of ["не знаю", "600€+", "до 1000€", "2к$", "", "0 €", "€ 500 $", "500 рублів", "200 євро/міс"]) assert.equal(parseBudget(raw).kind, "text", raw);
  assert.equal(parseBudget(null).kind, "text");
});

test("budgetNote: always starts with the marker; says whether it went into «Сума»", () => {
  assert.equal(budgetNote("200€", parseBudget("200€"), true), `${BUDGET_NOTE_PREFIX} 200€ → Сума 200 €`);
  assert.equal(budgetNote("500", parseBudget("500"), false), `${BUDGET_NOTE_PREFIX} 500 (у суму не перенесено: без валюти)`);
  assert.equal(budgetNote("500–1000€", parseBudget("500–1000€"), false), `${BUDGET_NOTE_PREFIX} 500–1000€ (у суму не перенесено: діапазон)`);
  assert.equal(budgetNote("не знаю", parseBudget("не знаю"), false), `${BUDGET_NOTE_PREFIX} не знаю (у суму не перенесено: не число)`);
});

test("amountChangeNote: only a real change; currency counts", () => {
  assert.equal(amountChangeNote({ amount: 500, currency: "EUR" }, { amount: 500, currency: "EUR" }), null);
  assert.equal(amountChangeNote({ amount: null, currency: "EUR" }, { amount: null, currency: "USD" }), null);
  assert.equal(amountChangeNote({ amount: 500, currency: "EUR" }, { amount: 700, currency: "EUR" }), `${AMOUNT_NOTE_PREFIX} 500 € → 700 €`);
  assert.equal(amountChangeNote({ amount: 500, currency: "EUR" }, { amount: 500, currency: "USD" }), `${AMOUNT_NOTE_PREFIX} 500 € → 500 $`);
  assert.equal(amountChangeNote({ amount: null, currency: "EUR" }, { amount: 1500, currency: "UAH" }), `${AMOUNT_NOTE_PREFIX} — → 1 500 ₴`);
  assert.equal(amountChangeNote({ amount: 1500, currency: "UAH" }, { amount: null, currency: "UAH" }), `${AMOUNT_NOTE_PREFIX} 1 500 ₴ → —`);
});
