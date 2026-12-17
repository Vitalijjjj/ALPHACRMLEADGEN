// Block 5 (night 17.12) on a LOCAL throwaway database: the «Час заявки» date filter uses submittedAt, and createdAt for a lead without it.
import { test, after } from "node:test";
import assert from "node:assert/strict";

const url = process.env.DATABASE_URL ?? "";
const on = process.env.TEST_DB === "1" && /@(localhost|127\.0\.0\.1)[:/][^/]*\/[\w]+_test$/.test(url);
const skip = on ? false : "set TEST_DB=1 with a local DATABASE_URL of a database whose name ends with _test";
after(async () => { if (on) { const { db } = await import("@/lib/db"); await db.$disconnect(); } });

test("date filter «Час заявки»: submittedAt, else createdAt", { skip }, async () => {
  const { db, ensureSchema } = await import("@/lib/db");
  const { idsSubmittedBetween, writeSubmittedAt } = await import("@/lib/submittedAtServer");
  await ensureSchema();
  await db.$executeRawUnsafe(`TRUNCATE "Lead" CASCADE`);
  const mk = (name: string, createdAt: string) => db.lead.create({ data: { name, status: "NEW_LEAD", tags: [], usedServices: [], createdAt: new Date(createdAt) } });
  const a = await mk("a", "2026-12-11T06:00:00Z"); // request on the 10th, entered on the 11th
  await writeSubmittedAt(a.id, new Date("2026-12-10T21:30:00Z"));
  const b = await mk("b", "2026-12-10T12:00:00Z"); // no request time → created day
  const c = await mk("c", "2026-12-12T12:00:00Z");
  const ids = new Set(await idsSubmittedBetween(new Date("2026-12-09T22:00:00Z"), new Date("2026-12-10T21:59:59Z"))); // 10.12 in Kyiv
  assert.deepEqual([ids.has(a.id), ids.has(b.id), ids.has(c.id)], [true, true, false]);
});
