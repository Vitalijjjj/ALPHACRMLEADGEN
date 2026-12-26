// «Стрічка» ліда: записи розмов, повідомлення месенджерів, перегляди КП, кліки кнопок зв'язку, стадії — одна хронологія + фільтр.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { callItem, classifyActivity, kpItems, mergeFeed, messageItem, parseFeedKinds } from "@/lib/leadFeed";

const t = (iso: string) => new Date(`${iso}Z`);

test("timeline records: stage, contact button, note; the technical «Лід створено зі статусом» is hidden", () => {
  assert.deepEqual(classifyActivity({ id: "1", type: "STATUS_CHANGE", content: "Статус змінено: QUALIFIED → PROPOSAL", createdAt: t("2026-12-20T10:00:00") })?.meta, { from: "QUALIFIED", to: "PROPOSAL" });
  assert.equal(classifyActivity({ id: "2", type: "MESSAGE", content: "Написав у Telegram · шаблон «Перше»", createdAt: t("2026-12-20T10:00:00") })?.kind, "contact");
  assert.equal(classifyActivity({ id: "3", type: "CALL", content: "Подзвонив", createdAt: t("2026-12-20T10:00:00") })?.kind, "contact");
  assert.equal(classifyActivity({ id: "4", type: "NOTE", content: "КП опубліковано", createdAt: t("2026-12-20T10:00:00") })?.kind, "note");
  assert.equal(classifyActivity({ id: "5", type: "STATUS_CHANGE", content: "Лід створено зі статусом: NEW_LEAD", createdAt: t("2026-12-20T10:00:00") }), null);
});

test("recording / message items; КП: one item per visit, contact clicks of the client go to «Кнопки зв'язку»", () => {
  const c = callItem({ id: "c1", source: "record", status: "done", durationSec: 75, text: "Добрий   день", createdAt: t("2026-12-20T09:00:00") });
  assert.equal(c.title, "Запис розмови · 1:15");
  assert.equal(c.text, "Добрий день");
  assert.match(callItem({ id: "c2", source: "upload", status: "processing", durationSec: null, text: null, createdAt: t("2026-12-20T09:00:00") }).title, /розпізнається/);
  const m = messageItem({ id: "m1", channel: "telegram", direction: "in", text: "", fileName: "brief.pdf", status: "received", createdAt: t("2026-12-20T09:00:00") });
  assert.deepEqual([m.title, m.text, m.meta?.direction], ["Telegram · клієнт", "[файл] brief.pdf", "in"]);
  assert.equal(messageItem({ id: "m2", channel: "whatsapp", direction: "out", text: "secret", fileName: null, status: "sent", createdAt: t("2026-12-20T09:00:00"), deletedAt: t("2026-12-20T09:01:00") }).text, "повідомлення видалено");
  const kp = kpItems([
    { id: "e1", kind: "open", slide: null, sec: null, target: null, device: "mobile", sid: "s1", at: t("2026-12-21T10:00:00") },
    { id: "e2", kind: "slide", slide: 1, sec: 20, target: null, device: "mobile", sid: "s1", at: t("2026-12-21T10:00:20") },
    { id: "e3", kind: "slide", slide: 9, sec: 50, target: null, device: "mobile", sid: "s1", at: t("2026-12-21T10:02:00") },
    { id: "e4", kind: "click", slide: 10, sec: null, target: "telegram", device: "mobile", sid: "s1", at: t("2026-12-21T10:03:00") },
    { id: "e5", kind: "click", slide: 5, sec: null, target: "case", device: "mobile", sid: "s1", at: t("2026-12-21T10:01:00") },
    { id: "e6", kind: "open", slide: null, sec: null, target: null, device: "desktop", sid: "s2", at: t("2026-12-22T18:00:00") },
  ], 10);
  const visits = kp.filter((i) => i.title === "Переглянув КП");
  assert.equal(visits.length, 2, "two visits");
  assert.equal(visits.find((v) => v.id === "kv:s1")?.text, "догорнув до слайда 9 з 10, 1 хв, з телефона");
  assert.equal(visits.find((v) => v.id === "kv:s2")?.text, "догорнув до слайда 1 з 10, з компʼютера");
  assert.deepEqual(kp.filter((i) => i.kind === "contact").map((i) => i.text), ["Telegram"]);
  assert.deepEqual(kp.filter((i) => i.title === "Клік у КП").map((i) => i.text), ["кейс"]);
});

test("merge: newest first, filter by type; unknown filter values are ignored", () => {
  const items = [
    { id: "a", kind: "stage" as const, at: "2026-12-20T10:00:00.000Z", title: "", text: "" },
    { id: "b", kind: "message" as const, at: "2026-12-22T10:00:00.000Z", title: "", text: "" },
    { id: "c", kind: "call" as const, at: "2026-12-21T10:00:00.000Z", title: "", text: "" },
  ];
  assert.deepEqual(mergeFeed(items).map((i) => i.id), ["b", "c", "a"]);
  assert.deepEqual(mergeFeed(items, ["call", "stage"]).map((i) => i.id), ["c", "a"]);
  assert.deepEqual(parseFeedKinds("call,nope, stage"), ["call", "stage"]);
  assert.deepEqual(parseFeedKinds(null), []);
});

