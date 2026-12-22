// A Meta lead the «FB ліди → CRM» sheet created (no name, no answers) is completed ONCE by the webhook, never overwritten.
// Opt-in: TEST_DB=1 npm test. Refuses to run against Neon / any non-local host. Deletes what it creates.
import { test, after } from "node:test";
import assert from "node:assert/strict";

const url = process.env.DATABASE_URL ?? "";
const on = process.env.TEST_DB === "1" && /@(localhost|127\.0\.0\.1)[:/]/.test(url);

test("sheet lead → webhook fills name / budget / Сума / niche / when + one note; repeat and manual name untouched", { skip: on ? false : "set TEST_DB=1 with a local DATABASE_URL" }, async () => {
  const { db } = await import("@/lib/db");
  const { intakeLead, parseIntake } = await import("@/lib/leadIntakeServer");
  const { FORM_FILLED } = await import("@/lib/leadIntake");
  const ids: string[] = [];
  after(async () => {
    await db.task.deleteMany({ where: { leadId: { in: ids } } }).catch(() => null);
    await db.activity.deleteMany({ where: { leadId: { in: ids } } }).catch(() => null);
    await db.lead.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
  });
  const meta = (n: number) => `9${Date.now()}${n}`.slice(0, 16);
  const at = new Date(Date.now() - 3_600_000);
  const sheet = async (m: string, phone: string) => {
    const r = await intakeLead({ name: "", phone, source: "Таргет", at, tech: { ad_id: "1200000001", meta_lead_id: m }, answers: [], notify: false }, "sheet");
    assert.ok(r.ok && r.created, JSON.stringify(r));
    ids.push(r.id);
    return r.id;
  };
  const hook = (m: string, phone: string) => intakeLead(parseIntake({
    notify: "0", meta_lead_id: m, full_name: "Тест Тестович", PHONE: phone, "який_у_вас_бюджет?": "200€", "який_у_вас_бізнес": "барбершоп", "коли_потрібен_сайт": "за_місяць",
  }), "webhook");
  const notes = (id: string) => db.activity.findMany({ where: { leadId: id, type: "NOTE", content: { startsWith: "Відповіді з форми Meta" } } });

  // 1) naked sheet lead → completed
  const m1 = meta(1), id1 = await sheet(m1, "+380990000101");
  const r1 = await hook(m1, "+380990000101");
  assert.deepEqual([r1.ok && r1.created, r1.ok && r1.id], [false, id1]);
  const l1 = (await db.lead.findUnique({ where: { id: id1 } }))!;
  assert.equal(l1.name, "Тест Тестович");
  assert.equal(l1.budget, "200€");
  assert.deepEqual([l1.amount, l1.currency], [200, "EUR"]);
  assert.equal(l1.niche, "барбершоп");
  assert.ok(l1.siteWhen);
  const cf1 = l1.customFields as Record<string, string>;
  assert.equal(cf1.intake, "sheet"); // the origin stays
  assert.ok(cf1[FORM_FILLED]);
  assert.equal((await notes(id1)).length, 1);

  // 2) the webhook again → no second note, nothing changes
  await hook(m1, "+380990000101");
  assert.equal((await notes(id1)).length, 1);

  // 3) a manager typed a name and an amount meanwhile → never overwritten
  const m2 = meta(2), id2 = await sheet(m2, "+380990000102");
  await db.lead.update({ where: { id: id2 }, data: { name: "Ім'я від менеджера", amount: 500, currency: "EUR" } });
  await hook(m2, "+380990000102");
  const l2 = (await db.lead.findUnique({ where: { id: id2 } }))!;
  assert.deepEqual([l2.name, l2.amount], ["Ім'я від менеджера", 500]);
  assert.equal(l2.budget, "200€"); // the empty budget is filled
  assert.equal((await notes(id2)).length, 1);

  // 4) a lead the webhook created itself → a retry adds no note
  const m3 = meta(3);
  const r3 = await hook(m3, "+380990000103");
  assert.ok(r3.ok && r3.created); if (r3.ok) ids.push(r3.id);
  await hook(m3, "+380990000103");
  assert.equal(r3.ok ? (await notes(r3.id)).length : -1, 0);
});
