// Context analytics A · B · C on a LOCAL throwaway database (no Google API calls).
// Opt-in: TEST_DB=1 npm test. Refuses non-local hosts — use a throwaway Postgres. Deletes what it creates.
// Part C: runLeadAttribution looks at every site lead in the database; the assertions count only the leads this test made (by id).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "fs";

const url = process.env.DATABASE_URL ?? "";
const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
const on = process.env.TEST_DB === "1" && local;
const skip = on ? false : "set TEST_DB=1 with a local DATABASE_URL";
const K = "Europe/Kyiv";

after(async () => {
  if (!on) return;
  const { db } = await import("@/lib/db");
  await db.$disconnect();
});

test("lazy schema: ensureContextSchema twice, all 7 tables there", { skip }, async () => {
  const { db } = await import("@/lib/db");
  const { ensureContextSchema } = await import("@/lib/contextSchema");
  await ensureContextSchema();
  await ensureContextSchema();
  const t = await db.$queryRaw<{ table_name: string }[]>`
    SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'
      AND table_name IN ('Ga4LeadEvent','Ga4LeadSyncLog','GAdsDaily','GAdsSearchTerm','GAdsChange','GAdsAudit','LeadAttribution')`;
  assert.equal(t.length, 7);
});

test("A: GA4 fixture rows → Ga4LeadEvent, rerun idempotent", { skip }, async () => {
  const { db } = await import("@/lib/db");
  const { toLeadRows, LEAD_FIELDS } = await import("@/lib/ga4Leads");
  const fx = JSON.parse(readFileSync("tests/fixtures/ga4-lead-events.json", "utf8")) as { rows: { dims: string[]; mets: number[] }[] };
  const { rows } = toLeadRows(fx.rows, LEAD_FIELDS, K);
  const data = rows.map((r) => ({ ...r, key: `test-a-${r.key}`, day: new Date(`${r.day}T00:00:00Z`) }));
  try {
    await db.ga4LeadEvent.createMany({ data, skipDuplicates: true });
    await db.ga4LeadEvent.createMany({ data, skipDuplicates: true });
    const got = await db.ga4LeadEvent.findMany({ where: { key: { startsWith: "test-a-" } } });
    assert.equal(got.length, data.length);
    assert.equal(got.reduce((s, r) => s + r.count, 0), data.reduce((s, r) => s + r.count, 0));
    await db.ga4LeadSyncLog.create({ data: { from: data[0].day, to: data[0].day, rows: data.length, dimsUsed: ["dhm"], dropped: {}, skippedDays: [], error: "test-a" } });
    assert.equal(await db.ga4LeadSyncLog.count({ where: { error: "test-a" } }), 1);
  } finally {
    await db.ga4LeadEvent.deleteMany({ where: { key: { startsWith: "test-a-" } } });
    await db.ga4LeadSyncLog.deleteMany({ where: { error: "test-a" } });
  }
});

test("B: «Google → CRM» fixture → GAdsDaily, days replaced, rerun identical", { skip }, async () => {
  const { db } = await import("@/lib/db");
  const { parseGoogleDaily } = await import("@/lib/gadsFeed");
  const { writeGAdsDaily } = await import("@/lib/gadsFeedServer");
  const fx = JSON.parse(readFileSync("tests/fixtures/google-sheets.json", "utf8")) as Record<string, unknown[][]>;
  const p = parseGoogleDaily(fx.daily, "2026-12-11");
  assert.ok(p.rows.length > 0);
  const days = [...new Set(p.rows.map((r) => r.date))].map((d) => new Date(`${d}T00:00:00Z`));
  assert.equal(await db.gAdsDaily.count({ where: { date: { in: days } } }), 0, "fixture days must be free in the test DB");
  try {
    const rate = async () => 42; // no NBU call
    const a = await writeGAdsDaily(p.rows, rate);
    const b = await writeGAdsDaily(p.rows, rate);
    assert.deepEqual(a, b);
    const got = await db.gAdsDaily.findMany({ where: { date: { in: days } } });
    assert.equal(got.length, a.saved);
    for (const r of got) assert.equal(Number(r.spendUah), Math.round(Number(r.spend) * Number(r.rate) * 100) / 100);
  } finally {
    await db.gAdsDaily.deleteMany({ where: { date: { in: days } } });
  }
});