const url = process.env.DATABASE_URL ?? "";
const on = process.env.TEST_DB === "1" && /@(localhost|127\.0\.0\.1)[:/][^/]*\/[\w]+_test$/.test(url);
const skip = on ? false : "set TEST_DB=1 with a local DATABASE_URL of a database whose name ends with _test";
after(async () => { if (on) { const { db } = await import("@/lib/db"); await db.$disconnect(); } });

test("DB: all sources in one chronology; a personal account hidden from the viewer stays out", { skip }, async () => {
  (process.env as Record<string, string>).NODE_ENV = "test";
  const { db, ensureSchema } = await import("@/lib/db");
  await ensureSchema();
  const { ensureChatSchema } = await import("@/lib/messenger/schema");
  await ensureChatSchema();
  const { ensureVoiceSchema } = await import("@/lib/voiceServer");
  await ensureVoiceSchema();
  const { ensureKpSchema } = await import("@/lib/kpServer");
  await ensureKpSchema();
  await db.$executeRawUnsafe(`TRUNCATE "Lead", "Activity", "ChatAccount", "ChatMessage", "LeadCall", "KpPage", "KpEvent" CASCADE`);
  const lead = await db.lead.create({ data: { name: "Олена", status: "PROPOSAL", tags: [], usedServices: [], customFields: {} } });
  await db.activity.create({ data: { leadId: lead.id, type: "STATUS_CHANGE", content: "Статус змінено: QUALIFIED → PROPOSAL", createdAt: t("2026-12-20T10:00:00") } });
  await db.activity.create({ data: { leadId: lead.id, type: "MESSAGE", content: "Написав у WhatsApp", createdAt: t("2026-12-20T11:00:00") } });
  await db.$executeRaw`INSERT INTO "LeadCall" ("id","leadId","source","status","durationSec","text","createdAt") VALUES ('call1', ${lead.id}, 'record', 'done', 60, 'Розмова про сайт', ${t("2026-12-20T12:00:00")})`;
  const work = await db.chatAccount.create({ data: { channel: "telegram", title: "Робочий", status: "ready" } });
  const personal = await db.chatAccount.create({ data: { channel: "telegram", title: "Особистий", status: "ready", userIds: JSON.stringify(["someone-else"]) } });
  await db.chatMessage.create({ data: { accountId: work.id, channel: "telegram", peer: "1", direction: "in", text: "Добрий день", status: "received", dealId: lead.id, createdAt: t("2026-12-20T13:00:00") } });
  await db.chatMessage.create({ data: { accountId: personal.id, channel: "telegram", peer: "1", direction: "in", text: "особисте", status: "received", dealId: lead.id, createdAt: t("2026-12-20T13:30:00") } });
  await db.$executeRaw`INSERT INTO "KpPage" ("leadId","slug","status","slides") VALUES (${lead.id}, ${"S".repeat(40)}, 'published', '["cover","task","price"]'::jsonb)`;
  await db.$executeRaw`INSERT INTO "KpEvent" ("id","slug","leadId","kind","slide","device","sid","at") VALUES ('k1', ${"S".repeat(40)}, ${lead.id}, 'open', 1, 'desktop', 'v1', ${t("2026-12-21T09:00:00")})`;
  await db.$executeRaw`INSERT INTO "KpEvent" ("id","slug","leadId","kind","slide","target","device","sid","at") VALUES ('k2', ${"S".repeat(40)}, ${lead.id}, 'click', 3, 'discuss', 'desktop', 'v1', ${t("2026-12-21T09:05:00")})`;
  const { leadFeed } = await import("@/lib/leadFeedServer");
  const access = { userId: "owner", isAdmin: true, isBot: false } as Parameters<typeof leadFeed>[0];
  const { items: all, hasMore } = await leadFeed(access, lead.id);
  assert.equal(hasMore, false);
  assert.deepEqual(all.map((i) => i.kind), ["contact", "kp", "message", "call", "contact", "stage"]);
  assert.ok(!all.some((i) => i.text === "особисте"), "a personal account closed to the viewer is not in the feed");
  assert.deepEqual((await leadFeed(access, lead.id, ["kp"])).items.map((i) => i.text), ["догорнув до слайда 1 з 3, з компʼютера"]);
  assert.deepEqual((await leadFeed(access, lead.id, ["contact"])).items.map((i) => i.text), ["«Обговорити»", "Написав у WhatsApp"]);
  // pages: 2 newest, then at-or-older than the last shown (inclusive: same-second events are never skipped); the client drops repeats by id → no gaps, no repeats
  const p1 = await leadFeed(access, lead.id, [], { limit: 2 });
  assert.equal(p1.items.length, 2); assert.equal(p1.hasMore, true);
  const p2 = await leadFeed(access, lead.id, [], { limit: 2, before: new Date(p1.items[1].at) });
  const p3 = await leadFeed(access, lead.id, [], { limit: 10, before: new Date(p2.items[p2.items.length - 1].at) });
  const pagedUniq = [...p1.items, ...p2.items, ...p3.items].filter((x, i, a) => a.findIndex((y) => y.id === x.id) === i);
  assert.deepEqual(pagedUniq.map((i) => i.id), all.map((i) => i.id));
  assert.equal(p3.hasMore, false);
});
