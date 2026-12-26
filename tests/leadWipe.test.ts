// «Видалити переписку і записи цього клієнта»: лише власник, підтвердження назвою ліда; стирає повідомлення, файли, записи,
// транскрипти, AI-розбори, трекінг КП, пуші й нотатки з вмістом; лід лишається; у журналі змін — запис без вмісту.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { wipeConfirmOk, wipeConfirmText } from "@/lib/leadWipeServer";

test("confirmation: the lead's name (spaces / case ignored) or «Угода #N» when it has none", () => {
  assert.equal(wipeConfirmText({ name: " Олена ", number: 7 }), "Олена");
  assert.equal(wipeConfirmText({ name: "", number: 7 }), "Угода #7");
  assert.ok(wipeConfirmOk({ name: "Олена  Квіти", number: 1 }, " олена квіти "));
  assert.ok(!wipeConfirmOk({ name: "Олена", number: 1 }, "Олен"));
  assert.ok(!wipeConfirmOk({ name: "Олена", number: 1 }, undefined));
  assert.ok(!wipeConfirmOk({ name: "", number: 1 }, ""), "an empty confirmation never passes");
});

const url = process.env.DATABASE_URL ?? "";
const on = process.env.TEST_DB === "1" && /@(localhost|127\.0\.0\.1)[:/][^/]*\/[\w]+_test$/.test(url);
const skip = on ? false : "set TEST_DB=1 with a local DATABASE_URL of a database whose name ends with _test";
after(async () => { if (on) { const { db } = await import("@/lib/db"); await db.$disconnect(); } });

