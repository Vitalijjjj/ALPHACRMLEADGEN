// «Звідки лід» on a LOCAL throwaway database (docker postgres, name ends with _test; TRUNCATEs it). Opt-in: TEST_DB=1.
// recompute: GA4 > campaignid/GAdsDaily > gclid > fbclid > utm/referrer > nothing; only leads of the last 5 days + those without a row;
// a manager's choice survives every recount; back to automatic; the list filter; the report.
import { test, after } from "node:test";
import assert from "node:assert/strict";

const url = process.env.DATABASE_URL ?? "";
const on = process.env.TEST_DB === "1" && /@(localhost|127\.0\.0\.1)[:/][^/]*\/[\w]+_test$/.test(url);
const skip = on ? false : "set TEST_DB=1 with a local DATABASE_URL of a database whose name ends with _test";
after(async () => { if (on) { const { db } = await import("@/lib/db"); await db.$disconnect(); } });

test("lead channels: refresh, manual override kept, filter, report", { skip }, async () => {
  const { db } = await import("@/lib/db");
  const S = await import("@/lib/leadChannelServer");
  await S.ensureChannelTables();
  await db.$executeRawUnsafe(`TRUNCATE "Lead", "Setting", "Task", "Activity", "GAdsDaily" CASCADE`);
  const now = new Date("2026-12-15T12:00:00Z");
  const mk = (n: string, createdAt: string, customFields: object, source = "Контекст", status = "NEW_LEAD") =>
    db.lead.create({ data: { name: n, status, tags: [], usedServices: [], source, createdAt: new Date(createdAt), customFields } });
  const ga = await mk("ga", "2026-12-14T10:00:00Z", { site_lead_id: "s1" }, "Контекст", "WON");
  const cid = await mk("cid", "2026-12-14T11:00:00Z", { campaignid: "777", keyword: "сайт" });
  const gcl = await mk("gcl", "2026-12-14T12:00:00Z", { gclid: "g" });
  const fb = await mk("fb", "2026-12-14T13:00:00Z", { meta_lead_id: "m1" }, "Таргет");
  const ref = await mk("ref", "2026-12-14T14:00:00Z", { referrer: "https://www.bing.com/" });
  const none = await mk("none", "2026-12-15T09:00:00Z", { site_lead_id: "s2" });
  const oldNoRow = await mk("old", "2026-10-01T10:00:00Z", { fbclid: "f" }, "Сайт");
  await db.leadAttribution.create({ data: { leadId: ga.id, level: 3, method: "site_lead_id", adsCampaignType: "Demand Gen", campaign: "DG", sourceMedium: "google / cpc", device: "mobile", city: "Lviv" } });
  await db.gAdsDaily.create({ data: { date: new Date("2026-12-14"), campaignId: "777", campaignName: "Search UA", channel: "SEARCH", spend: 1, currency: "UAH", spendUah: 1 } });

  const r1 = await S.refreshLeadChannels(now);
  assert.equal(r1.computed, 7);
  const got = async () => Object.fromEntries((await db.leadChannel.findMany()).map((c) => [c.leadId, c]));
  let c = await got();
  assert.deepEqual([c[ga.id].channel, c[ga.id].campaignType, c[ga.id].certainty, c[ga.id].city], ["Google Ads", "Demand Gen", "exact", "Lviv"]);
  assert.deepEqual([c[cid.id].campaignType, c[cid.id].campaign, c[cid.id].keyword], ["Search", "Search UA", "сайт"]);
  assert.equal(c[gcl.id].campaignType, "тип невідомий");
  assert.equal(c[fb.id].channel, "Meta (Таргет)");
  assert.deepEqual([c[ref.id].channel, c[ref.id].domain], ["Органіка / реферал", "bing.com"]);
  // a fresh site lead with no marks but source «Контекст» → the channel from the source (was «Очікує GA4» before «З джерела»)
  assert.deepEqual([c[none.id].channel, c[none.id].certainty], ["Google Ads", "source"]);
  assert.equal(c[oldNoRow.id].channel, "Meta (Таргет)"); // old, but had no row → filled once

  // manual choice survives a recount, even when GA4 says otherwise
  assert.equal(await S.setManualChannel(gcl.id, "Google Ads", "Video", "owner"), true);
  await db.leadAttribution.create({ data: { leadId: gcl.id, level: 3, method: "site_lead_id", adsCampaignType: "Search", sourceMedium: "google / cpc" } });
  assert.equal(await S.setManualChannel(gcl.id, "Telegram", undefined, "owner"), false);
  const r2 = await S.refreshLeadChannels(now);
  assert.equal(r2.skippedManual, 1);
  c = await got();
  assert.deepEqual([c[gcl.id].campaignType, c[gcl.id].certainty, c[gcl.id].manual, c[gcl.id].manualBy], ["Video", "manual", true, "owner"]);
  // an old lead (> 5 days) with a row is not recounted
  await db.leadChannel.update({ where: { leadId: oldNoRow.id }, data: { campaign: "kept" } });
  await S.refreshLeadChannels(now);
  assert.equal((await got())[oldNoRow.id].campaign, "kept");
  // back to automatic → GA4 now decides
  await S.setManualChannel(gcl.id, "", undefined, "owner");
  c = await got();
  assert.deepEqual([c[gcl.id].campaignType, c[gcl.id].certainty, c[gcl.id].manual], ["Search", "exact", false]);

  // filter
  const { buildFilterWhere } = await import("@/lib/leadFilterServer");
  const ids = async (q: object) => (await db.lead.findMany({ where: { AND: await buildFilterWhere(q as never) }, select: { name: true } })).map((l) => l.name).sort();
  assert.deepEqual(await ids({ multi: { channels: ["Meta (Таргет)"] } }), ["fb", "old"]);
  assert.deepEqual(await ids({ multi: { campaignTypes: ["Search"] } }), ["cid", "gcl"]);

  // channelsFor computes a lead without a row on the fly (not stored)
  const fresh = await mk("fresh", "2026-12-15T11:00:00Z", { utm_source: "instagram" });
  const f = await S.channelsFor([fresh], now);
  assert.equal(f[fresh.id].channel, "Meta (Таргет)");
  assert.equal(await db.leadChannel.count({ where: { leadId: fresh.id } }), 0);

  // deleting a lead deletes its row (FK cascade)
  await db.lead.delete({ where: { id: ref.id } });
  assert.equal(await db.leadChannel.count({ where: { leadId: ref.id } }), 0);
});
