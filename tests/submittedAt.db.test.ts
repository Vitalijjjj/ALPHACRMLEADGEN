// «Час заявки» on a LOCAL throwaway database (docker postgres, name ends with _test; TRUNCATEs it). Opt-in: TEST_DB=1.
// One ordered scenario, because the lazy ALTER runs once per process:
//  a database WITHOUT the column → Prisma reads / writes leads fine, a dry run writes nothing and does not make the column;
//  the first webhook → the column appears, the new lead gets the request moment; repeat requests never move it;
//  backfill --apply fills only empty ones and a second run changes nothing; the date filter finds by it.
import { test, mock, after } from "node:test";
import assert from "node:assert/strict";

const url = process.env.DATABASE_URL ?? "";
const on = process.env.TEST_DB === "1" && /@(localhost|127\.0\.0\.1)[:/][^/]*\/[\w]+_test$/.test(url);
const skip = on ? false : "set TEST_DB=1 with a local DATABASE_URL of a database whose name ends with _test";
after(async () => { if (on) { const { db } = await import("@/lib/db"); await db.$disconnect(); } });

test("submittedAt: no column → lazy column, webhook, manual, repeat, backfill dry run / apply, filter", { skip }, async () => {
  const { db } = await import("@/lib/db");
  const f = mock.method(globalThis, "fetch", (async () => new Response("{}", { status: 200 })) as typeof fetch);
  try {
    await db.$executeRawUnsafe(`DROP INDEX IF EXISTS "Lead_submittedAt_idx"`);
    await db.$executeRawUnsafe(`ALTER TABLE "Lead" DROP COLUMN IF EXISTS "submittedAt"`);
    await db.$executeRawUnsafe(`TRUNCATE "Lead", "Setting", "Task", "Activity" CASCADE`);
    const hasCol = async () => (await db.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name='Lead' AND column_name='submittedAt'`)[0].n === 1;
    assert.equal(await hasCol(), false);

    // old leads, made while the column does not exist — Prisma create / findMany must work (the field is @ignore)
    const mk = (n: number, createdAt: string, customFields: object) => db.lead.create({ data: { name: `t${n}`, status: "NEW_LEAD", tags: [], usedServices: [], createdAt: new Date(createdAt), customFields } });
    const a = await mk(1, "2026-09-08T20:12:00Z", { lead_date: "2026-09-08", lead_time: "23:10" });
    const b = await mk(2, "2026-11-02T10:02:00Z", {});
    const c = await mk(3, "2026-09-10T10:00:00Z", { lead_date: "2026-09-12", lead_time: "13:00" }); // conflict: 2 days after createdAt
    assert.equal((await db.lead.findMany()).length, 3);
    const B = [{ number: b.number, date: "2026-11-02", time: "12:00" }, { number: 99999, date: "2026-11-02", time: "12:00" }];

    const { runSubmittedAtBackfill } = await import("@/lib/submittedAtBackfill");
    const dry = await runSubmittedAtBackfill(B);
    assert.equal(dry.set.length, 2);
    assert.equal(dry.applied, 0);
    assert.deepEqual(dry.conflicts.map((x) => x.kind).sort(), ["after_created", "not_found"]);
    assert.equal(await hasCol(), false, "a dry run never makes the column");

    // the first webhook → the lazy ALTER, the lead gets the request moment (lead_date + lead_time, Kyiv)
    const { intakeLead, parseIntake } = await import("@/lib/leadIntakeServer");
    const r = await intakeLead(parseIntake({ notify: "0", name: "w", phone: "+380500000001", source: "Контекст", lead_date: "2026-12-14", lead_time: "21:05", site_lead_id: "s-1" }), "webhook");
    assert.ok(r.ok && r.created);
    assert.equal(await hasCol(), true);
    const { submittedAtFor, writeSubmittedAt, idsSubmittedBetween } = await import("@/lib/submittedAtServer");
    const at = async (id: string) => (await submittedAtFor([id]))[id]?.toISOString() ?? null;
    assert.equal(await at(r.id!), "2026-12-14T19:05:00.000Z");

    // retry of the same site request and a repeat request by phone → the moment stays
    await intakeLead(parseIntake({ notify: "0", name: "w", phone: "+380500000001", source: "Контекст", lead_date: "2026-12-14", lead_time: "22:00", site_lead_id: "s-1" }), "webhook");
    await intakeLead(parseIntake({ notify: "0", name: "w", phone: "+380500000001", source: "Контекст", lead_date: "2026-12-15", lead_time: "10:00", site_lead_id: "s-2" }), "webhook");
    assert.equal(await at(r.id!), "2026-12-14T19:05:00.000Z");
    assert.equal(await db.lead.count(), 4);

    // apply: only empty ones, conflicts untouched; again → nothing
    const ap = await runSubmittedAtBackfill(B, { apply: true });
    assert.equal(ap.applied, 2);
    assert.equal(await at(a.id), "2026-09-08T20:10:00.000Z");
    assert.equal(await at(b.id), "2026-11-02T10:00:00.000Z");
    assert.equal(await at(c.id), null);
    assert.equal((await runSubmittedAtBackfill(B, { apply: true })).applied, 0);

    // by hand (card) and the list filter
    await writeSubmittedAt(c.id, new Date("2026-09-10T09:30:00Z"));
    assert.deepEqual((await idsSubmittedBetween(new Date("2026-09-01T00:00:00Z"), new Date("2026-09-30T23:59:59Z"))).sort(), [a.id, c.id].sort());
    const { buildFilterWhere } = await import("@/lib/leadFilterServer");
    const where = await buildFilterWhere({ dates: { submitted: { gte: "2026-11-01T00:00:00Z", lte: "2026-12-31T23:59:59Z" } } } as never);
    assert.deepEqual((await db.lead.findMany({ where: { AND: where }, select: { id: true } })).map((x) => x.id).sort(), [b.id, r.id!].sort());
  } finally {
    f.mock.restore();
  }
});
