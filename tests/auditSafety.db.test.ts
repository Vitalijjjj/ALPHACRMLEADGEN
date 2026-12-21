// «Журнал змін» safety on a LOCAL database:
//  1) CREATE TABLE IF NOT EXISTS "AuditLog" changes nothing in the existing tables (columns, types, defaults, indexes, row counts),
//     and running it again keeps the log's own rows;
//  2) a failing log write never breaks the main action: writeAudit resolves, the operation is saved, the error is only logged.
// Opt-in: TEST_DB=1 npm test. Refuses to run against Neon / any non-local host. Deletes what it creates.
import { test, mock, after } from "node:test";
import assert from "node:assert/strict";

const url = process.env.DATABASE_URL ?? "";
const on = process.env.TEST_DB === "1" && /@(localhost|127\.0\.0\.1)[:/]/.test(url);
const skip = on ? false : "set TEST_DB=1 with a local DATABASE_URL";

type Col = { table_name: string; column_name: string; data_type: string; is_nullable: string; column_default: string | null };

test("ensureAudit leaves the existing tables as they are (local DB)", { skip }, async () => {
  const { db } = await import("@/lib/db");
  const { ensureAudit, writeAudit } = await import("@/lib/auditLogServer");
  const schema = async () => ({
    cols: await db.$queryRawUnsafe<Col[]>(`SELECT table_name, column_name, data_type, is_nullable, column_default FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name <> 'AuditLog' ORDER BY table_name, ordinal_position`),
    idx: await db.$queryRawUnsafe<{ indexname: string; indexdef: string }[]>(`SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename <> 'AuditLog' ORDER BY indexname`),
    rows: await db.$queryRawUnsafe<{ leads: bigint; txs: bigint }[]>(`SELECT (SELECT count(*) FROM "Lead") leads, (SELECT count(*) FROM "Transaction") txs`),
  });
  await db.$executeRawUnsafe(`DROP TABLE IF EXISTS "AuditLog"`); // fresh: as on prod before the first write
  const before = await schema();
  await ensureAudit();
  const after1 = await schema();
  assert.deepEqual(after1, before, "no existing column, index or row changed");
  const t = await db.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) n FROM information_schema.tables WHERE table_name = 'AuditLog'`);
  assert.equal(Number(t[0].n), 1, "the log table exists");

  // a second run (new server instance) keeps what is in the log
  const tag = `safe${Date.now()}`;
  await writeAudit({ actor: "Admin", entity: "tx", entityId: tag, action: "create", summary: "x" });
  await db.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "AuditLog" ("id" TEXT PRIMARY KEY)`); // what a repeat CREATE would do
  const kept = await db.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) n FROM "AuditLog" WHERE "entityId" = '${tag}'`);
  assert.equal(Number(kept[0].n), 1);
  await db.$executeRawUnsafe(`DELETE FROM "AuditLog" WHERE "entityId" = '${tag}'`);
});

test("a failing log write never breaks the main action (local DB)", { skip }, async () => {
  const { db } = await import("@/lib/db");
  const { ensureAudit, writeAudit } = await import("@/lib/auditLogServer");
  const ids: string[] = [];
  after(async () => { await db.transaction.deleteMany({ where: { id: { in: ids } } }); });
  const errors: string[] = [];
  const err = mock.method(console, "error", (...a: unknown[]) => { errors.push(a.map(String).join(" ")); });
  try {
    await ensureAudit();                                     // the server instance thinks the table is there…
    await db.$executeRawUnsafe(`DROP TABLE "AuditLog"`);   // …but the insert will fail (a real DB error, not a mock)
    // the same order as the routes: the main write first, then the log
    const tx = await db.transaction.create({ data: { date: new Date(), kind: "income", amount: 1, amountUah: 1, accountId: "acc" } });
    ids.push(tx.id);
    await assert.doesNotReject(writeAudit({ actor: "Admin", entity: "tx", entityId: tx.id, action: "create", summary: "Оплата 1 ₴" }));
    assert.ok(await db.transaction.findUnique({ where: { id: tx.id } }), "the operation is saved");
    assert.ok(errors.some((e) => e.includes("audit log:")), "the failure is only logged");
  } finally {
    err.mock.restore();
  }
});

test("txNames never throws: a failed lookup falls back to plain ids (local DB)", { skip }, async () => {
  const { db } = await import("@/lib/db");
  const { txNames } = await import("@/lib/auditNamesServer");
  after(async () => { await db.$disconnect(); });
  const errors: string[] = [];
  const err = mock.method(console, "error", (...a: unknown[]) => { errors.push(a.map(String).join(" ")); });
  await db.$executeRawUnsafe(`ALTER TABLE "Lead" RENAME TO "Lead_audit_test"`); // the lookup fails for real (throwaway test DB)
  try {
    const n = await txNames(["L1"], []);
    assert.equal(n.lead("L1"), "угода");
    assert.equal(n.account("acc_x"), "acc_x");
    assert.ok(errors.some((e) => e.includes("audit names:")));
  } finally {
    await db.$executeRawUnsafe(`ALTER TABLE "Lead_audit_test" RENAME TO "Lead"`);
    err.mock.restore();
  }
});
