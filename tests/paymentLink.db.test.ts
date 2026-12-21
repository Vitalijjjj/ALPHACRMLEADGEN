// «Знайти внесену оплату» on a LOCAL database: an income may close only a stage of the deal it is linked to.
// Opt-in: TEST_DB=1 npm test. Refuses to run against Neon / any non-local host. Deletes what it creates.
import { test, after } from "node:test";
import assert from "node:assert/strict";

const url = process.env.DATABASE_URL ?? "";
const on = process.env.TEST_DB === "1" && /@(localhost|127\.0\.0\.1)[:/]/.test(url);

test("stageForLead + syncStagePaid (local DB)", { skip: on ? false : "set TEST_DB=1 with a local DATABASE_URL" }, async () => {
  const { db } = await import("@/lib/db");
  const { stageForLead, syncStagePaid } = await import("@/lib/financeServer");
  const leads: string[] = [];
  after(async () => {
    await db.transaction.deleteMany({ where: { leadId: { in: leads } } });
    await db.lead.deleteMany({ where: { id: { in: leads } } });
    await db.$disconnect();
  });
  const mk = async () => { const l = await db.lead.create({ data: { name: "", status: "NEW_LEAD", tags: [], usedServices: [], customFields: {} } }); leads.push(l.id); return l.id; };
  const a = await mk(), b = await mk();
  const sa = await db.paymentStage.create({ data: { leadId: a, idx: 0, amount: 4917 } });
  const sb = await db.paymentStage.create({ data: { leadId: b, idx: 0, amount: 4917 } });

  assert.equal(await stageForLead(sa.id, a), sa.id);
  assert.equal(await stageForLead(sb.id, a), null, "a stage of another deal is never taken");
  assert.equal(await stageForLead(sa.id, null), null);
  assert.equal(await stageForLead("", a), null);
  assert.equal(await stageForLead("missing", a), null);

  // the linked income closes the stage; unlinking opens it again
  const t = await db.transaction.create({ data: { date: new Date("2026-12-05T10:00:00Z"), kind: "income", amount: 4917, amountUah: 4917, accountId: "acc", leadId: a, stageId: sa.id } });
  await syncStagePaid(sa.id);
  assert.equal((await db.paymentStage.findUnique({ where: { id: sa.id } }))!.paidAt?.toISOString(), "2026-12-05T10:00:00.000Z");
  await db.transaction.update({ where: { id: t.id }, data: { stageId: null } });
  await syncStagePaid(sa.id);
  assert.equal((await db.paymentStage.findUnique({ where: { id: sa.id } }))!.paidAt, null);
});
