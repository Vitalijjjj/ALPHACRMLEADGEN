// Block 1 (night 17.12) on a LOCAL throwaway database (docker postgres, name ends with _test; TRUNCATEs it). Opt-in: TEST_DB=1.
// Opening the card of a recent site lead matches it with GA4 (stored events only) — the SAME result as the full run after a sync,
// so LeadAttribution / LeadChannel / the «Ліди за каналами» report stay identical; old, non-site and «Точно» leads are not re-run.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "crypto";

const url = process.env.DATABASE_URL ?? "";
const on = process.env.TEST_DB === "1" && /@(localhost|127\.0\.0\.1)[:/][^/]*\/[\w]+_test$/.test(url);
const skip = on ? false : "set TEST_DB=1 with a local DATABASE_URL of a database whose name ends with _test";
after(async () => { if (on) { const { db } = await import("@/lib/db"); await db.$disconnect(); } });

test("card opening = the same GA4 match as the sync; reports before = after", { skip }, async () => {
  const { db, ensureSchema } = await import("@/lib/db");
  const { ensureChannelTables, refreshLeadChannels } = await import("@/lib/leadChannelServer");
  const { runLeadAttribution } = await import("@/lib/leadAttributionServer");
  const { recheckLead, originFacts } = await import("@/lib/leadOriginServer");
  const { channelReport } = await import("@/lib/leadChannel");
  await ensureSchema();
  await ensureChannelTables();
  await db.$executeRawUnsafe(`TRUNCATE "Lead", "Setting", "Ga4LeadEvent", "LeadAttribution", "GAdsDaily" CASCADE`);
  const now = new Date(); // recheck uses the real clock: leads are made relative to it
  const ago = (h: number) => new Date(now.getTime() - h * 3_600_000);
  const kyivDhm = (d: Date) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Kyiv", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false })
    .format(d).replace(/\D/g, "");
  const minute = (d: Date) => new Date(Math.floor(d.getTime() / 60_000) * 60_000);
  const mk = (name: string, createdAt: Date, customFields: object, source = "Контекст") =>
    db.lead.create({ data: { name, status: "NEW_LEAD", tags: [], usedServices: [], source, createdAt, customFields } });
  const ev = (d: Date, o: Record<string, unknown> = {}) => db.ga4LeadEvent.create({ data: {
    key: createHash("sha1").update(JSON.stringify([d.toISOString(), o])).digest("hex"), day: new Date(d.toISOString().slice(0, 10)), minuteAt: minute(d), dhm: kyivDhm(d),
    sourceMedium: "google / cpc", campaign: "Search UA", adsCampaignType: "Search", landingPage: "/", pagePath: "/contacts", device: "mobile", city: "Kyiv", count: 1, ...o } });

  const leads = {
    exact: await mk("exact", ago(30), { site_lead_id: "s-1" }),
    time: await mk("time", ago(28), {}, "Сайт"),
    gclid: await mk("gclid", ago(26), { gclid: "Cj0" }),
    none: await mk("none", ago(24), {}, "Прямий"),
    old: await mk("old", ago(24 * 9), {}, "Контекст"), // older than 5 days
    fb: await mk("fb", ago(20), { meta_lead_id: "m1" }, "Таргет"), // not a site lead
  };
  await ev(ago(30), { siteLeadId: "s-1", pagePath: "/thanks" });
  await ev(new Date(ago(28).getTime() + 40_000), { device: "desktop", city: "Lviv" });
  await ev(ago(24 * 9)); // would match «old» — but it is not looked at on opening

  // A) every lead opened in the card
  const ran: Record<string, boolean> = {};
  for (const [k, l] of Object.entries(leads)) ran[k] = await recheckLead({ ...l, submittedAt: null }, now);
  assert.deepEqual(ran, { exact: true, time: true, gclid: true, none: true, old: false, fb: false });
  assert.equal(await recheckLead({ ...leads.exact, submittedAt: null }, now), false, "«Точно» is not re-run");
  const snap = async () => (await db.leadAttribution.findMany({ orderBy: { leadId: "asc" } })).map(({ matchedAt, checkedAt, ...r }) => (void matchedAt, void checkedAt, r));
  const viaCard = await snap();
  const chViaCard = (await db.leadChannel.findMany({ orderBy: { leadId: "asc" } })).map(({ computedAt, ...c }) => (void computedAt, c));
  assert.equal(viaCard.find((a) => a.leadId === leads.exact.id)?.level, 3);
  assert.equal(viaCard.find((a) => a.leadId === leads.time.id)?.method, "time");
  const f = await originFacts(leads.exact.id);
  assert.equal(f.eventPage, "/thanks");

  // B) the same leads through the regular sync step (all at once, as after a GA4 sync)
  await db.$executeRawUnsafe(`TRUNCATE "LeadAttribution", "LeadChannel"`);
  await runLeadAttribution("Europe/Kyiv", now);
  await refreshLeadChannels(now);
  const viaSync = (await snap()).filter((a) => viaCard.some((c) => c.leadId === a.leadId));
  assert.deepEqual(viaSync, viaCard);
  const chViaSync = (await db.leadChannel.findMany({ where: { leadId: { in: chViaCard.map((c) => c.leadId) } }, orderBy: { leadId: "asc" } })).map(({ computedAt, ...c }) => (void computedAt, c));
  assert.deepEqual(chViaSync, chViaCard);

  // C) the «Ліди за каналами» report on the same rows: identical
  const items = (rows: typeof chViaCard) => rows.map((c) => ({ createdAt: Object.values(leads).find((l) => l.id === c.leadId)!.createdAt, won: false, channel: c.channel, campaignType: c.campaignType, certainty: c.certainty }));
  assert.deepEqual(channelReport(items(chViaSync), "week"), channelReport(items(chViaCard), "week"));
});
