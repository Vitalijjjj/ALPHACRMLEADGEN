// Block 12 on a LOCAL throwaway database (TRUNCATEs it). Opt-in: TEST_DB=1. Calls the route handlers directly.
import { test, after } from "node:test";
import assert from "node:assert/strict";

const url = process.env.DATABASE_URL ?? "";
const on = process.env.TEST_DB === "1" && /@(localhost|127\.0\.0\.1)[:/][^/]*\/[\w]+_test$/.test(url);
const skip = on ? false : "set TEST_DB=1 with a local DATABASE_URL of a database whose name ends with _test";
after(async () => { if (on) { const { db } = await import("@/lib/db"); await db.$disconnect(); } });

test("bot API: 401, search, card, dryRun writes nothing, changes write LeadAction «bot», queue / plan, 429", { skip }, async () => {
  const TOKEN = "test-token-0123456789abcdef";
  process.env.CRM_BOT_API_TOKEN = TOKEN;
  const { db } = await import("@/lib/db");
  const { NextRequest } = await import("next/server");
  const { ensureLeadActionsSchema } = await import("@/lib/leadActionsSchema");
  await ensureLeadActionsSchema();
  await db.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "BotApiRate" ("bucket" TEXT PRIMARY KEY, "n" INTEGER NOT NULL DEFAULT 0)`);
  await db.$executeRawUnsafe(`TRUNCATE "Lead", "Setting", "Task", "Activity", "LeadAction", "BotApiRate" CASCADE`);
  const A = { authorization: `Bearer ${TOKEN}` };
  const rq = (path: string, init: { method?: string; body?: unknown; auth?: boolean } = {}) =>
    new NextRequest(`http://x/api/bot-api/v1${path}`, { method: init.method ?? "GET", headers: { ...(init.auth === false ? {} : A), "content-type": "application/json" }, ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}) });
  const P = (ref: string) => ({ params: Promise.resolve({ ref }) });
  const search = await import("@/app/api/bot-api/v1/leads/route");
  const card = await import("@/app/api/bot-api/v1/leads/[ref]/route");
  const comments = await import("@/app/api/bot-api/v1/leads/[ref]/comments/route");
  const stage = await import("@/app/api/bot-api/v1/leads/[ref]/stage/route");
  const tasks = await import("@/app/api/bot-api/v1/leads/[ref]/tasks/route");
  const meeting = await import("@/app/api/bot-api/v1/leads/[ref]/meeting/route");
  const queue = await import("@/app/api/bot-api/v1/queue/route");
  const plan = await import("@/app/api/bot-api/v1/plan/route");

  const l = await db.lead.create({ data: { name: "Олена Тест", phone: "+380990000001", status: "NEW_LEAD", tags: [], usedServices: [] } });
  await db.lead.create({ data: { name: "Інвойс", phone: "+380990000002", status: "INVOICE", tags: [], usedServices: [] } });
  const snap = async () => JSON.stringify([await db.lead.findMany({ orderBy: { number: "asc" } }), await db.activity.count(), await db.task.count()]);

  // 401 without / with a wrong token
  assert.equal((await search.GET(rq("/leads?q=Олена", { auth: false }))).status, 401);
  assert.equal((await card.GET(new NextRequest("http://x", { headers: { authorization: "Bearer wrong-token-000000000" } }), P(`${l.number}`))).status, 401);
  // search by name / phone / #number
  for (const q of ["олена", "0990000001", `%23${l.number}`]) {
    const j = await (await search.GET(rq(`/leads?q=${encodeURIComponent(decodeURIComponent(q))}`))).json();
    assert.equal(j.leads[0]?.id, l.id, q);
  }
  // card
  const c = await (await card.GET(rq(`/leads/${l.number}`), P(String(l.number)))).json();
  assert.deepEqual([c.number, c.stage.id, c.fields.phone], [l.number, "NEW_LEAD", "+380990000001"]);
  assert.ok(c.stages.some((s: { id: string }) => s.id === "PROPOSAL"));

  // dryRun: nothing written
  const before = await snap();
  const d1 = await (await stage.POST(rq(`/leads/${l.number}/stage`, { method: "POST", body: { status: "PROPOSAL", dryRun: true } }), P(String(l.number)))).json();
  assert.deepEqual([d1.ok, d1.dryRun, d1.changed], [true, true, true]);
  assert.match(d1.would[0], /Новий лід → Комерційна пропозиція/);
  await comments.POST(rq(`/leads/${l.id}/comments?dryRun=true`, { method: "POST", body: { text: "привіт" } }), P(l.id));
  await tasks.POST(rq(`/leads/${l.id}/tasks`, { method: "POST", body: { title: "Подзвонити", dryRun: true } }), P(l.id));
  await meeting.PUT(rq(`/leads/${l.id}/meeting`, { method: "PUT", body: { at: "2026-12-19T15:00:00+01:00", dryRun: true } }), P(l.id));
  await card.PATCH(rq(`/leads/${l.id}`, { method: "PATCH", body: { fields: { niche: "барбершоп" }, dryRun: true } }), P(l.id));
  assert.equal(await snap(), before);

  // real changes → LeadAction by «bot» + the same stage logic
  assert.equal((await stage.POST(rq(`/leads/${l.id}/stage`, { method: "POST", body: { status: "PROPOSAL" } }), P(l.id))).status, 200);
  assert.ok(await db.activity.findFirst({ where: { leadId: l.id, type: "STATUS_CHANGE", content: { contains: "PROPOSAL" } } }));
  assert.equal((await stage.POST(rq(`/leads/${l.id}/stage`, { method: "POST", body: { status: "NOPE" } }), P(l.id))).status, 400);
  await comments.POST(rq(`/leads/${l.id}/comments`, { method: "POST", body: { text: "Клієнт просить КП до пʼятниці" } }), P(l.id));
  await tasks.POST(rq(`/leads/${l.id}/tasks`, { method: "POST", body: { title: "Надіслати КП", deadline: "2026-12-19T10:00:00+01:00" } }), P(l.id));
  await meeting.PUT(rq(`/leads/${l.id}/meeting`, { method: "PUT", body: { at: "2026-12-19T15:00:00+01:00" } }), P(l.id));
  assert.equal((await meeting.PUT(rq(`/leads/${l.id}/meeting`, { method: "PUT", body: { at: "2026-12-19T15:00" } }), P(l.id))).status, 400); // no zone
  const pr = await (await card.PATCH(rq(`/leads/${l.id}`, { method: "PATCH", body: { fields: { niche: "барбершоп", amount: "1 500" } } }), P(l.id))).json();
  assert.deepEqual(pr.result.fields.sort(), ["amount", "niche"]);
  assert.equal((await card.PATCH(rq(`/leads/${l.id}`, { method: "PATCH", body: { fields: { status: "WON" } } }), P(l.id))).status, 400); // not a field
  const lead = await db.lead.findUniqueOrThrow({ where: { id: l.id } });
  assert.deepEqual([lead.status, lead.niche, lead.amount, lead.kpAt?.toISOString()], ["PROPOSAL", "барбершоп", 1500, "2026-12-19T14:00:00.000Z"]);
  const acts = await db.$queryRaw<{ kind: string; userId: string }[]>`SELECT "kind", "userId" FROM "LeadAction" WHERE "leadId" = ${l.id}`;
  assert.ok(acts.length >= 5 && acts.every((a) => a.userId === "bot"));
  assert.deepEqual([...new Set(acts.map((a) => a.kind))].sort(), ["amount", "comment", "stage", "task"]);
  assert.ok(await db.activity.findFirst({ where: { leadId: l.id, content: { contains: "AI-бот" } } }));

  // queue / plan
  const qj = await (await queue.GET(rq("/queue"))).json();
  assert.deepEqual(qj.queue.map((x: { status: string }) => x.status), ["INVOICE", "PROPOSAL"]);
  const pj = await (await plan.GET(rq("/plan"))).json();
  assert.equal(pj.timeZone, "Europe/Warsaw");
  assert.ok(Array.isArray(pj.meetings) && Array.isArray(pj.tasks) && Array.isArray(pj.prepayment));

  // rate limit
  const { rateOk } = await import("@/lib/botApiServer");
  const t = new Date("2030-01-01T10:00:30Z");
  for (let i = 0; i < 3; i++) assert.equal(await rateOk(t, 3), true);
  assert.equal(await rateOk(t, 3), false);
});
