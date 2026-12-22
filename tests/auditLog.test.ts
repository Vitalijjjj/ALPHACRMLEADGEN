// «Журнал змін» (owner, 22.12): texts and field-by-field changes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { leadChanges, stageLabelIn, stagesChanges, txChanges, txSummary, txUpdateAction, type TxNames, type TxShape } from "@/lib/auditLog";
import { defaultFunnel } from "@/lib/crmSettings";

const names: TxNames = { account: (id) => (id === "a_vit" ? "ФОП Віталій" : id === "a_art" ? "ФОП Артур" : "—"), lead: (id) => (id ? "Сайт (#742)" : "—"), project: (id) => (id ? "TurboDrive" : "—") };
const base: TxShape = { kind: "income", amount: 7031, currency: "UAH", date: "2026-11-16T11:00:00Z", accountId: "a_vit", toAccountId: null, leadId: null, projectId: null, stageId: null, counterparty: "Теліженко", comment: null, category: null };

test("txSummary: type, money with kopecks only when there are some, account, project, payer", () => {
  assert.equal(txSummary({ ...base, amount: 7031.08, leadId: "L" }, names), "Отримали оплату 7 031,08 ₴ · ФОП Віталій · Сайт (#742) · Теліженко");
  assert.equal(txSummary({ ...base, counterparty: null }, names), "Отримали оплату 7 031 ₴ · ФОП Віталій");
});

test("txChanges: only the fields that really changed", () => {
  const ch = txChanges(base, { ...base, amount: 7031.08, date: "2026-11-17T09:28:00Z", leadId: "L", stageId: "S", accountId: "a_art" }, names);
  assert.deepEqual(ch.map((c) => c.label), ["Сума", "Дата", "Рахунок", "Проєкт", "Етап оплати"]);
  assert.deepEqual(ch[0], { label: "Сума", from: "7 031 ₴", to: "7 031,08 ₴" });
  assert.deepEqual(ch[1], { label: "Дата", from: "16.11.2026", to: "17.11.2026" });
  assert.deepEqual(txChanges(base, { ...base }, names), []);
});

test("txUpdateAction: linking an unlinked payment to a deal is «прив’язав»", () => {
  assert.equal(txUpdateAction({ leadId: null }, { leadId: "L" }), "link");
  assert.equal(txUpdateAction({ leadId: "L" }, { leadId: "L" }), "update");
  assert.equal(txUpdateAction({ leadId: "L" }, { leadId: null }), "update");
});

test("leadChanges: labelled fields, stage and funnel by name, untouched fields ignored", () => {
  const s = { funnels: [defaultFunnel()] };
  const ch = leadChanges({ status: "PROPOSAL", amount: 500, phone: "1", funnelId: null }, { status: "INVOICE", amount: 700, phone: "1", pushAt: new Date() },
    { stage: (id) => stageLabelIn(s, id), funnel: () => "Основна" });
  assert.deepEqual(ch, [{ label: "Сума", from: "500", to: "700" }, { label: "Стадія", from: "Комерційна пропозиція", to: "Інвойс" }]);
  assert.equal(stageLabelIn(s, "NOPE"), "NOPE");
});

test("stagesChanges: per stage, added and removed ones shown with «—»", () => {
  const a = [{ amount: 50, title: "Передоплата" }, { amount: 100 }];
  const b = [{ amount: 50, title: "Передоплата" }, { amount: 120, dueDate: "2026-12-30T00:00:00Z" }, { amount: 30 }];
  assert.deepEqual(stagesChanges(a, b, "EUR"), [
    { label: "Етап 2", from: "€100", to: "€120 · до 30.12.2026" },
    { label: "Етап 3", from: "—", to: "€30" },
  ]);
  assert.deepEqual(stagesChanges(a, a, "EUR"), []);
});
