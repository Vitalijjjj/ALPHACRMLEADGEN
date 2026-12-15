// Old duplicates + «Повторні звернення» on a LOCAL throwaway database (docker postgres, name ends with _test; TRUNCATEs it). Opt-in: TEST_DB=1.
//  · report: READ ONLY — writes nothing and creates no table, even when the duplicate tables do not exist;
//  · apply: relations only (by = backfill), no lead changed or deleted; the second apply adds nothing;
//  · repeat requests are counted apart (0 without the table).
import { test, after } from "node:test";
import assert from "node:assert/strict";

const url = process.env.DATABASE_URL ?? "";
const on = process.env.TEST_DB === "1" && /@(localhost|127\.0\.0\.1)[:/][^/]*\/[\w]+_test$/.test(url);
const skip = on ? false : "set TEST_DB=1 with a local DATABASE_URL of a database whose name ends with _test";
after(async () => { if (on) { const { db } = await import("@/lib/db"); await db.$disconnect(); } });

test("dup backfill report / apply and repeat inquiries", { skip }, async () => {
  const { db } = await import("@/lib/db");
  await db.$executeRawUnsafe(`DROP TABLE IF EXISTS "InquiryAttribution", "LeadInquiry", "LeadRelation", "LeadDupLog" CASCADE`);
  await db.$executeRawUnsafe(`TRUNCATE "Lead", "Setting", "Task", "Activity" CASCADE`);
  const mk = (n: string, d: string, o: object) => db.lead.create({ data: { name: n, status: "NEW_LEAD", tags: [], usedServices: [], createdAt: new Date(d), ...o } });
  const a = await mk("a", "2026-09-01T10:00:00Z", { phone: "+380501112233", status: "WON", closedAt: new Date("2026-09-02T10:00:00Z") });
  const b = await mk("b", "2026-09-05T10:00:00Z", { phone: "0501112233" });
  const c = await mk("c", "2026-09-06T10:00:00Z", { email: "x@example.com" });
  const d = await mk("d", "2026-09-07T10:00:00Z", { email: "X@example.com" });
  await mk("e", "2026-09-08T10:00:00Z", { phone: "+380509999999" });
  const before = JSON.stringify(await db.lead.findMany({ orderBy: { number: "asc" } }));
  const tables = async () => (await db.$queryRaw<{ t: string }[]>`SELECT table_name AS t FROM information_schema.tables WHERE table_name IN ('LeadRelation','LeadInquiry')`).length;

  const { runDupBackfill } = await import("@/lib/dupBackfillServer");
  const r = await runDupBackfill();
  assert.equal(r.mode, "report");
  assert.equal(r.groups.length, 2);
  assert.equal(r.planned, 2);
  assert.equal(r.inserted, 0);
  assert.equal(await tables(), 0, "the report creates no table");
  assert.ok(!JSON.stringify(r).includes("50111") && !JSON.stringify(r).includes("example.com"), "no phones / e-mails in the report");

  const ap = await runDupBackfill({ apply: true });
  assert.equal(ap.inserted, 2);
  const rel = await db.leadRelation.findMany({ orderBy: { createdAt: "asc" } });
  assert.deepEqual(rel.map((x) => [x.leadId, x.mainId, x.kind, x.by]).sort(), [[b.id, a.id, "repeat_sale", "backfill"], [d.id, c.id, "duplicate", "backfill"]].sort());
  assert.equal((await runDupBackfill({ apply: true })).inserted, 0, "idempotent");
  assert.equal(JSON.stringify(await db.lead.findMany({ orderBy: { number: "asc" } })), before, "no lead changed or deleted");

  // repeat requests: counted from LeadInquiry kind = repeat only, in the range
  const { repeatInquiries } = await import("@/lib/repeatInquiriesServer");
  await db.leadInquiry.createMany({ data: [
    { id: "i1", leadId: b.id, kind: "initial", at: new Date("2026-09-05T10:00:00Z") },
    { id: "i2", leadId: b.id, kind: "repeat", at: new Date("2026-09-10T10:00:00Z"), source: "Контекст" },
    { id: "i3", leadId: b.id, kind: "repeat", at: new Date("2026-10-10T10:00:00Z"), source: "Таргет" },
  ] });
  const reps = await repeatInquiries(new Date("2026-09-01T00:00:00Z"), new Date("2026-10-01T00:00:00Z"));
  assert.deepEqual(reps.map((x) => x.source), ["Контекст"]);
  await db.$executeRawUnsafe(`DROP TABLE "LeadInquiry" CASCADE`);
  assert.deepEqual(await repeatInquiries(new Date(0), new Date()), [], "no table → 0, nothing created");
  assert.equal((await db.$queryRaw<{ t: string | null }[]>`SELECT to_regclass('"LeadInquiry"')::text AS t`)[0].t, null);
});
