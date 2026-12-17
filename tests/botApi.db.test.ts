// Bot API + outbox on a LOCAL throwaway database (TRUNCATEs it). Opt-in: TEST_DB=1. Route handlers are called directly; no network,
// nothing to Telegram (the CRM has no Telegram call in this path at all).
import { test, after } from "node:test";
import assert from "node:assert/strict";

const url = process.env.DATABASE_URL ?? "";
const on = process.env.TEST_DB === "1" && /@(localhost|127\.0\.0\.1)[:/][^/]*\/[\w]+_test$/.test(url);
const skip = on ? false : "set TEST_DB=1 with a local DATABASE_URL of a database whose name ends with _test";
after(async () => { if (on) { const { db } = await import("@/lib/db"); await db.$disconnect(); } });

const OWNER = "717526393", IGOR = "111", LINA = "222";

async function setup() {
  process.env.APP_URL = "https://crm.example.com";
  process.env.CRON_SECRET = "test-cron-secret";
  delete process.env.TELEGRAM_BOT_TOKEN;
  const { db } = await import("@/lib/db");
  const { ensureLeadActionsSchema } = await import("@/lib/leadActionsSchema");
  const { ensureOutbox } = await import("@/lib/botOutboxServer");
  const { ensureBotTables } = await import("@/lib/ownerBotServer");
  await ensureLeadActionsSchema(); await ensureOutbox(); await ensureBotTables();
  await db.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "BotApiRate" ("bucket" TEXT PRIMARY KEY, "n" INTEGER NOT NULL DEFAULT 0)`);
  await db.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "BotIdem" ("key" TEXT PRIMARY KEY, "status" INTEGER NOT NULL, "body" JSONB NOT NULL, "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
  await db.$executeRawUnsafe(`TRUNCATE "Lead", "Setting", "Task", "Activity", "LeadAction", "User", "BotOutbox", "BotTaskMute", "BotQueueSkip", "BotApiRate", "BotIdem" CASCADE`);
  return db;
}

test("Bot API: auth, X-Acting-Telegram-Id, test mode, events, outbox, buttons (409), dryRun, call queue", { skip }, async () => {
  const db = await setup();
  const { NextRequest } = await import("next/server");
  const Auth = await import("@/lib/botAuthServer");
  const O = await import("@/lib/botOutboxServer");
  const B = await import("@/lib/ownerBotServer");

  // ── token: none yet → 401; issued → only the hash is stored ──
  const users = await import("@/app/api/bot/users/route");
  const rq = (path: string, o: { method?: string; body?: unknown; token?: string | null; acting?: string | null; headers?: Record<string, string> } = {}) => new NextRequest(`http://x${path}`, {
    method: o.method ?? "GET",
    headers: { "content-type": "application/json", ...(o.token === null ? {} : { authorization: `Bearer ${o.token ?? TOKEN}` }), ...(o.acting === null || o.acting === undefined ? {} : { "x-acting-telegram-id": o.acting }), ...(o.headers ?? {}) },
    ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}),
  });
  let TOKEN = "nope";
  const j = async (r: Response) => ({ status: r.status, body: (await r.json()) as Record<string, unknown> });
  assert.deepEqual((await j(await users.GET(rq("/api/bot/users")))), { status: 401, body: { ok: false, error: "Невірний токен", code: "unauthorized" } });
  TOKEN = (await Auth.issueToken()).token;
  assert.match(TOKEN, /^crm_[\w-]{43}$/);
  const stored = JSON.stringify((await db.setting.findUnique({ where: { key: "bot.token" } }))!.value);
  assert.ok(!stored.includes(TOKEN) && stored.includes("hash"), "only the hash is stored");
  assert.equal((await users.GET(rq("/api/bot/users", { token: null }))).status, 401);
  assert.equal((await users.GET(rq("/api/bot/users", { token: "crm_wrong" }))).status, 401);
  const u = await j(await users.GET(rq("/api/bot/users")));
  assert.equal(u.status, 200);
  assert.deepEqual((u.body.users as { telegramId: number }[]).map((x) => x.telegramId), [717526393]); // the owner by default

  // people: Ігор (a CRM user with no funnel rights), Ліна (no CRM account)
  const igor = await db.user.create({ data: { email: "test1@example.com", name: "Ігор", passwordHash: "x" } });
  await Auth.savePeople([{ name: "Артур", telegramId: 717526393, userId: "owner" }, { name: "Ігор", telegramId: 111, userId: igor.id }, { name: "Ліна", telegramId: 222, userId: null }]);

  // ── data ──
  const now0 = new Date();
  const mk = (o: Record<string, unknown>) => db.lead.create({ data: { name: "Тест", status: "NEW_LEAD", tags: [], usedServices: [], ...o } as never });
  const L1 = await mk({ name: "Олена", phone: "+380990000001", status: "SCHEDULED_PROPOSAL", kpAt: new Date(now0.getTime() + 3600_000) });
  const L2 = await mk({ name: "Квал", phone: "+380990000002", status: "QUALIFICATION" });
  const L3 = await mk({ name: "Новий", phone: "+380990000003", status: "NEW_LEAD" });
  const L4 = await mk({ name: "Цільовий", phone: "+380990000004", status: "QUALIFIED" });
  const card = await import("@/app/api/bot/leads/[ref]/route");
  const P = (ref: string) => ({ params: Promise.resolve({ ref }) });
  const T = (id: string) => ({ params: Promise.resolve({ id }) });

  // ── X-Acting-Telegram-Id ──
  assert.deepEqual(await j(await card.GET(rq(`/api/bot/leads/${L1.number}`), P(String(L1.number)))), { status: 400, body: { ok: false, error: "Потрібен заголовок X-Acting-Telegram-Id", code: "bad_request" } });
  assert.equal((await j(await card.GET(rq(`/api/bot/leads/1`, { acting: "abc" }), P("1")))).status, 400);
  assert.equal((await j(await card.GET(rq(`/api/bot/leads/1`, { acting: "999" }), P("1")))).body.code, "forbidden");
  // test mode is ON by default: someone else may not act
  assert.deepEqual(await j(await card.GET(rq(`/api/bot/leads/${L1.number}`, { acting: IGOR }), P(String(L1.number)))), { status: 403, body: { ok: false, error: "test mode", code: "test_mode" } });
  await Auth.setTestMode(false);
  assert.equal((await j(await card.GET(rq(`/api/bot/leads/${L1.number}`, { acting: IGOR }), P(String(L1.number))))).body.code, "scope_denied"); // no rights to the funnel
  assert.equal((await j(await card.GET(rq(`/api/bot/leads/${L1.number}`, { acting: LINA }), P(String(L1.number))))).body.code, "forbidden"); // no CRM account
  await Auth.setTestMode(true);
  const c1 = await j(await card.GET(rq(`/api/bot/leads/${L1.number}`, { acting: OWNER }), P(`#${L1.number}`)));
  assert.equal(c1.status, 200);
  const lead1 = c1.body.lead as Record<string, unknown>;
  assert.equal(lead1.url, `https://crm.example.com/leads/${L1.number}`);
  assert.equal(lead1.phoneMasked, "+380 99 ••• •• 01"); assert.ok(!("phone" in lead1)); // masked in the card
  assert.match(String((c1.body.meeting as Record<string, unknown>).at), /Z$/);
  assert.match(String((c1.body.meeting as Record<string, unknown>).atLocal), /^\d{4}-\d\d-\d\d \d\d:\d\d$/);

  // ── events: off by default → nothing is produced ──
  const fixed = new Date("2026-12-18T11:00:00Z"); // Fri 12:00 Warsaw
  assert.equal(await B.produceDue(fixed), 0);
  assert.equal(await B.notifyOwnerNewLead({ number: L3.number, name: "Новий", phone: "+380990000003", from: "Сайт" }), false);
  await db.setting.create({ data: { key: "ownerBot", value: { enabled: true } } });

  // lead.new (phone for dialing) and lead.repeat; once per lead
  assert.equal(await B.notifyOwnerNewLead({ number: L3.number, name: "Новий", phone: "+380990000003", from: "Сайт" }, undefined, fixed), true);
  assert.equal(await B.notifyOwnerNewLead({ number: L3.number, name: "Новий", phone: "+380990000003", from: "Сайт" }, undefined, fixed), false);
  assert.equal(await B.notifyOwnerNewLead({ number: L2.number + 1000, name: "Повтор", phone: null, from: "Контекст" }, L2.number, fixed), true);
  // quiet hours: a new lead at 23:00 Warsaw waits till 09:00
  const L5 = await mk({ name: "Нічний", phone: "+380990000005" });
  await B.notifyOwnerNewLead({ number: L5.number, name: "Нічний", phone: null, from: "Сайт" }, undefined, new Date("2026-12-18T22:00:00Z"));
  const night = (await db.$queryRaw<{ dueAt: Date }[]>`SELECT "dueAt" FROM "BotOutbox" WHERE "dedupKey" = ${`new:${L5.number}`}`)[0];
  assert.equal(night.dueAt.toISOString(), "2026-12-19T08:00:00.000Z");

  // meetings / tasks / plan / calls at fixed times (produced at claim)
  await db.lead.update({ where: { id: L1.id }, data: { kpAt: new Date("2026-12-18T14:00:00Z"), customFields: { lang: "pl" } } });
  const tk = await db.task.create({ data: { title: "Звіт клієнту", deadline: new Date("2026-12-18T15:00:00Z"), leadId: L2.id } });
  await db.task.create({ data: { title: "Задача Ігоря", deadline: new Date("2026-12-18T15:30:00Z"), assignee: "Ігор" } });
  const claimAt = (iso: string, limit = 50) => O.claim(limit, new Date(iso), { produce: B.produceDue, url: B.crmUrl });
  const types = (evs: { type: string }[]) => evs.map((e) => e.type).sort();
  const ackAll = async (evs: { id: string }[], iso: string) => { if (evs.length) await O.ack({ ids: evs.map((e) => e.id) }, new Date(iso)); };

  const c11 = await claimAt("2026-12-18T11:00:00Z"); // 12:00 Warsaw: «Закинь клієнту» (3 h before), task morning ×2, plan, first call, the two lead events
  assert.equal(c11.leaseSeconds, 120);
  assert.deepEqual(types(c11.events), ["calls.next", "lead.new", "lead.repeat", "meeting.confirm_client", "morning.plan", "task.due", "task.due"]);
  const ev = (t: string) => c11.events.find((e) => e.type === t)!;
  assert.match(ev("lead.new").id, /^evt_/);
  assert.equal((ev("lead.new").data.lead as Record<string, unknown>).phone, "+380990000003"); // needed for dialing
  assert.deepEqual(ev("lead.new").data.buttons, ["open"]);
  assert.equal(ev("lead.repeat").data.repeatOf, L2.number);
  const conf = ev("meeting.confirm_client").data;
  assert.equal((conf.lead as Record<string, unknown>).phone, "+380990000001");
  assert.equal(conf.lang, "pl"); assert.match(String(conf.clientText), /Dzień dobry.*16:00/); // client: Kyiv time
  const plan = ev("morning.plan").data as Record<string, unknown>;
  // owner's order: new leads → Кваліфікація → … → Зустріч призначена → Цільовий лід
  assert.deepEqual((plan.queue as { lead: { name: string } }[]).map((q) => q.lead.name), ["Новий", "Нічний", "Квал", "Олена", "Цільовий"]);
  assert.ok((plan.queue as { lead: { phone: string } }[]).every((q) => q.lead.phone)); // the queue: phones for dialing
  assert.ok((plan.queue as { template: string | null }[])[0].template);
  const calls = ev("calls.next").data as Record<string, unknown>;
  assert.deepEqual(calls.buttons, ["called", "no_answer", "skip", "later", "open"]);
  // test mode: Ігор's task came to the owner as a copy with testFor and only «open»
  const igorCopy = c11.events.find((e) => e.type === "task.due" && e.data.testFor)!;
  assert.deepEqual(igorCopy.data.recipients, [{ telegramId: 717526393, name: "Артур" }]);
  assert.deepEqual(igorCopy.data.testFor, { name: "Ігор", role: "Співробітник" });
  assert.deepEqual(igorCopy.data.buttons, ["open"]);
  assert.equal(((igorCopy.data.task as Record<string, unknown>).title), "Задача Ігоря");
  assert.deepEqual(c11.events.find((e) => e.type === "task.due" && !e.data.testFor)!.data.buttons, ["done", "postpone_tomorrow", "open"]);

  // lease: a second claim within 2 min gets nothing again; ack: delivered / retry 1 → 5 → 30 → failed
  assert.deepEqual((await claimAt("2026-12-18T11:01:00Z")).events.filter((e) => !e.type.startsWith("meeting")), []);
  const ids = c11.events.map((e) => e.id);
  const failing = ev("lead.repeat").id;
  const a1 = await O.ack({ ids: ids.filter((i) => i !== failing), results: [{ id: failing, ok: false, error: "chat not found" }] }, new Date("2026-12-18T11:01:00Z"));
  assert.equal(a1.delivered.length, ids.length - 1);
  assert.deepEqual(a1.retry, [{ id: failing, at: "2026-12-18T11:02:00.000Z" }]);
  assert.deepEqual((await O.ack({ ids: [ids[0]] }, new Date())).ignored, [ids[0]]); // a repeated ack is harmless
  await assert.rejects(O.ack({}, new Date()), /Порожнє підтвердження/);
  for (const [at, next] of [["2026-12-18T11:02:00Z", "2026-12-18T11:07:00.000Z"], ["2026-12-18T11:07:00Z", "2026-12-18T11:37:00.000Z"]] as const) {
    const c = await claimAt(at);
    const again = c.events.find((e) => e.id === failing)!;
    assert.ok(again, `served again at ${at}`);
    const r = await O.ack({ results: [{ id: failing, ok: false }] }, new Date(at));
    assert.deepEqual(r.retry, [{ id: failing, at: next }]);
    await ackAll(c.events.filter((e) => e.id !== failing), at);
  }
  const c37 = await claimAt("2026-12-18T11:37:00Z");
  assert.equal(c37.events.find((e) => e.id === failing)!.attempt, 4);
  assert.deepEqual((await O.ack({ results: [{ id: failing, ok: false }] }, new Date("2026-12-18T11:37:00Z"))).failed, [failing]);
  await ackAll(c37.events.filter((e) => e.id !== failing), "2026-12-18T11:37:00Z");
  assert.equal((await O.outboxStats()).failed, 1);

  // meeting reminders: 2 h (calendar), 1 h, start (4 buttons); each once
  const at = async (iso: string) => { const c = await claimAt(iso); await ackAll(c.events, iso); return c.events; };
  const m120 = (await at("2026-12-18T12:00:00Z")).find((e) => e.type === "meeting.reminder")!;
  assert.equal(m120.data.offset, 120);
  assert.deepEqual(m120.data.buttons, ["remembered", "calendar", "open"]);
  const cal = m120.data.calendar as Record<string, string>;
  assert.match(cal.google, /^https:\/\/calendar\.google\.com\/calendar\/render\?action=TEMPLATE/);
  assert.match(cal.ics, /^https:\/\/crm\.example\.com\/api\/bot\/ics\?lead=/);
  assert.equal((await at("2026-12-18T12:01:00Z")).filter((e) => e.type === "meeting.reminder").length, 0); // once
  assert.equal((await at("2026-12-18T13:00:00Z")).find((e) => e.type === "meeting.reminder")!.data.offset, 60);
  const m0 = (await at("2026-12-18T14:00:00Z")).find((e) => e.type === "meeting.reminder")!;
  assert.deepEqual(m0.data.buttons, ["meeting_inprogress", "meeting_held", "meeting_reschedule", "meeting_missed", "open"]);
  // task 30 min before
  assert.ok((await at("2026-12-18T14:30:00Z")).some((e) => e.type === "task.due" && e.data.when === "before30" && (e.data.task as { id: string }).id === tk.id));

  // stale: a reminder that waited > 6 h is closed, not served
  await O.enqueue("task.due", { recipients: [{ telegramId: 717526393, name: "Артур" }], chatId: null, buttons: ["open"], when: "morning" }, { dueAt: new Date("2026-12-18T03:00:00Z") });
  const cStale = await claimAt("2026-12-18T15:00:00Z");
  assert.ok(!cStale.events.some((e) => e.dueAt === "2026-12-18T03:00:00.000Z"));
  assert.equal((await db.$queryRaw<{ n: bigint }[]>`SELECT COUNT(*) AS n FROM "BotOutbox" WHERE "lastError" = 'expired: stale reminder'`)[0].n, BigInt(1));
  await ackAll(cStale.events, "2026-12-18T15:00:00Z");

  // digest: 6 events to the owner in one claim → one digest.batch
  for (let i = 0; i < 6; i++) await O.enqueue("lead.new", { recipients: [{ telegramId: 717526393, name: "Артур" }], chatId: null, buttons: ["open"], lead: { code: `#${900 + i}`, name: `D${i}`, url: "u" } }, { dueAt: new Date("2026-12-18T15:10:00Z") });
  const cD = await claimAt("2026-12-18T15:10:00Z");
  assert.deepEqual(cD.events.map((e) => e.type), ["digest.batch"]);
  assert.equal(cD.events[0].data.count, 6);
  await ackAll(cD.events, "2026-12-18T15:10:00Z");

  // quiet hours: no task / plan events at 22:30 Warsaw; a meeting that starts in the quiet hours still gets its reminder
  const Lq = await mk({ name: "Пізня", kpAt: new Date("2026-12-18T21:00:00Z") }); // 22:00 Warsaw
  const qEv = await at("2026-12-18T20:50:00Z"); // 21:50 Warsaw
  assert.deepEqual(qEv.map((e) => e.type), ["meeting.reminder"]);
  assert.equal((qEv[0].data.lead as { name: string }).name, "Пізня");
  void Lq;

  // ── the real claim / ack routes (now) ──
  const claimR = await import("@/app/api/bot/outbox/claim/route");
  const ackR = await import("@/app/api/bot/outbox/ack/route");
  const cr = await j(await claimR.POST(rq("/api/bot/outbox/claim?limit=50", { method: "POST" })));
  assert.equal(cr.status, 200); assert.equal(cr.body.ok, true); assert.equal(cr.body.leaseSeconds, 120);
  const evIds = (cr.body.events as { id: string }[]).map((e) => e.id);
  if (evIds.length) assert.equal((await j(await ackR.POST(rq("/api/bot/outbox/ack", { method: "POST", body: { ids: evIds } })))).status, 200);
  assert.deepEqual((await j(await ackR.POST(rq("/api/bot/outbox/ack", { method: "POST", body: {} })))).body, { ok: false, error: "Порожнє підтвердження", code: "bad_request" });

  // ── button actions (by the owner; LeadAction «bot») ──
  const post = async (path: string, mod: { POST: (r: never, c: never) => Promise<Response> }, params: unknown, body: unknown = {}, headers: Record<string, string> = {}) =>
    j(await mod.POST(rq(path, { method: "POST", acting: OWNER, body, headers }) as never, params as never));
  const done = await import("@/app/api/bot/tasks/[id]/done/route");
  const r1 = await post(`/api/bot/tasks/${tk.id}/done`, done, T(tk.id));
  assert.equal(r1.status, 200); assert.equal((r1.body.task as { status: string }).status, "DONE");
  const r2 = await post(`/api/bot/tasks/${tk.id}/done`, done, T(tk.id));
  assert.equal(r2.status, 409); assert.equal(r2.body.code, "conflict");
  assert.equal((await post(`/api/bot/tasks/nope/done`, done, T("nope"))).status, 404);
  const postpone = await import("@/app/api/bot/tasks/[id]/postpone/route");
  const t2 = await db.task.create({ data: { title: "Перенести", deadline: new Date("2026-12-18T15:00:00Z"), leadId: L2.id } });
  const pp = await post(`/api/bot/tasks/${t2.id}/postpone`, postpone, T(t2.id));
  assert.equal((pp.body.task as { dueAt: string }).dueAt, "2026-12-19T15:00:00.000Z"); // tomorrow, same time
  assert.equal((await post(`/api/bot/tasks/${tk.id}/postpone`, postpone, T(tk.id))).status, 409);

  const ref = String(L1.number);
  const remembered = await import("@/app/api/bot/meetings/[ref]/remembered/route");
  const inprog = await import("@/app/api/bot/meetings/[ref]/inprogress/route");
  const held = await import("@/app/api/bot/meetings/[ref]/held/route");
  const resched = await import("@/app/api/bot/meetings/[ref]/reschedule/route");
  const missed = await import("@/app/api/bot/meetings/[ref]/missed/route");
  assert.equal((await post(`/api/bot/meetings/${ref}/remembered`, remembered, P(ref))).status, 200);
  assert.equal((await post(`/api/bot/meetings/${ref}/inprogress`, inprog, P(ref))).status, 200);
  assert.equal((await post(`/api/bot/meetings/${ref}/reschedule`, resched, P(ref), { to: "bad" })).status, 400);
  const rs = await post(`/api/bot/meetings/${ref}/reschedule`, resched, P(ref), { to: "2026-12-19T14:00:00Z" });
  assert.equal(rs.status, 200); assert.equal((await db.lead.findUniqueOrThrow({ where: { id: L1.id } })).kpAt!.toISOString(), "2026-12-19T14:00:00.000Z");
  const h1 = await post(`/api/bot/meetings/${ref}/held`, held, P(ref));
  assert.equal(h1.status, 200);
  assert.equal((await db.lead.findUniqueOrThrow({ where: { id: L1.id } })).status, "MEETING_DONE");
  assert.equal((await post(`/api/bot/meetings/${ref}/held`, held, P(ref))).status, 409);
  const acts = await db.$queryRaw<{ kind: string; userId: string }[]>`SELECT "kind", "userId" FROM "LeadAction" WHERE "leadId" = ${L1.id}`;
  assert.ok(acts.some((a) => a.kind === "stage" && a.userId === "bot"));
  // «Запушити» + task.auto_push after «Зустріч проведена»; no duplicate
  const push = await db.task.findMany({ where: { leadId: L1.id, autoKind: "push" } });
  assert.equal(push.length, 1); assert.equal(push[0].title, "Запушити");
  const ap = await db.$queryRaw<{ type: string; payload: Record<string, unknown> }[]>`SELECT "type","payload" FROM "BotOutbox" WHERE "type" = 'task.auto_push'`;
  assert.equal(ap.length, 1); assert.deepEqual(ap[0].payload.buttons, ["done", "postpone_tomorrow", "open"]);
  assert.equal(await B.ensurePushTask(L1.id, "PROPOSAL"), null);
  const m1 = await post(`/api/bot/meetings/${ref}/missed`, missed, P(ref));
  assert.equal(m1.status, 200); assert.equal((m1.body.task as { title: string }).title, "Передзвонити");
  assert.equal((await post(`/api/bot/meetings/${ref}/missed`, missed, P(ref))).status, 409);
  const L6 = await mk({ name: "Без зустрічі" });
  assert.equal((await post(`/api/bot/meetings/${L6.number}/held`, held, P(String(L6.number)))).status, 404);

  // touch: called / no_answer ×3 on «Кваліфікація» → НДЗ; each answer brings the next contact
  const touch = await import("@/app/api/bot/leads/[ref]/touch/route");
  const tr = await post(`/api/bot/leads/${L2.number}/touch`, touch, P(String(L2.number)), { result: "called" });
  assert.equal(tr.status, 200); assert.ok("next" in tr.body);
  assert.equal((await post(`/api/bot/leads/${L2.number}/touch`, touch, P(String(L2.number)), { result: "maybe" })).status, 400);
  for (let i = 0; i < 3; i++) await post(`/api/bot/leads/${L2.number}/touch`, touch, P(String(L2.number)), { result: "no_answer" });
  assert.equal((await db.lead.findUniqueOrThrow({ where: { id: L2.id } })).status, "MISSED_CALL");
  // calls/next: skip / later move a contact out of today's queue
  const nextR = await import("@/app/api/bot/calls/next/route");
  const n0 = await post("/api/bot/calls/next", nextR, undefined);
  const first = (n0.body.next as { contact: { lead: { id: string } } | null }).contact!;
  const n1 = await post("/api/bot/calls/next", nextR, undefined, { leadId: first.lead.id, action: "skip" });
  assert.notEqual((n1.body.next as { contact: { lead: { id: string } } | null }).contact?.lead.id, first.lead.id);
  assert.equal((await post("/api/bot/calls/next", nextR, undefined, { leadId: first.lead.id, action: "nope" })).status, 400);

  // ── conversation: dryRun writes nothing; then the change; stage by its exact name ──
  const count = async () => [await db.activity.count(), await db.task.count(), await db.$queryRaw<{ n: bigint }[]>`SELECT COUNT(*) AS n FROM "LeadAction"`.then((r) => Number(r[0].n))];
  const before = await count();
  const patch = (body: unknown) => card.PATCH(rq(`/api/bot/leads/${L4.number}`, { method: "PATCH", acting: OWNER, body }), P(String(L4.number)));
  const dry = await j(await patch({ fields: { siteStructure: "Головна, Послуги", languages: "uk, en", amount: "1500" }, dryRun: true }));
  assert.equal(dry.status, 200); assert.equal(dry.body.dryRun, true); assert.equal((dry.body.would as string[]).length, 3);
  const stageR = await import("@/app/api/bot/leads/[ref]/stage/route");
  const commentsR = await import("@/app/api/bot/leads/[ref]/comments/route");
  const tasksR = await import("@/app/api/bot/leads/[ref]/tasks/route");
  const meetingR = await import("@/app/api/bot/leads/[ref]/meeting/route");
  const R4 = P(String(L4.number));
  assert.equal((await post(`/x`, stageR, R4, { stage: "Попередньо погоджено", dryRun: true })).body.dryRun, true);
  await post(`/x`, commentsR, R4, { text: "Хоче лендінг", dryRun: true });
  await post(`/x`, tasksR, R4, { title: "Надіслати КП", dueAt: "2026-12-20T10:00:00Z", dryRun: true });
  const putMeeting = (body: unknown) => meetingR.PUT(rq(`/x`, { method: "PUT", acting: OWNER, body }), R4);
  await putMeeting({ at: "2026-12-21T10:00:00Z", dryRun: true });
  assert.deepEqual(await count(), before, "dryRun wrote nothing");
  assert.equal((await db.lead.findUniqueOrThrow({ where: { id: L4.id } })).siteStructure, null);
  assert.equal((await j(await patch({ fields: { siteStructure: "Головна, Послуги", languages: "uk, en", amount: "1500" } }))).body.changed, true);
  const l4 = await db.lead.findUniqueOrThrow({ where: { id: L4.id } });
  assert.deepEqual([l4.siteStructure, l4.languages, l4.amount], ["Головна, Послуги", "uk, en", 1500]);
  assert.equal((await j(await patch({ fields: { status: "WON" } }))).status, 400); // not a card field
  assert.equal((await post(`/x`, stageR, R4, { stage: "Кудись" })).status, 400);
  assert.equal((await post(`/x`, stageR, R4, { stage: "Попередньо погоджено" })).status, 200);
  assert.equal((await db.lead.findUniqueOrThrow({ where: { id: L4.id } })).status, "PRE_AGREED");
  assert.equal((await post(`/x`, commentsR, R4, { text: "" })).status, 400);
  assert.equal((await post(`/x`, tasksR, R4, { title: "Надіслати КП", dueAt: "2026-12-20T10:00:00Z" })).status, 200);
  assert.equal((await j(await putMeeting({ at: "2026-12-21T10:00:00Z" }))).status, 200);
  // idempotency: the same Idempotency-Key → the same answer, nothing twice
  const tasks0 = await db.task.count();
  const k1 = await post(`/x`, tasksR, R4, { title: "Один раз" }, { "idempotency-key": "btn-42" });
  const k2 = await post(`/x`, tasksR, R4, { title: "Один раз" }, { "idempotency-key": "btn-42" });
  assert.equal(k2.body.replayed, true); assert.deepEqual(k2.body.result, k1.body.result);
  assert.equal(await db.task.count(), tasks0 + 1);

  // search & reading
  const search = await import("@/app/api/bot/leads/route");
  const s1 = await j(await search.GET(rq(`/api/bot/leads?q=${encodeURIComponent("Цільов")}`, { acting: OWNER })));
  assert.deepEqual((s1.body.leads as { name: string }[]).map((x) => x.name), ["Цільовий"]);
  const s2 = await j(await search.GET(rq(`/api/bot/leads?q=0990000004`, { acting: OWNER })));
  assert.equal((s2.body.leads as unknown[]).length, 1);
  const queueR = await import("@/app/api/bot/calls/queue/route");
  const qr = await j(await queueR.GET(rq("/api/bot/calls/queue", { acting: OWNER })));
  assert.equal(qr.status, 200); assert.ok(Array.isArray(qr.body.queue));
  const planR = await import("@/app/api/bot/plan/route");
  const pr = await j(await planR.GET(rq("/api/bot/plan", { acting: OWNER })));
  assert.ok(Array.isArray(pr.body.meetings) && Array.isArray(pr.body.queue));
  const oa = await import("@/app/api/bot/openapi.json/route");
  assert.equal((await oa.GET(rq("/api/bot/openapi.json", { token: null }))).status, 401);
  assert.equal(((await j(await oa.GET(rq("/api/bot/openapi.json")))).body as { openapi: string }).openapi, "3.1.0");

  // revoke → 401
  await Auth.revokeToken();
  assert.equal((await users.GET(rq("/api/bot/users"))).status, 401);
});

test("«без нагадувань» for the tasks open at the start: dry run, apply, rollback", { skip }, async () => {
  const db = await setup();
  const { planMute, runMute, rollbackMute } = await import("@/lib/botMuteServer");
  const B = await import("@/lib/ownerBotServer");
  const l = await db.lead.create({ data: { name: "x", status: "NEW_LEAD", tags: [], usedServices: [] } });
  await db.task.create({ data: { title: "Стара", deadline: new Date("2026-12-18T15:00:00Z"), leadId: l.id } });
  const p = await planMute();
  assert.deepEqual([p.open, p.todo.length], [1, 1]);
  const added = await runMute(p.todo);
  assert.equal(added.length, 1);
  assert.equal((await B.openTasksBetween(new Date("2026-12-18T00:00:00Z"), new Date("2026-12-19T00:00:00Z"))).length, 0); // muted → no reminders
  assert.equal(await rollbackMute(added), 1);
  assert.equal((await B.openTasksBetween(new Date("2026-12-18T00:00:00Z"), new Date("2026-12-19T00:00:00Z"))).length, 1);
});
