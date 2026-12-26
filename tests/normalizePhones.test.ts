// scripts/normalize-phones.ts: план змін, «без цифр» і «невідома країна» не чіпаються, дублі — лише кількості, у прикладах — маски.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { buildReport } from "../scripts/normalize-phones";

after(async () => { const { db } = await import("@/lib/db"); await db.$disconnect(); });

test("звіт нормалізації телефонів", () => {
  const r = buildReport([
    { id: "1", phone: "067 123 45 67", instagram: "@Shop.UA", telegram: null },
    { id: "2", phone: "+380671234567", instagram: "https://instagram.com/shop.ua/", telegram: "@ivan_petrov" },
    { id: "3", phone: "немає", instagram: null, telegram: "t.me/ivan_petrov" },
    { id: "4", phone: "0151 2345678", instagram: null, telegram: null },
    { id: "5", phone: null, instagram: null, telegram: null },
  ]);
  assert.deepEqual({ ...r, plan: undefined, examples: undefined, dups: undefined }, { total: 5, withPhone: 4, unchanged: 1, change: 2, noDigits: 1, unknownCountry: 1, plan: undefined, examples: undefined, dups: undefined });
  assert.deepEqual(r.plan, [{ id: "1", from: "067 123 45 67", to: "+380671234567" }, { id: "4", from: "0151 2345678", to: "01512345678" }]);
  assert.deepEqual(r.dups, { phone: { groups: 1, leads: 2 }, instagram: { groups: 1, leads: 2 }, telegram: { groups: 1, leads: 2 } });
  for (const e of r.examples) assert.doesNotMatch(e, /1234567/, "no full number in the output");
});