test("DB: owner only, name confirmation, everything about the client erased, the lead and other leads stay, audit without content", { skip }, async () => {
  (process.env as Record<string, string>).NODE_ENV = "test";
  const { db, ensureSchema } = await import("@/lib/db");
  await ensureSchema();
  await (await import("@/lib/messenger/schema")).ensureChatSchema();
  await (await import("@/lib/voiceServer")).ensureVoiceSchema();
  await (await import("@/lib/kpServer")).ensureKpSchema();
  await (await import("@/lib/botOutboxServer")).ensureOutbox();
  await (await import("@/lib/auditLogServer")).ensureAudit();
  await db.$executeRawUnsafe(`TRUNCATE "Lead", "Activity", "ChatAccount", "ChatMessage", "ChatFile", "LeadCall", "CallAnalysis", "KpPage", "KpEvent", "BotOutbox", "AuditLog" CASCADE`);
  const lead = await db.lead.create({ data: { name: "Олена", projectName: "Квіткова Лавка", status: "PROPOSAL", tags: [], usedServices: [], customFields: {} } });
  const other = await db.lead.create({ data: { name: "Ігор", status: "NEW_LEAD", tags: [], usedServices: [], customFields: {} } });
  const acc = await db.chatAccount.create({ data: { channel: "telegram", title: "Робочий", status: "ready" } });
  const f1 = await db.chatFile.create({ data: { name: "brief.pdf", mime: "application/pdf", size: 3, data: Buffer.from("abc") } });
  const shared = await db.chatFile.create({ data: { name: "price.pdf", mime: "application/pdf", size: 3, data: Buffer.from("abc") } });
  await db.chatMessage.create({ data: { accountId: acc.id, channel: "telegram", peer: "1", direction: "in", text: "секретне повідомлення", status: "received", dealId: lead.id, fileId: f1.id } });
  await db.chatMessage.create({ data: { accountId: acc.id, channel: "telegram", peer: "1", direction: "out", text: "наш прайс", status: "sent", dealId: lead.id, fileId: shared.id } });
  await db.chatMessage.create({ data: { accountId: acc.id, channel: "telegram", peer: "2", direction: "out", text: "наш прайс", status: "sent", dealId: other.id, fileId: shared.id } });
  await db.$executeRaw`INSERT INTO "LeadCall" ("id","leadId","source","status","text") VALUES ('call_aaaaaaaaaaaaaaaaaaaaaaaa', ${lead.id}, 'record', 'done', 'транскрипт розмови')`;
  await db.$executeRaw`INSERT INTO "CallAnalysis" ("id","callId","leadId","data") VALUES ('an1', 'call_aaaaaaaaaaaaaaaaaaaaaaaa', ${lead.id}, '{"summary":"x"}'::jsonb)`;
  await db.$executeRaw`INSERT INTO "KpPage" ("leadId","slug","status") VALUES (${lead.id}, ${"S".repeat(40)}, 'published')`;
  await db.$executeRaw`INSERT INTO "KpEvent" ("id","slug","leadId","kind") VALUES ('k1', ${"S".repeat(40)}, ${lead.id}, 'open')`;
  await db.$executeRaw`INSERT INTO "BotOutbox" ("id","type","payload") VALUES ('o1', 'chat.message', ${JSON.stringify({ recipients: [], lead: { id: lead.id }, text: "Олена: секретне" })}::jsonb), ('o2', 'chat.message', ${JSON.stringify({ recipients: [], lead: { id: other.id }, text: "Ігор: x" })}::jsonb), ('o3', 'kp.opened', ${JSON.stringify({ recipients: [], lead: { id: lead.id } })}::jsonb)`;
  await db.activity.create({ data: { leadId: lead.id, type: "NOTE", content: "Підсумок розмови (AI, підтверджено): секрет" } });
  await db.activity.create({ data: { leadId: lead.id, type: "STATUS_CHANGE", content: "Статус змінено: QUALIFIED → PROPOSAL" } });

  // the route: a non-owner → 403; a wrong name → 422, nothing erased
  const { NextRequest } = await import("next/server");
  const A = await import("@/lib/messenger/adapter");
  const route = await import("@/app/api/leads/[id]/wipe/route");
  const call = (confirm: string) => route.POST(new NextRequest(`http://crm.test/api/leads/${lead.id}/wipe`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ confirm }) }), { params: Promise.resolve({ id: lead.id }) });
  const settings = await (await import("@/lib/crmSettingsServer")).getCrmSettings();
  const base = { email: "x@example.com", roleId: "r", roleName: "Роль", pages: [], notify: [], funnels: {} };
  A.setChatAccessForTests(async () => null);
  assert.equal((await call("Олена")).status, 401, "no login");
  A.setChatAccessForTests(async () => ({ crm: { ...base, owner: false, userId: "m", name: "Менеджер" }, settings }));
  assert.equal((await call("Олена")).status, 403, "a manager cannot erase");
  A.setChatAccessForTests(async () => ({ crm: { ...base, owner: true, userId: "owner", name: "Артур" }, settings }));
  assert.equal((await call("Олен")).status, 422, "the name must match");
  assert.equal(await db.chatMessage.count({ where: { dealId: lead.id } }), 2, "nothing erased on a wrong name");
  assert.equal((await call("олена")).status, 200);
  assert.equal(await db.chatMessage.count({ where: { dealId: lead.id } }), 0, "messages erased");
  assert.equal(await db.chatFile.count({ where: { id: f1.id } }), 0, "the client's file erased");
  assert.equal(await db.chatFile.count({ where: { id: shared.id } }), 1, "a file another conversation still uses stays");
  assert.equal(await db.chatMessage.count({ where: { dealId: other.id } }), 1, "another lead untouched");
  assert.equal((await db.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM "LeadCall" WHERE "leadId" = ${lead.id}`)[0].n, 0, "recordings / transcripts erased");
  assert.equal((await db.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM "CallAnalysis"`)[0].n, 0, "AI analyses erased");
  assert.equal((await db.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM "KpEvent"`)[0].n, 0, "КП tracking erased");
  assert.equal((await db.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM "KpPage"`)[0].n, 1, "the КП itself stays");
  assert.deepEqual((await db.$queryRaw<{ id: string }[]>`SELECT "id" FROM "BotOutbox" ORDER BY "id"`).map((r) => r.id), ["o2", "o3"], "pushes with the client's text erased");
  assert.deepEqual((await db.activity.findMany({ where: { leadId: lead.id } })).map((a) => a.type), ["STATUS_CHANGE"], "notes quoting the conversation erased, the stage history stays");
  assert.ok(await db.lead.findUnique({ where: { id: lead.id } }), "the lead stays");
  const audit = await db.$queryRaw<{ summary: string; action: string; changes: unknown[] }[]>`SELECT "summary","action","changes" FROM "AuditLog" WHERE "leadId" = ${lead.id}`;
  assert.equal(audit.length, 1);
  assert.equal(audit[0].action, "delete");
  assert.match(audit[0].summary, /^Видалено переписку і записи клієнта на його запит: повідомлень 2, файлів 1, записів розмов 1, AI-розборів 1, подій КП 1$/);
  assert.ok(!/секрет|транскрипт|прайс/.test(JSON.stringify(audit)), "no content in the change log");
});
