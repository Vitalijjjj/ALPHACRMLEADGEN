// «Журнал змін» on a LOCAL database: lazy table, an empty update is not written, reading by deal / operation / type, newest first.
// Opt-in: TEST_DB=1 npm test. Refuses to run against Neon / any non-local host. Deletes what it creates.
import { test, after } from "node:test";
import assert from "node:assert/strict";

const url = process.env.DATABASE_URL ?? "";
const on = process.env.TEST_DB === "1" && /@(localhost|127\.0\.0\.1)[:/]/.test(url);

test("writeAudit / readAudit (local DB)", { skip: on ? false : "set TEST_DB=1 with a local DATABASE_URL" }, async () => {
  const { db } = await import("@/lib/db");
  const { writeAudit, readAudit } = await import("@/lib/auditLogServer");
  const tag = `t${Date.now()}`;
  after(async () => { await db.$executeRawUnsafe(`DELETE FROM "AuditLog" WHERE "entityId" LIKE '${tag}%'`); await db.$disconnect(); });

  await writeAudit({ actor: "Admin", entity: "tx", entityId: `${tag}-tx`, leadId: `${tag}-lead`, action: "create", summary: "Оплата 7 031 ₴", at: new Date("2026-12-22T10:00:00Z") });
  await writeAudit({ actor: "Admin", entity: "tx", entityId: `${tag}-tx`, leadId: `${tag}-lead`, action: "update", summary: "Оплата", changes: [], at: new Date("2026-12-22T10:01:00Z") }); // nothing changed → skipped
  await writeAudit({ actor: "Аліна", entity: "tx", entityId: `${tag}-tx`, leadId: `${tag}-lead`, action: "update", summary: "Оплата 7 031,08 ₴", changes: [{ label: "Сума", from: "7 031 ₴", to: "7 031,08 ₴" }], at: new Date("2026-12-22T10:02:00Z") });
  await writeAudit({ actor: " ", entity: "stages", entityId: `${tag}-lead`, leadId: `${tag}-lead`, action: "update", summary: "Графік оплат: 2 етапи", changes: [{ label: "Етап 2", from: "—", to: "100 €" }], at: new Date("2026-12-22T10:03:00Z") });

  const byTx = await readAudit({ entityId: `${tag}-tx` });
  assert.deepEqual(byTx.map((e) => [e.actor, e.action]), [["Аліна", "update"], ["Admin", "create"]]);
  assert.deepEqual(byTx[0].changes, [{ label: "Сума", from: "7 031 ₴", to: "7 031,08 ₴" }]);
  const byLead = await readAudit({ leadId: `${tag}-lead` });
  assert.equal(byLead.length, 3);
  assert.equal(byLead[0].actor, "Невідомо", "a blank actor is stored as «Невідомо»");
  const older = await readAudit({ leadId: `${tag}-lead`, before: new Date("2026-12-22T10:02:00Z") });
  assert.deepEqual(older.map((e) => e.summary), ["Оплата 7 031 ₴"]);
  const txOnly = await readAudit({ leadId: `${tag}-lead`, entity: "tx" });
  assert.equal(txOnly.length, 2);
});