test("C: runLeadAttribution — levels 3/2/1/0, no downgrade, Lead untouched, cascade", { skip }, async () => {
  const { db } = await import("@/lib/db");
  const { runLeadAttribution } = await import("@/lib/leadAttributionServer");

  const NOW = new Date("2026-12-11T12:00:00Z");
  const NOW2 = new Date(NOW.getTime() + 60_000); // the second run — its checkedAt tells which of OUR leads it rechecked
  const ids: string[] = [];
  const keys: string[] = [];
  const mk = async (name: string, createdAt: string, source: string, cf: Record<string, string> = {}) => {
    const l = await db.lead.create({ data: { name, source, createdAt: new Date(createdAt), customFields: cf } });
    ids.push(l.id);
    return l.id;
  };
  const ev = async (key: string, dhm: string, siteLeadId = "") => {
    keys.push(key);
    const y = dhm.slice(0, 4), m = dhm.slice(4, 6), d = dhm.slice(6, 8);
    const { parseDhm } = await import("@/lib/ga4Leads");
    await db.ga4LeadEvent.create({ data: {
      key, dhm, day: new Date(`${y}-${m}-${d}T00:00:00Z`), minuteAt: parseDhm(dhm, K)!.at, siteLeadId, count: 1,
      sourceMedium: "google / cpc", campaign: "Сайти", adsCampaignType: "Search", landingPage: "/", device: "mobile", city: "Kyiv", dims: [],
    } });
  };
  try {
    const l3 = await mk("t3", "2026-12-10T08:00:00Z", "Контекст", { site_lead_id: "TS-1" });
    const l2 = await mk("t2", "2026-12-10T09:00:00Z", "Сайт", { gclid: "G" });
    const l1 = await mk("t1", "2026-12-10T10:00:00Z", "контекст");          // 12:00 Kyiv
    const l0 = await mk("t0", "2026-12-10T11:00:00Z", "Контекст");          // 13:00 Kyiv
    const old = await mk("old", "2026-11-01T10:00:00Z", "Контекст");        // no GA4 event, no row yet → checked once
    const fb = await mk("fb", "2026-12-10T10:00:00Z", "Таргет");            // not a site lead
    await ev("tc-3", "202612101500", "TS-1");                               // far from l3's moment — still exact
    await ev("tc-1", "202612101201");
    await ev("tc-0a", "202612101259"); await ev("tc-0b", "202612101301");
    const before = await db.lead.findMany({ where: { id: { in: ids } }, orderBy: { id: "asc" } });

    // only our leads count: other site leads in the database may be checked by the same run
    const checkedOurs = (at: Date) => db.leadAttribution.count({ where: { leadId: { in: ids }, checkedAt: at } });
    const r1 = await runLeadAttribution(K, NOW);
    assert.ok(r1.checked >= 5);
    assert.equal(await checkedOurs(NOW), 5);
    const level = async () => Object.fromEntries((await db.leadAttribution.findMany({ where: { leadId: { in: ids } } })).map((a) => [a.leadId, [a.level, a.method, a.ga4Key]]));
    assert.deepEqual(await level(), {
      [l3]: [3, "site_lead_id", "tc-3"], [l2]: [2, "gclid", null], [l1]: [1, "time", "tc-1"], [l0]: [0, "ambiguous", null], [old]: [0, "none", null],
    });
    assert.equal(await db.leadAttribution.count({ where: { leadId: fb } }), 0);

    // a second event in l1's window → fresh result is ambiguous, the stored level 1 stays; l3 and «old» are not rechecked
    await ev("tc-1b", "202612101159");
    await runLeadAttribution(K, NOW2);
    assert.equal(await checkedOurs(NOW2), 3); // l2, l1, l0 (younger than 5 days, below level 3)
    assert.deepEqual((await level())[l1], [1, "time", "tc-1"]);

    // Lead rows are byte-for-byte the same
    assert.deepEqual(await db.lead.findMany({ where: { id: { in: ids } }, orderBy: { id: "asc" } }), before);

    // deleting a lead removes its row (ON DELETE CASCADE)
    await db.lead.delete({ where: { id: l1 } });
    ids.splice(ids.indexOf(l1), 1);
    assert.equal(await db.leadAttribution.count({ where: { leadId: l1 } }), 0);
  } finally {
    await db.leadAttribution.deleteMany({ where: { leadId: { in: ids } } });
    await db.lead.deleteMany({ where: { id: { in: ids } } });
    await db.ga4LeadEvent.deleteMany({ where: { key: { in: keys } } });
  }
});
