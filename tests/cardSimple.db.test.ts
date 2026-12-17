// Block 7 on a LOCAL throwaway database (docker postgres, name ends with _test; TRUNCATEs it). Opt-in: TEST_DB=1.
// The webhook writes the form answers to the feed (not to «Коментар») and marks the lead src_auto; after a channel recount
// a NEW lead's «Джерело» follows «Звідки», an OLD lead's «Джерело» is NOT rewritten (reports by source unchanged);
// a manual «Звідки» sets «Джерело»; the «Коментар» → feed move: dry run writes nothing, apply is idempotent, rollback removes exactly it.
import { test, after } from "node:test";
import assert from "node:assert/strict";

const url = process.env.DATABASE_URL ?? "";
const on = process.env.TEST_DB === "1" && /@(localhost|127\.0\.0\.1)[:/][^/]*\/[\w]+_test$/.test(url);
const skip = on ? false : "set TEST_DB=1 with a local DATABASE_URL of a database whose name ends with _test";
after(async () => { if (on) { const { db } = await import("@/lib/db"); await db.$disconnect(); } });

test("simpler card: intake → feed + src_auto; source follows channel only for new leads; comment move", { skip }, async () => {
  const { db } = await import("@/lib/db");
  const S = await import("@/lib/leadChannelServer");
  const { intakeLead, parseIntake } = await import("@/lib/leadIntakeServer");
  const { runCommentMove, rollbackCommentMove } = await import("@/lib/cardSimpleServer");
  await S.ensureChannelTables();
  await db.$executeRawUnsafe(`TRUNCATE "Lead", "Setting", "Task", "Activity", "GAdsDaily" CASCADE`);
  const now = new Date("2026-12-15T12:00:00Z");
  const mk = (n: string, createdAt: string, customFields: object, source: string, comment: string | null = null) =>
    db.lead.create({ data: { name: n, status: "NEW_LEAD", tags: [], usedServices: [], source, comment, createdAt: new Date(createdAt), customFields } });
  // old leads (no src_auto): their marks say another channel than their source — must stay as they are
  const oldA = await mk("oldA", "2026-12-14T10:00:00Z", { gclid: "g" }, "Таргет", "Послуга: сайт\nБюджет: 500");
  const oldB = await mk("oldB", "2026-12-14T11:00:00Z", { fbclid: "f" }, "Сайт", "  ");
  const oldC = await mk("oldC", "2026-12-14T12:00:00Z", { referrer: "https://bing.com/" }, "Контекст", "дзвонити після 18");
  const bySource = async () => JSON.stringify((await db.lead.groupBy({ by: ["source"], _count: true, orderBy: { source: "asc" } })).map((g) => [g.source, g._count]));
  const before = await bySource();

  // the webhook: answers → the feed, no «Коментар»; src_auto mark
  const r = await intakeLead(parseIntake({ notify: "0", name: "Новий", phone: "+380990000001", source: "Контекст", utm_source: "facebook", fbclid: "x", "Послуга": "Лендинг" }), "webhook");
  assert.ok(r.ok && "id" in r && r.id);
  const newId = (r as { id: string }).id;
  const nl = await db.lead.findUniqueOrThrow({ where: { id: newId }, include: { activities: true } });
  assert.equal(nl.comment, null);
  assert.ok(nl.activities.some((a) => a.type === "NOTE" && a.content.includes("Лендинг")));
  assert.equal((nl.customFields as Record<string, unknown>).src_auto, "1");

  await S.refreshLeadChannels(now);
  const src = async (id: string) => (await db.lead.findUniqueOrThrow({ where: { id }, select: { source: true } })).source;
  assert.equal(await src(nl.id), "Таргет"); // fbclid → Meta → Таргет (it came as «Контекст»)
  assert.deepEqual([await src(oldA.id), await src(oldB.id), await src(oldC.id)], ["Таргет", "Сайт", "Контекст"]);
  await db.lead.delete({ where: { id: nl.id } });
  assert.equal(await bySource(), before, "reports by source: the same before and after for the existing leads");

  // manual «Звідки» → certainty «Вручну», «Джерело» follows, a recount does not touch it
  await S.setManualChannel(oldC.id, "Органіка / реферал", undefined, "owner");
  assert.equal(await src(oldC.id), "Органіка");
  await S.refreshLeadChannels(now);
  const ch = await db.leadChannel.findUniqueOrThrow({ where: { leadId: oldC.id } });
  assert.deepEqual([ch.certainty, ch.manual, await src(oldC.id)], ["manual", true, "Органіка"]);

  // «Коментар» → feed
  const leadsBefore = JSON.stringify(await db.lead.findMany({ orderBy: { number: "asc" } }));
  const dry = await runCommentMove({ apply: false });
  assert.deepEqual([dry.total, dry.moves.length, dry.empty, dry.created.length], [3, 2, 1, 0]);
  assert.equal(await db.activity.count({ where: { content: { startsWith: "З поля «Коментар»" } } }), 0);
  const ap = await runCommentMove({ apply: true });
  assert.equal(ap.created.length, 2);
  const note = await db.activity.findFirstOrThrow({ where: { leadId: oldA.id, content: { startsWith: "З поля" } } });
  assert.equal(note.createdAt.toISOString(), oldA.createdAt.toISOString()); // dated with the lead
  assert.equal((await runCommentMove({ apply: true })).created.length, 0); // idempotent
  assert.equal(JSON.stringify(await db.lead.findMany({ orderBy: { number: "asc" } })), leadsBefore); // Lead.comment kept, nothing else changed
  assert.equal(await rollbackCommentMove(ap.created.map((c) => c.activityId)), 2);
  assert.equal(await db.activity.count({ where: { content: { startsWith: "З поля «Коментар»" } } }), 0);

  // search finds the text in the feed
  await db.activity.create({ data: { leadId: oldB.id, type: "NOTE", content: "хоче магазин" } });
  const { searchWhere } = await import("@/lib/leadFilterServer");
  const found = await db.lead.findMany({ where: (await searchWhere("магазин"))!, select: { name: true } });
  assert.deepEqual(found.map((l) => l.name), ["oldB"]);
});
