// Block 11 on a LOCAL throwaway database (TRUNCATEs it). Opt-in: TEST_DB=1. Telegram is a FAKE transport — nothing leaves the machine.
// All message types, buttons, tick idempotency, quiet hours, a foreign chat ignored, 401 without the secret, the «Запушити» task,
// «Не відповів» ×3 → НДЗ, «без нагадувань» for old tasks.
import { test, after } from "node:test";
import assert from "node:assert/strict";

const url = process.env.DATABASE_URL ?? "";
const on = process.env.TEST_DB === "1" && /@(localhost|127\.0\.0\.1)[:/][^/]*\/[\w]+_test$/.test(url);
const skip = on ? false : "set TEST_DB=1 with a local DATABASE_URL of a database whose name ends with _test";
after(async () => { if (on) { const { db } = await import("@/lib/db"); await db.$disconnect(); } });

test("owner bot end-to-end with a fake Telegram", { skip }, async () => {
  delete process.env.TELEGRAM_BOT_TOKEN; delete process.env.OWNER_BOT_TOKEN; // nothing may reach the network
  process.env.OWNER_BOT_WEBHOOK_SECRET = "test-webhook-secret";
  process.env.CRON_SECRET = "test-cron-secret";
  process.env.APP_URL = "https://crm.example.com";
  const { db } = await import("@/lib/db");
  const B = await import("@/lib/ownerBotServer");
  const { ensureLeadActionsSchema } = await import("@/lib/leadActionsSchema");
  await B.ensureBotTables(); await ensureLeadActionsSchema();
  await db.$executeRawUnsafe(`TRUNCATE "Lead", "Setting", "Task", "Activity", "BotSent", "BotTaskMute", "BotQueueSkip", "LeadAction" CASCADE`);
  const sent: { method: string; p: Record<string, unknown> }[] = [];
  B.setTelegramTransport(async (method, p) => { sent.push({ method, p }); return { ok: true }; });
  const msgs = () => sent.filter((x) => x.method === "sendMessage");
  const texts = () => msgs().map((x) => String(x.p.text));
  const reset = () => { sent.length = 0; };

  // off by default: the tick sends nothing
  assert.deepEqual(await B.runTick(new Date("2026-12-18T11:00:00Z")), { off: true, sent: [], skipped: [] });
  await db.setting.create({ data: { key: "ownerBot", value: { enabled: true } } });

  const mk = (o: Record<string, unknown>) => db.lead.create({ data: { name: "Тест", status: "NEW_LEAD", tags: [], usedServices: [], ...o } as never });
  const m = await mk({ name: "Олена", phone: "+380990000001", status: "SCHEDULED_PROPOSAL", kpAt: new Date("2026-12-18T14:00:00Z") });
  const q = await mk({ name: "Квал", phone: "+380990000002", status: "QUALIFICATION" });
  await mk({ name: "Новий", phone: "+380990000003", status: "NEW_LEAD" });
  const oldTask = await db.task.create({ data: { title: "Стара задача", deadline: new Date("2026-12-18T15:00:00Z"), leadId: q.id } });
  const { planMute, runMute, rollbackMute } = await import("@/lib/botMuteServer");
  const plan0 = await planMute();
  assert.deepEqual([plan0.open, plan0.todo.length], [1, 1]);
  const muted = await runMute(plan0.todo);
  assert.equal((await planMute()).todo.length, 0); // idempotent
  const newTask = await db.task.create({ data: { title: "Нова задача", deadline: new Date("2026-12-18T15:00:00Z"), leadId: q.id } });

  // 12:00 Warsaw (11:00Z): «Закинь клієнту» (meeting 15:00 Warsaw = 3 h), the morning plan window, the task morning reminder (new task only)
  reset();
  const t1 = await B.runTick(new Date("2026-12-18T11:00:00Z"));
  assert.ok(t1.sent.some((k) => k.startsWith("client:")) && t1.sent.some((k) => k.startsWith("plan:")) && t1.sent.some((k) => k.startsWith(`task-am:${newTask.id}`)));
  assert.ok(!t1.sent.some((k) => k.includes(oldTask.id)), "old (muted) task gets no reminder");
  assert.ok(msgs().every((x) => x.p.chat_id === "717526393"), "only the owner's chat");
  assert.ok(texts().some((t) => /Закинь клієнту/.test(t) && /<code>\+380990000001<\/code>/.test(t) && /о 16:00/.test(t)));
  const planText = texts().find((t) => t.includes("План на 18.12"))!;
  assert.ok(planText.indexOf("Новий") < planText.indexOf("Квал"), "queue order: new before qualification");
  // the same tick again: nothing new (idempotent)
  reset();
  const t2 = await B.runTick(new Date("2026-12-18T11:02:00Z"));
  assert.deepEqual([t2.sent.length, msgs().length], [0, 0]);
  assert.ok(t2.skipped.length >= 3);

  // 2 h before → «Памʼятаю» + calendar links; at the start → 4 buttons
  reset();
  await B.runTick(new Date("2026-12-18T12:00:00Z"));
  const two = msgs().find((x) => /через 2 год/.test(String(x.p.text)))!;
  const kb = (two.p.reply_markup as { inline_keyboard: { text: string; url?: string; callback_data?: string }[][] }).inline_keyboard.flat();
  assert.deepEqual(kb.map((b) => b.text), ["Памʼятаю", "Додати в календар", ".ics", "Картка"]);
  assert.match(kb[2].url!, /^https:\/\/crm\.example\.com\/api\/bot\/ics\?lead=/);
  reset();
  await B.runTick(new Date("2026-12-18T14:00:00Z"));
  assert.ok(texts().some((t) => /Зустріч починається/.test(t)));

  // webhook: a foreign chat is ignored; the owner's buttons work
  const cb = (data: string, chat: string | number = 717526393) => ({ callback_query: { id: "cq", data, message: { chat: { id: chat }, message_id: 1 } } });
  reset();
  assert.deepEqual(await B.handleUpdate(cb(`md:${m.id}`, 111)), { handled: "ignored-chat" });
  assert.equal(sent.length, 0);
  assert.equal((await db.lead.findUniqueOrThrow({ where: { id: m.id } })).status, "SCHEDULED_PROPOSAL");
  await B.handleUpdate(cb(`mr:${m.id}`), new Date("2026-12-18T12:01:00Z"));
  assert.ok(await db.activity.findFirst({ where: { leadId: m.id, content: { contains: "памʼятає" } } }));
  // «Перенести» → +1 h
  await B.handleUpdate(cb(`m1:${m.id}`));
  assert.equal((await db.lead.findUniqueOrThrow({ where: { id: m.id } })).kpAt!.toISOString(), "2026-12-18T15:00:00.000Z");
  // «Провів» → «Зустріч проведена» by the same logic: status history + LeadAction by the owner + «Запушити» (+2 working days at 12:00)
  await B.handleUpdate(cb(`md:${m.id}`), new Date("2026-12-18T15:30:00Z"));
  const after1 = await db.lead.findUniqueOrThrow({ where: { id: m.id } });
  assert.equal(after1.status, "MEETING_DONE");
  assert.ok(await db.activity.findFirst({ where: { leadId: m.id, type: "STATUS_CHANGE", content: { contains: "MEETING_DONE" } } }));
  const acts = await db.$queryRaw<{ kind: string; userId: string }[]>`SELECT "kind", "userId" FROM "LeadAction" WHERE "leadId" = ${m.id}`;
  assert.ok(acts.some((a) => a.kind === "stage" && a.userId === "owner"));
  const push = await db.task.findMany({ where: { leadId: m.id, autoKind: "push" } });
  assert.equal(push.length, 1);
  assert.equal(push[0].title, "Запушити");
  assert.equal(push[0].deadline!.toISOString(), "2026-12-22T11:00:00.000Z"); // Fri → Tue 12:00 Warsaw
  // no duplicate while it is open
  await B.ensurePushTask(m.id, "PROPOSAL");
  assert.equal(await db.task.count({ where: { leadId: m.id, autoKind: "push" } }), 1);
  // «Не відбулась» → task «Передзвонити»
  await B.handleUpdate(cb(`mn:${m.id}`), new Date("2026-12-18T15:30:00Z"));
  assert.ok(await db.task.findFirst({ where: { leadId: m.id, title: "Передзвонити" } }));
  // tasks: «Перенести на завтра», «Зроблено»
  await B.handleUpdate(cb(`tt:${newTask.id}`));
  assert.equal((await db.task.findUniqueOrThrow({ where: { id: newTask.id } })).deadline!.toISOString(), "2026-12-19T15:00:00.000Z");
  await B.handleUpdate(cb(`td:${newTask.id}`));
  assert.equal((await db.task.findUniqueOrThrow({ where: { id: newTask.id } })).status, "DONE");
  assert.ok(await db.activity.findFirst({ where: { leadId: q.id, type: "TASK_DONE" } }));

  // one-by-one: «Не відповів» ×3 on «Кваліфікація» → НДЗ
  for (let i = 0; i < 3; i++) await B.handleUpdate(cb(`qn:${q.id}`), new Date("2026-12-18T11:00:00Z"));
  assert.equal((await db.lead.findUniqueOrThrow({ where: { id: q.id } })).status, "MISSED_CALL");
  // commands
  reset();
  await B.handleUpdate({ message: { chat: { id: 717526393 }, text: "/next" } }, new Date("2026-12-18T16:00:00Z"));
  await B.handleUpdate({ message: { chat: { id: 717526393 }, text: "/plan" } }, new Date("2026-12-18T16:00:00Z"));
  await B.handleUpdate({ message: { chat: { id: 717526393 }, text: "/today" } }, new Date("2026-12-18T16:00:00Z"));
  assert.equal(msgs().length, 3);
  assert.ok(texts()[0].startsWith("📞") || texts()[0].includes("порожня"));

  // quiet hours: 22:30 Warsaw, a task due then → nothing
  await db.task.create({ data: { title: "Пізня", deadline: new Date("2026-12-18T22:00:00Z"), leadId: q.id } });
  reset();
  const tq = await B.runTick(new Date("2026-12-18T21:35:00Z"));
  assert.deepEqual(tq.sent, []);

  // routes: 401 without the secrets
  const { NextRequest } = await import("next/server");
  const tick = await import("@/app/api/bot/tick/route");
  assert.equal((await tick.GET(new NextRequest("http://x/api/bot/tick"))).status, 401);
  assert.equal((await tick.GET(new NextRequest("http://x/api/bot/tick", { headers: { authorization: "Bearer wrong" } }))).status, 401);
  assert.equal((await tick.GET(new NextRequest("http://x/api/bot/tick", { headers: { authorization: "Bearer test-cron-secret" } }))).status, 200);
  const hook = await import("@/app/api/bot/telegram/route");
  const body = JSON.stringify({ message: { chat: { id: 717526393 }, text: "/next" } });
  assert.equal((await hook.POST(new NextRequest("http://x/api/bot/telegram", { method: "POST", body }))).status, 401);
  assert.equal((await hook.POST(new NextRequest("http://x/api/bot/telegram", { method: "POST", body, headers: { "x-telegram-bot-api-secret-token": "nope" } }))).status, 401);
  assert.equal((await hook.POST(new NextRequest("http://x/api/bot/telegram", { method: "POST", body, headers: { "x-telegram-bot-api-secret-token": "test-webhook-secret" } }))).status, 200);
  // .ics: signed link only
  const ics = await import("@/app/api/bot/ics/route");
  const kp = (await db.lead.findUniqueOrThrow({ where: { id: m.id } })).kpAt!.getTime();
  assert.equal((await ics.GET(new NextRequest(`http://x/api/bot/ics?lead=${m.id}&t=${kp}&sig=bad`))).status, 401);
  const okIcs = await ics.GET(new NextRequest(`http://x/api/bot/ics?lead=${m.id}&t=${kp}&sig=${B.icsSig(m.id, kp)}`));
  assert.equal(okIcs.status, 200);
  assert.match(await okIcs.text(), /BEGIN:VCALENDAR/);

  // new lead → the owner's message (the group helper has no token here → silent)
  reset();
  const { intakeLead, parseIntake } = await import("@/lib/leadIntakeServer");
  await intakeLead(parseIntake({ name: "Марія", phone: "+380990000009", source: "Контекст" }), "webhook");
  assert.ok(texts().some((t) => /Новий лід #\d+/.test(t) && /<code>\+380990000009<\/code>/.test(t)));

  assert.equal(await rollbackMute(muted), 1);
  B.setTelegramTransport(null);
});
