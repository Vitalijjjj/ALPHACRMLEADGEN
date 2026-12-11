// Dedup order of intakeLead on a LOCAL database: site_lead_id → meta_lead_id → phone (30 days).
// Opt-in: TEST_DB=1 npm test. Refuses to run against Neon / any non-local host. Deletes what it creates.
import { test, after } from "node:test";
import assert from "node:assert/strict";

const url = process.env.DATABASE_URL ?? "";
const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
const on = process.env.TEST_DB === "1" && local;

test("intakeLead dedup order (local DB)", { skip: on ? false : "set TEST_DB=1 with a local DATABASE_URL" }, async () => {
  const { db } = await import("@/lib/db");
  const { intakeLead, parseIntake } = await import("@/lib/leadIntakeServer");
  const ids: string[] = [];
  after(async () => {
    await db.task.deleteMany({ where: { leadId: { in: ids } } }).catch(() => null);
    await db.activity.deleteMany({ where: { leadId: { in: ids } } }).catch(() => null);
    await db.lead.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
  });
  const tag = `t${Date.now()}`;
  const go = async (body: Record<string, unknown>) => {
    const r = await intakeLead(parseIntake({ notify: "0", ...body }), "webhook");
    assert.ok(r.ok, JSON.stringify(r));
    if (r.ok && !ids.includes(r.id)) ids.push(r.id);
    return r as Extract<typeof r, { ok: true }>;
  };
  const phoneA = `+38050${String(Date.now()).slice(-7)}`;
  const phoneB = `+38067${String(Date.now() + 1).slice(-7)}`;

  const a = await go({ name: "Site A", phone: phoneA, source: "Контекст", site_lead_id: `${tag}-1`, gclid: "G1", lead_date: "2026-12-10", lead_time: "14:35" });
  assert.equal(a.created, true);
  const la = await db.lead.findUnique({ where: { id: a.id } });
  const cf = la!.customFields as Record<string, string>;
  assert.equal(cf.site_lead_id, `${tag}-1`); assert.equal(cf.lead_date, "2026-12-10"); assert.equal(cf.lead_time, "14:35");
  assert.equal(la!.createdAt.toISOString(), "2026-12-10T12:35:00.000Z");

  // the same site request again, even with another phone → the same lead, nothing new; empty fields filled
  const a2 = await go({ name: "Site A", phone: phoneB, site_lead_id: `${tag}-1`, keyword: "сайт" });
  assert.deepEqual([a2.created, a2.id, (a2 as { reason?: string }).reason], [false, a.id, "site"]);
  assert.equal(((await db.lead.findUnique({ where: { id: a.id } }))!.customFields as Record<string, string>).keyword, "сайт");

  // a Facebook lead (old path) and its retry → «meta», as before
  const f = await go({ name: "FB", phone: phoneB, meta_lead_id: `${tag}-fb` });
  assert.equal(f.created, true);
  const f2 = await go({ name: "FB", phone: phoneB, lead_id: `${tag}-fb` });
  assert.deepEqual([f2.created, f2.id, (f2 as { reason?: string }).reason], [false, f.id, "meta"]);

  // site_lead_id is checked before meta_lead_id
  const s = await go({ name: "Both", site_lead_id: `${tag}-1`, meta_lead_id: `${tag}-fb` });
  assert.deepEqual([s.id, (s as { reason?: string }).reason], [a.id, "site"]);

  // a new site_lead_id with a known phone → the phone rule, as before
  const p = await go({ name: "Site B", phone: phoneA, site_lead_id: `${tag}-2` });
  assert.deepEqual([p.created, p.id, (p as { reason?: string }).reason], [false, a.id, "phone"]);
});
