// «Включно з групами і гілками» (ChatAccount.saveGroups) на ЛОКАЛЬНІЙ тестовій базі (_test; TRUNCATE). Сервіс месенджерів імітується
// тими самими JSON-подіями sync, що й messenger-kit/worker. Жодних справжніх акаунтів і мережі.
import { test, after } from "node:test";
import assert from "node:assert/strict";

(process.env as Record<string, string>).NODE_ENV = "test";
const url = process.env.DATABASE_URL ?? "";
const on = process.env.TEST_DB === "1" && /@(localhost|127\.0\.0\.1)[:/][^/]*\/[\w]+_test$/.test(url);
const skip = on ? false : "set TEST_DB=1 with a local DATABASE_URL of a database whose name ends with _test";
after(async () => { if (on) { const { db } = await import("@/lib/db"); await db.$disconnect(); } });

const SECRET = "test-chat-worker-secret-0123456789";
let who: "owner" | null = null;

test("saveGroups: лише з saveAll і лише Telegram; групи й теми — окремі гілки «Без ліда»; прив’язка теми / усієї групи; відповідь у ту саму тему; інші акаунти без змін", { skip }, async () => {
  process.env.CHAT_WORKER_SECRET = SECRET;
  process.env.CHAT_SECRET_KEY = "test-chat-secret-key-0123456789abcdef";
  const { db, ensureSchema } = await import("@/lib/db");
  await ensureSchema();
  const { ensureChatSchema } = await import("@/lib/messenger/schema");
  await ensureChatSchema();
  await db.$executeRawUnsafe(`TRUNCATE "Lead", "Setting", "Activity", "ChatAccount", "ChatMessage", "ChatFile", "ChatRead", "ChatAvatar", "ChatSetting", "ChatRateHit" CASCADE`);
  await db.$executeRawUnsafe(`DELETE FROM "AuditLog"`).catch(() => {});
  const { getCrmSettings } = await import("@/lib/crmSettingsServer");
  const settings = await getCrmSettings();
  const A = await import("@/lib/messenger/adapter");
  const base = { email: "x@example.com", roleId: "r", roleName: "Роль", pages: [], notify: [] };
  A.setChatAccessForTests(async () => (who === "owner" ? { crm: { ...base, owner: true, userId: "owner", name: "Артур", funnels: {} }, settings } : null));
  const { NextRequest } = await import("next/server");
  const sync = await import("@/app/api/chat/worker/sync/route");
  const unl = await import("@/app/api/chat/unlinked/route");
  const account = await import("@/app/api/chat/accounts/[id]/route");
  const dealChat = await import("@/app/api/chat/deal/[id]/route");
  const C = await import("@/lib/messenger/chat");
  const json = (u: string, method: string, body: unknown) => new NextRequest(`http://crm.test${u}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const patch = (id: string, body: unknown) => account.PATCH(json(`/api/chat/accounts/${id}`, "PATCH", body), { params: Promise.resolve({ id }) });
  type SyncOut = { accounts: { id: string; saveAll: boolean; saveGroups: boolean }[]; linkedChats: { accountId: string; peer: string }[]; outbox: { id: string; peer: string; topicId?: number }[] };
  const worker = async (body: Record<string, unknown>) => {
    const r = await sync.POST(new NextRequest("http://crm.test/api/chat/worker/sync", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${SECRET}` }, body: JSON.stringify({ accounts: [], events: [], caps: [], ...body }) }));
    assert.equal(r.status, 200);
    return r.json() as Promise<SyncOut>;
  };
  const G = "-1001234";
  const gmsg = (accountId: string, n: number, o: Record<string, unknown> = {}) => ({ type: "message", accountId, externalId: `${G}_${n}`, peer: G, peerName: "Будівельники", group: true, senderName: "Оксана", direction: "in", text: `у групі ${n}`, at: new Date(Date.now() + n * 1000).toISOString(), ...o });
  const count = (where: object) => db.chatMessage.count({ where });
  who = "owner";

  const work = await db.chatAccount.create({ data: { channel: "telegram", title: "Telegram kapch0niy_work", status: "ready" } });
  const seo = await db.chatAccount.create({ data: { channel: "telegram", title: "Артур СЕО", status: "ready" } });
  const wa = await db.chatAccount.create({ data: { channel: "whatsapp", title: "WhatsApp", status: "ready" } });
  assert.equal(seo.saveGroups, false, "default: off");

  // ── the switch: Telegram only, only with saveAll; switching saveAll off clears it ──
  assert.equal((await patch(seo.id, { saveGroups: true })).status, 400, "not without «усі особисті»");
  assert.equal((await patch(wa.id, { saveGroups: true })).status, 400, "WhatsApp — no");
  assert.equal((await patch(seo.id, { saveAll: true })).status, 200);
  assert.equal((await patch(seo.id, { saveGroups: true })).status, 200);
  let out = await worker({});
  assert.deepEqual(out.accounts.filter((a) => a.saveGroups).map((a) => a.id), [seo.id], "only «Артур СЕО» imports groups");

  // ── on: a group with topics — every topic is its own thread; other accounts drop the same group ──
  await worker({ events: [
    gmsg(seo.id, 1, { history: true }),                                         // no topic / «Загальна»
    gmsg(seo.id, 2, { topicId: 5, topicTitle: "Кошторис", history: true }),
    gmsg(seo.id, 3, { topicId: 5, topicTitle: "Кошторис", direction: "out", senderName: null }),
    gmsg(seo.id, 4, { topicId: 7, topicTitle: "Фото об’єкта", senderName: "Богдан" }),
    gmsg(work.id, 5, { topicId: 5 }), gmsg(wa.id, 6),
  ] });
  assert.equal(await count({ accountId: seo.id, isGroup: true, dealId: null }), 4);
  assert.equal(await count({ accountId: { in: [work.id, wa.id] } }), 0, "kapch0niy_work and WhatsApp: no groups, no strangers");
  assert.equal(await db.lead.count(), 0, "no lead is created");
  assert.equal((await C.unreadFor("owner")).length, 0, "groups «Без ліда» do not feed the unread counters");
  const list = (await (await unl.GET(new NextRequest("http://crm.test/api/chat/unlinked"))).json()).threads as { peer: string; topic: string; topicTitle: string | null; group: boolean; count: number; name: string; lastText: string }[];
  assert.deepEqual(list.map((t) => [t.topic, t.topicTitle, t.count]).sort(), [["", null, 1], ["5", "Кошторис", 2], ["7", "Фото об’єкта", 1]]);
  assert.ok(list.every((t) => t.group && t.name === "Будівельники"));
  assert.match(list.find((t) => t.topic === "7")!.lastText, /^Богдан: /, "the sender is shown");
  const topicMsgs = (await (await unl.GET(new NextRequest(`http://crm.test/api/chat/unlinked?accountId=${seo.id}&peer=${G}&topic=5`))).json()).messages as { senderName: string | null }[];
  assert.equal(topicMsgs.length, 2, "one topic — only its messages");

  // ── link one topic: its history moves, new messages of that topic follow; other topics stay «Без ліда» ──
  const lead = await db.lead.create({ data: { name: "Оксана", status: "NEW_LEAD", tags: [], usedServices: [], customFields: {} } });
  assert.equal((await unl.POST(json("/api/chat/unlinked", "POST", { action: "link", accountId: seo.id, peer: G, leadId: lead.id }))).status, 400, "a group needs a scope");
  assert.equal((await unl.POST(json("/api/chat/unlinked", "POST", { action: "link", accountId: seo.id, peer: G, leadId: lead.id, scope: "topic", topic: "5" }))).status, 200);
  assert.equal(await count({ dealId: lead.id }), 2);
  await worker({ events: [gmsg(seo.id, 7, { topicId: 5, topicTitle: "Кошторис" }), gmsg(seo.id, 8, { topicId: 7 })] });
  assert.equal(await count({ dealId: lead.id }), 3, "the new message of the linked topic lands in the card");
  assert.equal(await count({ topicId: "7", dealId: null }), 2);

  // ── the card: the topic is its own tab «Група · тема»; a reply goes to the same topic; sender names shown ──
  const card = await (await dealChat.GET(new NextRequest(`http://crm.test/api/chat/deal/${lead.id}?people=1`), { params: Promise.resolve({ id: lead.id }) })).json() as { people: { id: string; name: string; sub: string }[] };
  const tab = card.people.find((p) => p.sub === "Група · тема");
  assert.ok(tab, "group topic tab");
  assert.equal(tab!.name, "Будівельники · Кошторис");
  const view = await (await dealChat.GET(new NextRequest(`http://crm.test/api/chat/deal/${lead.id}?contact=${encodeURIComponent(tab!.id)}`), { params: Promise.resolve({ id: lead.id }) })).json() as { messages: { peerName: string; group: boolean; direction: string }[] };
  assert.ok(view.messages.length === 3 && view.messages.every((m) => m.group));
  assert.equal(view.messages.find((m) => m.direction === "in")?.peerName, "Оксана");
  assert.equal((await dealChat.POST(json(`/api/chat/deal/${lead.id}`, "POST", { accountId: work.id, text: "не туди", contactId: tab!.id }), { params: Promise.resolve({ id: lead.id }) })).status, 400, "only from the account that is in the group");
  const sent = await dealChat.POST(json(`/api/chat/deal/${lead.id}`, "POST", { accountId: seo.id, text: "відповідь у тему", contactId: tab!.id }), { params: Promise.resolve({ id: lead.id }) });
  assert.equal(sent.status, 201);
  out = await worker({});
  const ob = out.outbox.find((m) => m.peer === G);
  assert.equal(ob?.topicId, 5, "the worker gets the topic → the reply goes to the same topic");

  // ── link the whole group to another lead: the rest of the group goes there; the topic already linked stays ──
  const lead2 = await db.lead.create({ data: { name: "Будівельна компанія", status: "NEW_LEAD", tags: [], usedServices: [], customFields: {} } });
  assert.equal((await unl.POST(json("/api/chat/unlinked", "POST", { action: "link", accountId: seo.id, peer: G, leadId: lead2.id, scope: "group" }))).status, 200);
  assert.equal(await count({ dealId: lead2.id }), 3, "no-topic + topic 7 (2)");
  await worker({ events: [gmsg(seo.id, 9, { topicId: 9, topicTitle: "Нова тема" }), gmsg(seo.id, 10, { topicId: 5 })] });
  assert.equal(await count({ dealId: lead2.id }), 4, "a new topic of a linked group → its lead");
  assert.equal(await count({ dealId: lead.id, direction: "in" }), 3, "the separately linked topic keeps its lead");
  const note = await db.activity.findFirst({ where: { leadId: lead2.id }, select: { content: true } });
  assert.match(note?.content ?? "", /Групу .* 3 повідомлень/);
  assert.doesNotMatch(note?.content ?? "", /у групі/, "counts only, no text");

  // ── a topic title that comes later (a repeat of an already stored message) renames the whole thread ──
  await worker({ events: [gmsg(seo.id, 4, { topicId: 7, topicTitle: "Фото об’єкта (нове)" })] });
  assert.equal(await count({ topicId: "7", topicTitle: "Фото об’єкта (нове)" }), await count({ topicId: "7" }));

  // ── switches off: unlinked groups stop; a linked group keeps flowing (the worker is told to listen to it) ──
  await patch(seo.id, { saveAll: false });
  assert.equal((await db.chatAccount.findUnique({ where: { id: seo.id } }))?.saveGroups, false, "saveAll off clears saveGroups");
  out = await worker({ events: [gmsg(seo.id, 11, { topicId: 7 }), { ...gmsg(seo.id, 12), peer: "-1009999", externalId: "-1009999_12" }] });
  assert.equal(await count({ externalId: `${G}_11`, dealId: lead2.id }), 1, "linked group still stored");
  assert.equal(await count({ peer: "-1009999" }), 0, "an unlinked group is not stored any more");
  assert.deepEqual(out.linkedChats, [{ accountId: seo.id, peer: G }]);
  who = null;
});
