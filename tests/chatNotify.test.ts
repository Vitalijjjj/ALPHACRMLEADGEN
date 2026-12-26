// Сповіщення про нове повідомлення клієнта: текст пушу, тихі години 22:00–08:00 (крім «Попередньо погоджено» / «Інвойс»),
// один пуш на сплеск повідомлень, вночі — один пуш на клієнта о 08:00. DB-частина — на ЛОКАЛЬНІЙ базі *_test (TEST_DB=1).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { chatPushPlan, chatPushText } from "@/lib/chatNotify";

const TZ = "Europe/Kyiv";
const kyiv = (iso: string) => new Date(`${iso}+02:00`); // December: Kyiv = UTC+2

test("push text: «Олена (Квіткова Лавка): текст…», long text cut on a word, a file without text", () => {
  assert.equal(chatPushText({ name: "Олена", projectName: "Квіткова Лавка" }, "Добрий день!"), "Олена (Квіткова Лавка): Добрий день!");
  assert.equal(chatPushText({ name: "Олена", projectName: null }, "  Привіт \n ще  "), "Олена: Привіт ще");
  assert.equal(chatPushText({ name: "Олена", projectName: "Олена" }, "x"), "Олена: x", "no «Олена (Олена)»");
  assert.equal(chatPushText({ name: "Олена" }, "", "brief.pdf"), "Олена: [файл] brief.pdf");
  const long = chatPushText({ name: "О" }, "слово ".repeat(60), null, 40);
  assert.ok(long.endsWith("…") && long.length <= 44, long);
  assert.ok(!/\sслов…$/.test(long), "cut on a whole word");
});

test("quiet hours 22:00–08:00: no push at night (one per client at 08:00), hot stages always; Instagram — no push", () => {
  const day = chatPushPlan({ now: kyiv("2026-12-25T14:00:00"), tz: TZ, leadId: "L1", status: "NEW_LEAD", channel: "telegram" })!;
  assert.equal(day.night, false);
  assert.equal(day.dueAt.toISOString(), kyiv("2026-12-25T14:00:00").toISOString());
  // the same client again 30 s later → the same key (one push per 2 min)
  const again = chatPushPlan({ now: kyiv("2026-12-25T14:00:30"), tz: TZ, leadId: "L1", status: "NEW_LEAD", channel: "whatsapp" })!;
  assert.equal(again.key, day.key);
  const later = chatPushPlan({ now: kyiv("2026-12-25T14:03:00"), tz: TZ, leadId: "L1", status: "NEW_LEAD", channel: "telegram" })!;
  assert.notEqual(later.key, day.key);
  // 22:00 is quiet, 21:59 is not, 08:00 is not
  assert.equal(chatPushPlan({ now: kyiv("2026-12-25T21:59:00"), tz: TZ, leadId: "L1", status: "NEW_LEAD", channel: "telegram" })!.night, false);
  assert.equal(chatPushPlan({ now: kyiv("2026-12-26T08:00:00"), tz: TZ, leadId: "L1", status: "NEW_LEAD", channel: "telegram" })!.night, false);
  const n1 = chatPushPlan({ now: kyiv("2026-12-25T22:00:00"), tz: TZ, leadId: "L1", status: "NEW_LEAD", channel: "telegram" })!;
  const n2 = chatPushPlan({ now: kyiv("2026-12-26T03:40:00"), tz: TZ, leadId: "L1", status: "QUALIFIED", channel: "telegram" })!;
  assert.ok(n1.night && n2.night);
  assert.equal(n1.dueAt.toISOString(), kyiv("2026-12-26T08:00:00").toISOString(), "before midnight → tomorrow 08:00");
  assert.equal(n2.dueAt.toISOString(), kyiv("2026-12-26T08:00:00").toISOString(), "after midnight → today 08:00");
  assert.equal(n1.key, n2.key, "one night push per client");
  // hot stages ignore the quiet hours
  for (const status of ["PRE_AGREED", "INVOICE"]) {
    const p = chatPushPlan({ now: kyiv("2026-12-26T03:40:00"), tz: TZ, leadId: "L1", status, channel: "telegram" })!;
    assert.equal(p.night, false, status);
    assert.equal(p.dueAt.toISOString(), kyiv("2026-12-26T03:40:00").toISOString());
  }
  assert.equal(chatPushPlan({ now: kyiv("2026-12-25T14:00:00"), tz: TZ, leadId: "L1", status: "NEW_LEAD", channel: "instagram" }), null);
});

