// Lead duplicates on a LOCAL throwaway database (docker postgres, db name must end with _test; the tests TRUNCATE it).
// Opt-in: TEST_DB=1 DATABASE_URL=postgresql://…@localhost:…/<name>_test npm test.  Telegram is captured (fetch replaced) — nothing leaves the machine.
//  · switch OFF  → the webhook behaves EXACTLY as before: the same fixed series of requests gives the recorded outcome of the old code;
//  · switch ON   → recognition by phone / e-mail without a day limit, repeat inquiry, new linked lead after «Виграш» / «Програш»,
//                  idempotency, the same-funnel rule, the fallback on failure, no double lead under concurrency.
import { test, mock, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "fs";
import { runIntakeScenario } from "./helpers/intakeScenario";

const url = process.env.DATABASE_URL ?? "";
const on = process.env.TEST_DB === "1" && /@(localhost|127\.0\.0\.1)[:/][^/]*\/[\w]+_test$/.test(url);
const skip = on ? false : "set TEST_DB=1 with a local DATABASE_URL of a database whose name ends with _test";

after(async () => { if (on) { const { db } = await import("@/lib/db"); await db.$disconnect(); } });

async function env() {
  const { db } = await import("@/lib/db");
  const { intakeLead, parseIntake } = await import("@/lib/leadIntakeServer");
  const reset = async (enabled?: unknown) => {
    await db.$executeRawUnsafe(`TRUNCATE "Lead", "Setting", "Task", "Activity" CASCADE`);
    if (enabled !== undefined) await db.setting.create({ data: { key: "leadDuplicates", value: { enabled } } });
  };
  const sent: string[] = [];
  process.env.TELEGRAM_BOT_TOKEN = "test-token"; process.env.TELEGRAM_CHAT_ID = "1";
  const f = mock.method(globalThis, "fetch", (async (_u: unknown, init: { body: string }) => { sent.push(JSON.parse(init.body).text); return new Response("{}", { status: 200 }); }) as typeof fetch);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const go = (body: Record<string, unknown>) => intakeLead(parseIntake(body), "webhook") as Promise<any>;
  const dropNew = () => db.$executeRawUnsafe(`DROP TABLE IF EXISTS "InquiryAttribution", "LeadInquiry", "LeadRelation", "LeadDupLog" CASCADE`);
  const tables = async () => (await db.$queryRaw<{ t: string }[]>`
    SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('LeadInquiry','InquiryAttribution','LeadRelation','LeadDupLog')`).map((r) => r.t).sort();
  return { db, go, reset, sent, tables, dropNew, restore: () => f.mock.restore(), intakeLead, parseIntake };
}
const old = (d: number) => new Date(Date.now() - d * 86_400_000);

test("switch OFF (no setting): the webhook behaves exactly as the old code — recorded series of requests, Telegram texts, stored fields", { skip }, async () => {
  const e = await env();
  try {
    await e.dropNew(); // like production before the switch is ever on: the new tables do not exist
    await e.reset();
    const steps = await runIntakeScenario(e.db as never, e.intakeLead as never, e.parseIntake as never);
    const golden = JSON.parse(readFileSync("tests/fixtures/intake-switch-off-golden.json", "utf8"));
    // night-1217 «картка простіше»: intake marks the source as auto-set (customFields.src_auto) — the one deliberate difference from the old code
    const stripSrcAuto = (x: unknown): unknown => JSON.parse(JSON.stringify(x), (k, v) => (k === "cfKeys" && Array.isArray(v) ? v.filter((c) => c !== "src_auto") : v));
    assert.deepEqual(stripSrcAuto(steps), golden);
    assert.deepEqual(await e.tables(), [], "with the switch off none of the new tables is created or touched");
  } finally { e.restore(); }
});

test("switch OFF in every other form ({enabled:false}, {enabled:\"true\"}, junk): same as no setting", { skip }, async () => {
  const e = await env();
  try {
    await e.dropNew();
    for (const v of [false, "true", 1, null]) {
      await e.reset(v);
      const first = await e.go({ name: "А", phone: "0990000001", source: "Таргет" });
      const old40 = await e.go({ name: "А", phone: "+380990000001", source: "Таргет" });
      assert.ok(first.ok && first.created && old40.ok && !old40.created && old40.reason === "phone", `enabled=${JSON.stringify(v)}`);
      await e.db.lead.update({ where: { id: first.id }, data: { createdAt: old(40) } });
      const third = await e.go({ name: "А", phone: "0990000001", source: "Таргет" });
      assert.ok(third.ok && third.created, "the old 30-day limit still applies");
      assert.deepEqual(await e.tables(), []);
    }
  } finally { e.restore(); }
});

test("switch ON: a first request is a new lead with an «initial» inquiry; the tables are created lazily", { skip }, async () => {
  const e = await env();
  try {
    await e.reset(true);
    await e.db.$executeRawUnsafe(`DROP TABLE IF EXISTS "InquiryAttribution", "LeadInquiry", "LeadRelation", "LeadDupLog" CASCADE`);
    const r = await e.go({ name: "Нікіта", phone: "0990000001", source: "Таргет", utm_campaign: "К1", meta_lead_id: "111111111111" });
    assert.ok(r.ok && r.created && !("linkedTo" in r));
    assert.deepEqual(await e.tables(), ["InquiryAttribution", "LeadDupLog", "LeadInquiry", "LeadRelation"]);
    const inq = await e.db.leadInquiry.findMany({ where: { leadId: r.id } });
    assert.deepEqual(inq.map((i) => [i.kind, i.source, i.metaLeadId]), [["initial", "Таргет", "111111111111"]]);
    assert.match(e.sent.at(-1)!, /^<b>Новий лід #\d+<\/b> · Таргет · К1/);
  } finally { e.restore(); }
});

test("switch ON: the same phone MONTHS later (any format) is a repeat inquiry on the open lead — no new row, stage unchanged, lifted by lastInquiry, Telegram says «Повторна заявка до ліда #N»", { skip }, async () => {
  const e = await env();
  try {
    await e.reset(true);
    const first = await e.go({ name: "Нікіта", phone: "0990000001", source: "Таргет" });
    assert.ok(first.ok && first.created);
    await e.db.lead.update({ where: { id: first.id }, data: { createdAt: old(400), status: "QUALIFICATION" } });
    e.sent.length = 0;
    const r = await e.go({ name: "Нікіта", phone: "+38 (099) 000-00-01", source: "Контекст", gclid: "GCL-1", utm_source: "google", site_lead_id: "S-9", budget: "600€" });
    assert.ok(r.ok && !r.created && r.id === first.id && r.reason === "phone" && r.repeat === true);
    assert.equal(await e.db.lead.count(), 1);
    const lead = await e.db.lead.findUnique({ where: { id: first.id } });
    assert.equal(lead!.status, "QUALIFICATION", "the stage is not touched");
    const inq = await e.db.leadInquiry.findMany({ where: { leadId: first.id }, orderBy: { at: "asc" } });
    assert.deepEqual(inq.map((i) => i.kind), ["initial", "repeat"]);
    const rep = inq[1];
    assert.equal(rep.source, "Контекст"); assert.equal(rep.siteLeadId, "S-9");
    assert.equal((rep.tech as Record<string, string>).gclid, "GCL-1");
    assert.match(rep.text, /Бюджет|600/);
    const note = await e.db.activity.findFirst({ where: { leadId: first.id, type: "NOTE" }, orderBy: { createdAt: "desc" } });
    assert.match(note!.content, /^Повторна заявка \d\d\.\d\d\.\d{4} \d\d:\d\d \(Контекст\)/);
    assert.match(e.sent.at(-1)!, /^<b>Повторна заявка до ліда #\d+<\/b> · Контекст/);
    assert.ok(!e.sent.some((t) => t.includes("Новий лід")));
  } finally { e.restore(); }
});

test("switch ON: e-mail alone is a duplicate (case-insensitive), without a phone on either side", { skip }, async () => {
  const e = await env();
  try {
    await e.reset(true);
    const a = await e.go({ name: "Б", email: "Test3@Example.com", source: "Контекст" });
    const b = await e.go({ name: "Б", email: "test3@example.COM", source: "Контекст" });
    assert.ok(a.ok && a.created && b.ok && !b.created && b.reason === "email" && b.id === a.id);
    assert.equal(await e.db.lead.count(), 1);
  } finally { e.restore(); }
});

test("switch ON: after «Виграш» → a NEW lead linked as repeat_sale (the old lead stays won); after «Програш» → after_loss (never reopened)", { skip }, async () => {
  const e = await env();
  try {
    for (const [status, kind] of [["WON", "repeat_sale"], ["LOST", "after_loss"]] as const) {
      await e.reset(true);
      const first = await e.go({ name: "В", phone: "0501112233", source: "Таргет" });
      assert.ok(first.ok);
      await e.db.lead.update({ where: { id: first.id }, data: { status } });
      e.sent.length = 0;
      const r = await e.go({ name: "В", phone: "+380501112233", source: "Контекст" });
      assert.ok(r.ok && r.created && r.id !== first.id, status);
      assert.equal((r as { linkedTo?: number }).linkedTo, (await e.db.lead.findUnique({ where: { id: first.id } }))!.number);
      assert.equal(await e.db.lead.count(), 2);
      assert.equal((await e.db.lead.findUnique({ where: { id: first.id } }))!.status, status, "the old lead is not reopened");
      assert.equal((await e.db.lead.findUnique({ where: { id: r.id } }))!.status, "NEW_LEAD");
      const rel = await e.db.leadRelation.findMany();
      assert.deepEqual(rel.map((x) => [x.leadId, x.mainId, x.kind, x.by]), [[r.id, first.id, kind, "auto"]]);
      // the existing «Пов'язані угоди» (both sides) sees it
      assert.deepEqual((await e.db.lead.findUnique({ where: { id: r.id } }))!.links, [first.id]);
      assert.deepEqual((await e.db.lead.findUnique({ where: { id: first.id } }))!.links, [r.id]);
      assert.match(e.sent.at(-1)!, /^<b>Новий лід #\d+<\/b> · Контекст\nПовторний клієнт — пов'язано з #\d+/);
    }
  } finally { e.restore(); }
});

test("switch ON: only the SAME funnel — a lead of another funnel («Операційка») with this phone is never touched or linked", { skip }, async () => {
  const e = await env();
  try {
    await e.reset(true);
    const ops = await e.db.lead.create({ data: { name: "Проєкт", phone: "0671112233", source: "Таргет", status: "NEW_PROJECT", funnelId: "f_ufr8aajmd", tags: [], usedServices: [], customFields: {} } });
    const r = await e.go({ name: "Той самий", phone: "067 111 22 33", source: "Контекст" });
    assert.ok(r.ok && r.created && r.id !== ops.id);
    assert.equal(await e.db.leadRelation.count(), 0);
    assert.deepEqual((await e.db.lead.findUnique({ where: { id: ops.id } }))!.links, []);
    assert.equal(await e.db.activity.count({ where: { leadId: ops.id } }), 0);
  } finally { e.restore(); }
});

test("switch ON: the same site / Facebook request again is the same request — also when it was a REPEAT inquiry (idempotent)", { skip }, async () => {
  const e = await env();
  try {
    await e.reset(true);
    const first = await e.go({ name: "Г", phone: "0931112233", source: "Контекст", site_lead_id: "S-1" });
    const again = await e.go({ name: "Г", phone: "0931112233", source: "Контекст", site_lead_id: "S-1" });
    assert.ok(first.ok && again.ok && !again.created && again.reason === "site" && again.id === first.id);
    const rep1 = await e.go({ name: "Г", phone: "0931112233", source: "Контекст", site_lead_id: "S-2" });
    const rep2 = await e.go({ name: "Г", phone: "0931112233", source: "Контекст", site_lead_id: "S-2" });
    assert.ok(rep1.ok && rep1.reason === "phone" && rep2.ok && rep2.reason === "site", `${JSON.stringify([rep1, rep2])}`);
    assert.equal(await e.db.leadInquiry.count(), 2); // initial S-1 + ONE repeat S-2
    assert.equal(await e.db.activity.count({ where: { type: "NOTE" } }), 1);
    await e.db.lead.update({ where: { id: first.id }, data: { createdAt: old(10) } }); // not «this very request typed by hand» any more
    const fb1 = await e.go({ name: "Г", phone: "0931112233", source: "Таргет", meta_lead_id: "222222222222" });
    const fb2 = await e.go({ name: "Г", phone: "0931112233", source: "Таргет", meta_lead_id: "222222222222" });
    assert.ok(fb1.ok && fb1.reason === "phone" && fb2.ok && fb2.reason === "meta");
    assert.equal(await e.db.leadInquiry.count(), 3);
  } finally { e.restore(); }
});

test("switch ON: a hand-typed lead completed by its Facebook request (within 2 days) is NOT a repeat — as before", { skip }, async () => {
  const e = await env();
  try {
    await e.reset(true);
    const hand = await e.db.lead.create({ data: { name: "Вручну", phone: "0671112233", source: "Таргет", status: "NEW_LEAD", tags: [], usedServices: [], customFields: {} } });
    const r = await e.go({ name: "Вручну", phone: "0671112233", source: "Таргет", meta_lead_id: "333333333333" });
    assert.ok(r.ok && !r.created && r.reason === "meta" && r.id === hand.id);
    assert.equal(await e.db.leadInquiry.count(), 0);
    assert.equal(await e.db.activity.count({ where: { type: "NOTE" } }), 0);
  } finally { e.restore(); }
});

test("switch ON, the duplicate logic FAILS: the request is still stored as an ordinary new lead, the failure is journaled without any personal data", { skip }, async () => {
  const e = await env();
  try {
    await e.reset(true);
    await e.go({ name: "Прогрів", phone: "0501110000", source: "Контекст" }); // makes sure the new tables exist
    // a real database error whose message holds a phone and an e-mail: the insert of the inquiry fails inside the transaction
    await e.db.$executeRawUnsafe(`CREATE OR REPLACE FUNCTION dup_test_fail() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'boom phone +380990000001 email test1@example.com'; END $$ LANGUAGE plpgsql`);
    await e.db.$executeRawUnsafe(`CREATE TRIGGER dup_test_fail BEFORE INSERT ON "LeadInquiry" FOR EACH ROW EXECUTE FUNCTION dup_test_fail()`);
    let r;
    try { r = await e.go({ name: "Нікіта", phone: "+380990000001", email: "test1@example.com", source: "Контекст" }); }
    finally { await e.db.$executeRawUnsafe(`DROP TRIGGER IF EXISTS dup_test_fail ON "LeadInquiry"`); }
    assert.ok(r.ok && r.created, "the webhook did not fail");
    assert.equal(await e.db.lead.count(), 2, "the failed transaction left nothing behind; the fallback stored the request as one ordinary new lead");
    assert.equal(await e.db.leadInquiry.count(), 1, "only the warm-up lead has an inquiry");
    const log = await e.db.leadDupLog.findMany();
    assert.equal(log.length, 1);
    assert.equal(log[0].step, "intake");
    assert.ok(!/990000001|test1|@example|\+380/.test(log[0].error), log[0].error);
    assert.match(e.sent.at(-1)!, /^<b>Новий лід #/);
  } finally { e.restore(); }
});

test("switch ON: two identical requests at the same moment make ONE lead and ONE repeat (advisory lock)", { skip }, async () => {
  const e = await env();
  try {
    for (let round = 0; round < 3; round++) {
      await e.reset(true);
      const [a, b] = await Promise.all([
        e.go({ name: "Д", phone: "0971112233", source: "Контекст", site_lead_id: `S-${round}-a` }),
        e.go({ name: "Д", phone: "+380971112233", source: "Контекст", site_lead_id: `S-${round}-b` }),
      ]);
      assert.ok(a.ok && b.ok);
      assert.equal(await e.db.lead.count(), 1, `round ${round}: ${JSON.stringify([a, b])}`);
      assert.deepEqual([a.created, b.created].sort(), [false, true]);
      assert.equal(await e.db.leadInquiry.count(), 2);
    }
  } finally { e.restore(); }
});

test("switch ON: a repeat inquiry adds NO new lead — what the reports count (Lead rows) stays the same", { skip }, async () => {
  const e = await env();
  try {
    await e.reset(true);
    await e.go({ name: "Е", phone: "0991112233", source: "Контекст", site_lead_id: "S-r1" });
    const before = await e.db.lead.count({ where: { source: "Контекст" } });
    await e.go({ name: "Е", phone: "0991112233", source: "Контекст", site_lead_id: "S-r2" });
    await e.go({ name: "Е", phone: "0991112233", source: "Контекст", site_lead_id: "S-r3" });
    assert.equal(await e.db.lead.count({ where: { source: "Контекст" } }), before);
    assert.equal(await e.db.leadInquiry.count({ where: { kind: "repeat" } }), 2);
  } finally { e.restore(); }
});

test("switch ON: the card's chronology — an OLD lead (no inquiry rows) gets its first inquiry rebuilt, the repeats follow in time order; the list meta has last / count", { skip }, async () => {
  const e = await env();
  try {
    await e.reset(true);
    const { inquiriesOf, inquiryMeta } = await import("@/lib/duplicatesQueries");
    // a lead that was created BEFORE the switch (no LeadInquiry row)
    const oldLead = await e.db.lead.create({ data: { name: "Давній", phone: "0931110000", source: "Таргет", sourceDetail: "Кампанія", comment: "Хочу лендінг", status: "QUALIFICATION", tags: [], usedServices: [], customFields: { site_lead_id: "S-old", gclid: "G-old" }, createdAt: old(120) } });
    await e.go({ name: "Давній", phone: "093 111 00 00", source: "Контекст", site_lead_id: "S-new1", gclid: "G1" });
    await e.go({ name: "Давній", phone: "+380931110000", source: "Таргет", meta_lead_id: "444444444444" });
    const list = await inquiriesOf({ id: oldLead.id, createdAt: oldLead.createdAt, source: oldLead.source, sourceDetail: oldLead.sourceDetail, comment: oldLead.comment, customFields: oldLead.customFields });
    assert.deepEqual(list.map((i) => [i.kind, i.synthesized ?? false]), [["initial", true], ["repeat", false], ["repeat", false]]);
    assert.equal(list[0].tech.gclid, "G-old"); assert.equal(list[0].siteLeadId, "S-old"); assert.equal(list[0].text, "Хочу лендінг");
    assert.deepEqual(list.slice(1).map((i) => i.source), ["Контекст", "Таргет"]);
    const meta = (await inquiryMeta([oldLead.id]))[oldLead.id];
    assert.equal(meta.repeats, 2);
    assert.equal(new Date(meta.lastInquiryAt!).getTime(), new Date(list[2].at).getTime());
  } finally { e.restore(); }
});
