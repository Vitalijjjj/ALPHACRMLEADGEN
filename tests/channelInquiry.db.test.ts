// «Канал» of a lead with repeat inquiries, on a LOCAL throwaway database (docker postgres, name ends with _test; TRUNCATEs it). Opt-in: TEST_DB=1.
// A lead with no marks + a repeat inquiry with utm facebook → Meta (Таргет), «За мітками»; both marked and different → the lead's channel
// + «повторно: …»; «Джерело» never changes (src_auto too), reports and CPL (ctxReport / fbReport) are identical before and after.
import { test, after } from "node:test";
import assert from "node:assert/strict";

const url = process.env.DATABASE_URL ?? "";
const on = process.env.TEST_DB === "1" && /@(localhost|127\.0\.0\.1)[:/][^/]*\/[\w]+_test$/.test(url);
const skip = on ? false : "set TEST_DB=1 with a local DATABASE_URL of a database whose name ends with _test";
after(async () => { if (on) { const { db } = await import("@/lib/db"); await db.$disconnect(); } });

test("channel from repeat inquiries; source, reports and CPL untouched", { skip }, async () => {
  const { db } = await import("@/lib/db");
  const S = await import("@/lib/leadChannelServer");
  const { ensureDuplicatesSchema } = await import("@/lib/duplicatesSchema");
  const { ctxReport } = await import("@/lib/adsContextServer");
  const { fbReport } = await import("@/lib/adsFeedServer");
  const { FALLBACK_FX: fx } = await import("@/lib/currency");
  await S.ensureChannelTables();
  await db.$executeRawUnsafe(`TRUNCATE "Lead", "Setting", "Task", "Activity", "GAdsDaily" CASCADE`);
  const now = new Date("2026-12-17T12:00:00Z");
  const mk = (n: string, createdAt: string, source: string | null, customFields: object = {}, status = "NEW_LEAD") =>
    db.lead.create({ data: { name: n, status, tags: [], usedServices: [], source, createdAt: new Date(createdAt), customFields } });
  const plain = await mk("plain", "2026-12-15T09:00:00Z", "Контекст", { src_auto: "1" }, "WON");
  const marked = await mk("marked", "2026-12-15T10:00:00Z", "Контекст", { gclid: "g1" });
  const old = await mk("old", "2026-10-01T10:00:00Z", "Таргет");
  // before the inquiry tables exist: nothing breaks
  assert.equal((await S.channelsFor([plain], now))[plain.id].certainty, "source");

  await ensureDuplicatesSchema();
  let n = 0;
  const inq = (leadId: string, at: string, tech: object, kind = "repeat") =>
    db.$executeRaw`INSERT INTO "LeadInquiry" ("id","leadId","kind","at","source","tech") VALUES (${`i${++n}`}, ${leadId}, ${kind}, ${new Date(at)}, 'Таргет', ${JSON.stringify(tech)}::jsonb)`;
  await inq(plain.id, "2026-12-15T09:00:00Z", {}, "initial");
  await inq(plain.id, "2026-12-16T09:00:00Z", { utm_source: "google", gclid: "older" }); // older inquiry with marks
  await inq(plain.id, "2026-12-16T18:00:00Z", { utm_source: "facebook", utm_campaign: "winter" }); // the latest with marks wins
  await inq(plain.id, "2026-12-16T20:00:00Z", {}); // the newest has no marks — ignored
  await inq(marked.id, "2026-12-16T11:00:00Z", { fbclid: "f1" });
  await inq(old.id, "2026-12-16T12:00:00Z", { utm_source: "instagram" }); // old lead outside the recount window

  const all = () => db.lead.findMany({ select: { id: true, createdAt: true, source: true, sourceDetail: true, customFields: true }, orderBy: { name: "asc" } });
  const before = await all();
  const from = "2026-09-01", to = "2026-12-17";
  const ctxBefore = await ctxReport(from, to, { fx });
  const fbBefore = await fbReport(from, to, { fx });

  await S.refreshLeadChannels(now);

  assert.deepEqual(await all(), before); // «Джерело» untouched, the src_auto lead included
  assert.deepEqual(await ctxReport(from, to, { fx }), ctxBefore);
  assert.deepEqual(await fbReport(from, to, { fx }), fbBefore);

  const ch = await S.channelsFor(await all(), now);
  assert.deepEqual([ch[plain.id].channel, ch[plain.id].certainty, ch[plain.id].repeat], ["Meta (Таргет)", "labels", null]);
  assert.ok(ch[plain.id].labels.includes("повторне звернення"));
  assert.deepEqual([ch[marked.id].channel, ch[marked.id].certainty, ch[marked.id].repeat], ["Google Ads", "labels", "Meta (Таргет)"]);
  assert.deepEqual([ch[old.id].channel, ch[old.id].certainty], ["Meta (Таргет)", "labels"]);

  // stored too: the filter «Канал» follows it
  const meta = new Set(await S.idsByChannel(["Meta (Таргет)"], []));
  assert.deepEqual([meta.has(plain.id), meta.has(old.id), meta.has(marked.id)], [true, true, false]);
});
