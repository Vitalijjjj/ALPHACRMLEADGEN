// «Канал» from «Джерело» on a LOCAL throwaway database (docker postgres, name ends with _test; TRUNCATEs it). Opt-in: TEST_DB=1.
// Dato-like lead (Таргет, no marks) → Meta (Таргет) «З джерела»; Партнерка → «Партнерка»; utm facebook → «За мітками» (+ mismatch);
// an OLD stored «Невідомо» row is read with its source; the filter «Канал» follows the same rules;
// «Джерело» is never changed, reports and CPL (ctxReport / fbReport) are identical before and after the recount.
import { test, after } from "node:test";
import assert from "node:assert/strict";

const url = process.env.DATABASE_URL ?? "";
const on = process.env.TEST_DB === "1" && /@(localhost|127\.0\.0\.1)[:/][^/]*\/[\w]+_test$/.test(url);
const skip = on ? false : "set TEST_DB=1 with a local DATABASE_URL of a database whose name ends with _test";
after(async () => { if (on) { const { db } = await import("@/lib/db"); await db.$disconnect(); } });

test("channel from «Джерело»: list / card / filter, source and reports untouched", { skip }, async () => {
  const { db } = await import("@/lib/db");
  const S = await import("@/lib/leadChannelServer");
  const { ctxReport } = await import("@/lib/adsContextServer");
  const { fbReport } = await import("@/lib/adsFeedServer");
  await S.ensureChannelTables();
  await db.$executeRawUnsafe(`TRUNCATE "Lead", "Setting", "Task", "Activity", "GAdsDaily" CASCADE`);
  const now = new Date("2026-12-17T12:00:00Z");
  const mk = (n: string, createdAt: string, source: string | null, customFields: object = {}, sourceDetail: string | null = null, status = "NEW_LEAD") =>
    db.lead.create({ data: { name: n, status, tags: [], usedServices: [], source, sourceDetail, createdAt: new Date(createdAt), customFields } });

  const dato = await mk("dato", "2026-12-16T09:00:00Z", "Таргет", { src_auto: "1" }, "[26.11.2026] Україна / 5 міс");
  const partner = await mk("partner", "2026-12-16T10:00:00Z", "Партнерка", { src_auto: "1" });
  // an older-intake lead (no src_auto: its «Джерело» never follows the channel) whose marks disagree with the source
  const fb = await mk("fb", "2026-12-16T11:00:00Z", "Контекст", { utm_source: "facebook", utm_campaign: "winter" }, null, "WON");
  const none = await mk("none", "2026-12-10T11:00:00Z", null);
  const ctx = await mk("ctx", "2026-12-16T12:00:00Z", "Контекст", {}, null, "WON");
  // an old lead (outside the recount window) with a row stored before this change: «Невідомо»
  const oldT = await mk("oldT", "2026-11-20T09:00:00Z", "Таргет");
  await db.$executeRaw`INSERT INTO "LeadChannel" ("leadId","channel","certainty") VALUES (${oldT.id}, 'Прямий / невідомо', 'unknown')`;

  const all = () => db.lead.findMany({ select: { id: true, createdAt: true, source: true, sourceDetail: true, customFields: true }, orderBy: { name: "asc" } });
  const before = await all();
  const from = "2026-11-01", to = "2026-12-17";
  const { FALLBACK_FX: fx } = await import("@/lib/currency");
  const ctxBefore = await ctxReport(from, to, { fx });
  const fbBefore = await fbReport(from, to, { fx });

  await S.refreshLeadChannels(now);

  // «Джерело» untouched (src_auto leads included), reports and CPL identical
  assert.deepEqual(await all(), before);
  assert.deepEqual(await ctxReport(from, to, { fx }), ctxBefore);
  assert.deepEqual(await fbReport(from, to, { fx }), fbBefore);

  const ch = await S.channelsFor(await all(), now);
  const v = (id: string) => [ch[id].channel, ch[id].certainty, ch[id].mismatch];
  assert.deepEqual(v(dato.id), ["Meta (Таргет)", "source", null]);
  assert.deepEqual(v(partner.id), ["Партнерка", "source", null]);
  assert.deepEqual(v(fb.id), ["Meta (Таргет)", "labels", "Контекст"]);
  assert.deepEqual(v(none.id), ["Прямий / невідомо", "unknown", null]);
  assert.deepEqual([ch[ctx.id].channel, ch[ctx.id].campaignType, ch[ctx.id].certainty], ["Google Ads", "тип невідомий", "source"]);
  assert.deepEqual(v(oldT.id), ["Meta (Таргет)", "source", null]); // the stored «Невідомо» is read with the source

  // filter «Канал» by the same rules
  const ids = async (c: string[], t: string[] = []) => new Set(await S.idsByChannel(c, t));
  const meta = await ids(["Meta (Таргет)"]);
  assert.deepEqual([meta.has(dato.id), meta.has(fb.id), meta.has(oldT.id), meta.has(ctx.id), meta.has(none.id)], [true, true, true, false, false]);
  assert.deepEqual([...(await ids(["Партнерка"]))], [partner.id]);
  assert.deepEqual([...(await ids(["Прямий / невідомо"]))], [none.id]);
  const gTypeUnknown = await ids(["Google Ads"], ["тип невідомий"]);
  assert.deepEqual([gTypeUnknown.has(ctx.id), gTypeUnknown.has(fb.id)], [true, false]);
  assert.equal((await ids(["Google Ads"], ["Search"])).size, 0);

  // a manager's choice wins over the source and has no mismatch mark
  await S.setManualChannel(dato.id, "Органіка / реферал", undefined, "test");
  const m = (await S.channelsFor(await db.lead.findMany({ where: { id: dato.id } }), now))[dato.id];
  assert.deepEqual([m.channel, m.certainty, m.manual, m.mismatch], ["Органіка / реферал", "manual", true, null]);
});