const url = process.env.DATABASE_URL ?? "";
const on = process.env.TEST_DB === "1" && /@(localhost|127\.0\.0\.1)[:/][^/]*\/[\w]+_test$/.test(url);
const skip = on ? false : "set TEST_DB=1 with a local DATABASE_URL of a database whose name ends with _test";
after(async () => { if (on) { const { db } = await import("@/lib/db"); await db.$disconnect(); } });

test("a client message from the worker → one chat.message push to the owner; a repeat / history / our own message → none; counter", { skip }, async () => {
  (process.env as Record<string, string>).NODE_ENV = "test";
  process.env.CHAT_SECRET_KEY = "test-chat-secret-key-0123456789abcdef";
  process.env.APP_URL = "https://crm.example.com";
  const { db, ensureSchema } = await import("@/lib/db");
  await ensureSchema();
  const { ensureChatSchema } = await import("@/lib/messenger/schema");
  await ensureChatSchema();
  const { ensureOutbox } = await import("@/lib/botOutboxServer");
  await ensureOutbox();
  await db.$executeRawUnsafe(`TRUNCATE "Lead", "Setting", "Activity", "BotOutbox", "ChatAccount", "ChatMessage", "ChatRead" CASCADE`);
  await db.setting.create({ data: { key: "ownerBot", value: { enabled: true } } });
  const C = await import("@/lib/messenger/chat");
  const hot = await db.lead.create({ data: { name: "Олена", projectName: "Квіткова Лавка", telegram: "@olena_flowers_test", status: "INVOICE", tags: [], usedServices: [], customFields: {} } });
  const tg = await db.chatAccount.create({ data: { channel: "telegram", title: "Тестовий Telegram", phone: "+380500000001", status: "ready" } });
  const ev = { type: "message", accountId: tg.id, externalId: "m1", peer: "5551", peerName: "Олена", peerUsername: "olena_flowers_test", direction: "in", text: "Добрий день! Хочу уточнити терміни сайту." } as const;
  await C.ingestEvent({ ...ev });
  await C.ingestEvent({ ...ev }); // the worker sent the same message again
  await C.ingestEvent({ ...ev, externalId: "m0", history: true, text: "стара переписка" });
  await C.ingestEvent({ ...ev, externalId: "m2", direction: "out", text: "Вітаю!" });
  const rows = await db.$queryRaw<{ type: string; payload: { text: string; channel: string; lead: { name: string }; night: boolean }; dueAt: Date }[]>`SELECT "type","payload","dueAt" FROM "BotOutbox"`;
  assert.equal(rows.length, 1, "one push");
  assert.equal(rows[0].type, "chat.message");
  assert.equal(rows[0].payload.text, "Олена (Квіткова Лавка): Добрий день! Хочу уточнити терміни сайту.");
  assert.equal(rows[0].payload.channel, "telegram");
  assert.equal(rows[0].payload.night, false, "«Інвойс» — pushed even in the quiet hours");
  assert.ok(Math.abs(rows[0].dueAt.getTime() - Date.now()) < 60_000);
  // the counter: 1 unread for the owner until the chat is opened (markRead)
  const unread = await C.unreadFor("owner");
  assert.equal(unread.reduce((s, r) => s + r.count, 0), 1, "history is read, our own message is not counted");
  assert.equal(unread[0].dealId, hot.id);
  await C.markRead("owner", [{ accountId: tg.id, peer: "5551" }]);
  assert.equal((await C.unreadFor("owner")).length, 0);
  // the owner bot is off → no push
  await db.setting.update({ where: { key: "ownerBot" }, data: { value: { enabled: false } } });
  await C.ingestEvent({ ...ev, externalId: "m3", text: "ще одне" });
  assert.equal((await db.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM "BotOutbox"`)[0].n, 1);
});
