// «Створити проєкт» from the cashflow and «Знайти внесену оплату» in a deal (owner, 21.12): pure parts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { linkableIncomes, newProjectPlace } from "@/lib/paymentLink";
import { defaultFunnel, newFunnel } from "@/lib/crmSettings";

const tx = (id: string, date: string, amount: number, o: Partial<{ kind: string; leadId: string | null; parentId: string | null; counterparty: string | null; comment: string | null; currency: string; project: { name: string } | null }> = {}) =>
  ({ id, date, amount, kind: "income", currency: "UAH", leadId: null, parentId: null, counterparty: null, comment: null, project: null, ...o });

test("newProjectPlace: the first funnel with payments, its first active stage", () => {
  const main = defaultFunnel();
  const ops = { ...newFunnel("Операційка"), payments: true };
  const p = newProjectPlace({ funnels: [main, ops] });
  assert.deepEqual(p, { funnelId: ops.id, status: ops.stages[0].id, funnelName: "Операційка" });
  assert.equal(newProjectPlace({ funnels: [main] }), null);
});

test("linkableIncomes: only incomes without a deal and not a tax child", () => {
  const list = [
    tx("a", "2026-12-05T10:00:00Z", 4917, { counterparty: "Каліновський Олексій" }),
    tx("b", "2026-12-06T10:00:00Z", 100, { leadId: "L1" }),
    tx("c", "2026-12-07T10:00:00Z", 300, { kind: "contractor" }),
    tx("d", "2026-12-08T10:00:00Z", 6, { parentId: "a" }),
    tx("e", "2026-11-27T14:50:00Z", 2500, { counterparty: "Каліновський Олексій", comment: "Сплата за послуги дизайну" }),
  ];
  assert.deepEqual(linkableIncomes(list).map((t) => t.id), ["a", "e"]); // newest first
});

test("linkableIncomes: search by payer, comment, sheet project, date and amount (with spaces / comma)", () => {
  const list = [
    tx("a", "2026-11-17T09:28:00Z", 7031.08, { counterparty: "Теліженко О.М. ФОП" }),
    tx("b", "2026-12-14T11:00:00Z", 6616.82, { comment: "друга частина" }),
    tx("c", "2026-09-15T13:15:00Z", 17600, { project: { name: "TurboDrive" } }),
  ];
  const ids = (q: string) => linkableIncomes(list, { q }).map((t) => t.id);
  assert.deepEqual(ids("теліж"), ["a"]);
  assert.deepEqual(ids("ДРУГА"), ["b"]);
  assert.deepEqual(ids("turbo"), ["c"]);
  assert.deepEqual(ids("17.11.2026"), ["a"]);
  assert.deepEqual(ids("7 031,08"), ["a"]);
  assert.deepEqual(ids("7031"), ["a"]);
  assert.deepEqual(ids("6616"), ["b"]);
  assert.deepEqual(ids("ніхто"), []);
});

test("linkableIncomes: with a stage amount the matching sum comes first", () => {
  const list = [
    tx("new", "2026-12-18T10:00:00Z", 4850),
    tx("hit", "2026-12-05T10:00:00Z", 4917),
    tx("eur", "2026-12-10T10:00:00Z", 4917, { currency: "EUR" }),
  ];
  assert.deepEqual(linkableIncomes(list, { amount: 4917, currency: "UAH" }).map((t) => t.id), ["hit", "new", "eur"]);
  assert.deepEqual(linkableIncomes(list).map((t) => t.id), ["new", "eur", "hit"]);
});
