// «Органіка» / «Прямий» on a LOCAL throwaway database: the webhook stores them as they are, they are site leads,
// and the Google Ads / Таргет reports are IDENTICAL before and after they appear (old data unchanged).
// Opt-in: TEST_DB=1 npm test. Refuses non-local hosts. Deletes what it creates.
import { test, after } from "node:test";
import assert from "node:assert/strict";

const url = process.env.DATABASE_URL ?? "";
const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
const on = process.env.TEST_DB === "1" && local;
const skip = on ? false : "set TEST_DB=1 with a local DATABASE_URL";

test("«Органіка» / «Прямий»: stored as is, site leads, Google Ads and Таргет reports unchanged", { skip }, async () => {
  const { db } = await import("@/lib/db");
  const { intakeLead, parseIntake } = await import("@/lib/leadIntakeServer");
  const { ctxReport } = await import("@/lib/adsContextServer");
  const { paidReport } = await import("@/lib/paidTrafficServer");
  const { fbReport } = await import("@/lib/adsFeedServer");
  const { SITE_LEAD_SOURCES } = await import("@/lib/site");
  const { kyivToday } = await import("@/lib/site");
  const { addDays } = await import("@/lib/seo");
  const tag = `ss${Date.now()}`;
  const ids: string[] = [];
  after(async () => {
    await db.activity.deleteMany({ where: { leadId: { in: ids } } }).catch(() => null);
    await db.task.deleteMany({ where: { leadId: { in: ids } } }).catch(() => null);
    await db.lead.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
  });
  const today = kyivToday();
  const from = addDays(today, -30), to = today;
  const send = async (source: string, n: number) => {
    const r = await intakeLead(parseIntake({ notify: "0", name: `${tag}-${source}-${n}`, phone: `+38093${String(Date.now() % 1e6).padStart(6, "0")}${n}`, source, site_lead_id: `${tag}-${source}-${n}` }), "webhook");
    assert.ok(r.ok && r.created, `${source} #${n} created`);
    ids.push(r.id);
    return r.id;
  };
  const snapshot = async () => JSON.parse(JSON.stringify({
    ctx: await ctxReport(from, to),
    ctxPaid: await paidReport("Контекст", from, to),
    targetPaid: await paidReport("Таргет", from, to),
    fb: (({ total, campaigns, ads, burn }) => ({ total, campaigns, ads, burn }))(await fbReport(from, to)),
  }));

  // old data: «Контекст», «Сайт» (old name), «Таргет»
  await send("Контекст", 1); await send("Контекст", 2); await send("Сайт", 3); await send("Таргет", 4);
  const before = await snapshot();
  assert.equal(before.ctx.total.leads >= 3, true);

  // the new free channels arrive through the webhook
  const org = await send("Органіка", 5), dir = await send("Прямий", 6); await send("Органіка", 7);
  const stored = await db.lead.findMany({ where: { id: { in: ids } }, select: { source: true } });
  assert.deepEqual(stored.map((l) => l.source).sort(), ["Контекст", "Контекст", "Органіка", "Органіка", "Прямий", "Сайт", "Таргет"]);

  // Google Ads and Таргет reports are exactly as before
  assert.deepEqual(await snapshot(), before);

  // …and the site's leads now include the free channels (what the site report / GA4 matching read)
  const site = await db.lead.count({ where: { id: { in: ids }, source: { in: SITE_LEAD_SOURCES, mode: "insensitive" } } });
  assert.equal(site, 6); // Контекст ×2, Сайт, Органіка ×2, Прямий — not Таргет
  assert.ok(org && dir);
});
