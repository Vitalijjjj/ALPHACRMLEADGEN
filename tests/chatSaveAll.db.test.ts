// «Зберігати всі особисті чати» (ChatAccount.saveAll) на ЛОКАЛЬНІЙ тестовій базі (_test; TRUNCATE). Сервіс месенджерів імітується
// тими самими JSON-подіями sync, що й messenger-kit/worker. Жодних справжніх акаунтів і мережі.
import { test, after } from "node:test";
import assert from "node:assert/strict";

(process.env as Record<string, string>).NODE_ENV = "test";
const url = process.env.DATABASE_URL ?? "";
const on = process.env.TEST_DB === "1" && /@(localhost|127\.0\.0\.1)[:/][^/]*\/[\w]+_test$/.test(url);
const skip = on ? false : "set TEST_DB=1 with a local DATABASE_URL of a database whose name ends with _test";
after(async () => { if (on) { const { db } = await import("@/lib/db"); await db.$disconnect(); } });

const SECRET = "test-chat-worker-secret-0123456789";
let who: "owner" | "viewer" | null = null;

test("saveAll: вимкнено — чужі не зберігаються; увімкнено — «Без ліда» (лише власник, без лічильників, без груп / службових); прив’язка; лід з’явився — переписка переходить; видалення лише після вимкнення", { skip }, async () => {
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
  A.setChatAccessForTests(async () => {
    if (who === "owner") return { crm: { ...base, owner: true, userId: "owner", name: "Артур", funnels: {} }, settings };
    if (who === "viewer") return { crm: { ...base, owner: false, userId: "u_viewer", name: "Менеджер", funnels: { [settings.funnels[0].id]: { view: true, create: true, edit: true, delete: false } } }, settings };
    return null;
  });
  const { NextRequest } = await import("next/server");
  const sync = await import("@/app/api/chat/worker/sync/route");
  const unl = await import("@/app/api/chat/unlinked/route");
  const account = await import("@/app/api/chat/accounts/[id]/route");
  const C = await import("@/lib/messenger/chat");
  const json = (u: string, method: string, body: unknown) => new NextRequest(`http://crm.test${u}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const worker = async (body: Record<string, unknown>) => {
    const r = await sync.POST(new NextRequest("http://crm.test/api/chat/worker/sync", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${SECRET}` }, body: JSON.stringify({ accounts: [], events: [], caps: [], ...body }) }));
    assert.equal(r.status, 200);
    return r.json() as Promise<{ accounts: { id: string; saveAll: boolean; importGen: number }[] }>;
  };
  const msg = (accountId: string, ext: string, peer: string, o: Record<string, unknown> = {}) => ({ type: "message", accountId, externalId: ext, peer, peerName: "Іван Особистий", peerUsername: "ivan_private", peerPhone: "380671234567", direction: "in", text: `привіт ${ext}`, at: new Date().toISOString(), ...o });
  const count = (where: object) => db.chatMessage.count({ where });

  const work = await db.chatAccount.create({ data: { channel: "telegram", title: "Telegram kapch0niy_work", status: "ready" } });
  const seo = await db.chatAccount.create({ data: { channel: "telegram", title: "Артур СЕО", status: "ready" } });
  assert.equal(seo.saveAll, false, "default: off for every account");

  // ── off: a stranger is not stored (both accounts) ──
  await worker({ events: [msg(work.id, "1", "900"), msg(seo.id, "1", "900")] });
  assert.equal(await count({}), 0, "saveAll off → strangers are not stored");

  // ── only the owner switches it; WhatsApp — no ──
  who = "viewer";
  assert.equal((await account.PATCH(json(`/api/chat/accounts/${seo.id}`, "PATCH", { saveAll: true }), { params: Promise.resolve({ id: seo.id }) })).status, 403);
  who = "owner";
  const wa = await db.chatAccount.create({ data: { channel: "whatsapp", title: "WA", status: "ready" } });
  assert.equal((await account.PATCH(json(`/api/chat/accounts/${wa.id}`, "PATCH", { saveAll: true }), { params: Promise.resolve({ id: wa.id }) })).status, 400, "WhatsApp: the switch stays off");
  assert.equal((await account.PATCH(json(`/api/chat/accounts/${seo.id}`, "PATCH", { saveAll: true }), { params: Promise.resolve({ id: seo.id }) })).status, 200);
  const sent = await worker({});
  assert.equal(sent.accounts.find((a) => a.id === seo.id)?.saveAll, true, "the worker learns the flag from sync");
  assert.equal(sent.accounts.find((a) => a.id === work.id)?.saveAll, false);

  // ── on: 1:1 history + live stored without a lead; groups / service peers never; the other account still drops strangers ──
  await worker({ events: [
    msg(seo.id, "2", "900", { history: true }), msg(seo.id, "3", "900", { direction: "out", text: "відповідь" }), msg(seo.id, "4", "900"),
    msg(seo.id, "5", "-100777", { group: true }), msg(seo.id, "6", "777000", { text: "Login code 12345" }),
    msg(work.id, "2", "901"),
  ] });
  assert.equal(await count({ accountId: seo.id, dealId: null }), 3, "3 messages of the 1:1 chat stored as «Без ліда»");
  assert.equal(await count({ accountId: work.id }), 0, "the other account does not store strangers");
  assert.equal(await count({ peer: { in: ["-100777", "777000"] } }), 0, "no groups, no Telegram service chat");
  assert.equal(await db.lead.count(), 0, "no lead is created automatically");
  assert.equal((await C.unreadFor("owner")).length, 0, "«Без ліда» do not feed the unread counters");

  // ── the list: owner only ──
  who = "viewer";
  assert.equal((await unl.GET(new NextRequest("http://crm.test/api/chat/unlinked"))).status, 403);
  who = "owner";
  const list = (await (await unl.GET(new NextRequest("http://crm.test/api/chat/unlinked"))).json()).threads as { peer: string; count: number; name: string; username: string; phone: string }[];
  assert.equal(list.length, 1);
  assert.deepEqual([list[0].peer, list[0].count, list[0].name, list[0].username, list[0].phone], ["900", 3, "Іван Особистий", "ivan_private", "380671234567"]);

  // ── «Прив'язати до ліда»: the whole history moves; activity + audit carry counts only ──
  const lead = await db.lead.create({ data: { name: "Іван", status: "NEW_LEAD", tags: [], usedServices: [], customFields: {} } });
  const r = await unl.POST(json("/api/chat/unlinked", "POST", { action: "link", accountId: seo.id, peer: "900", leadId: lead.id }));
  assert.equal(r.status, 200);
  assert.equal(await count({ dealId: lead.id }), 3);
  assert.equal(await count({ dealId: null }), 0);
  const note = await db.activity.findFirst({ where: { leadId: lead.id }, select: { content: true } });
  assert.match(note?.content ?? "", /3 повідомлень/);
  assert.doesNotMatch(note?.content ?? "", /привіт/, "no message text in the note");
  const audit = await db.$queryRawUnsafe<{ summary: string }[]>(`SELECT "summary" FROM "AuditLog" WHERE "leadId" = '${lead.id}'`);
  assert.equal(audit.length, 1);
  assert.doesNotMatch(audit[0].summary, /привіт/, "no message text in the change log");
  // the next message of that person lands in the card by itself
  await worker({ events: [msg(seo.id, "7", "900")] });
  assert.equal(await count({ dealId: lead.id }), 4);

  // ── a person from «Без ліда» becomes a lead (phone added to a card) → the earlier chat follows the next message ──
  await worker({ events: [msg(seo.id, "8", "902", { peerUsername: "petro", peerPhone: "380501112200" })] });
  assert.equal(await count({ peer: "902", dealId: null }), 1);
  const petro = await db.lead.create({ data: { name: "Петро", phone: "+380501112200", status: "NEW_LEAD", tags: [], usedServices: [], customFields: {} } });
  await worker({ events: [msg(seo.id, "9", "902", { peerUsername: "petro", peerPhone: "380501112200" })] });
  assert.equal(await count({ peer: "902", dealId: petro.id }), 2, "the earlier «Без ліда» message moved into the card");

  // ── purge: refused while the switch is on; after switching off — only «Без ліда» go, lead chats stay; progress gets a new generation ──
  await worker({ events: [msg(seo.id, "10", "903"), msg(seo.id, "11", "904")], accounts: [{ id: seo.id, status: "ready", import: { state: "done", chats: 4, total: 4, messages: 9 } }] });
  assert.equal(await count({ dealId: null }), 2);
  assert.equal((await unl.POST(json("/api/chat/unlinked", "POST", { action: "purge", accountId: seo.id }))).status, 409, "switch on → no purge");
  await account.PATCH(json(`/api/chat/accounts/${seo.id}`, "PATCH", { saveAll: false }), { params: Promise.resolve({ id: seo.id }) });
  await worker({ events: [msg(seo.id, "12", "905")] });
  assert.equal(await count({ peer: "905" }), 0, "switched off → new strangers are not stored");
  const p = await (await unl.POST(json("/api/chat/unlinked", "POST", { action: "purge", accountId: seo.id }))).json();
  assert.deepEqual([p.chats, p.messages], [2, 2]);
  assert.equal(await count({ dealId: null }), 0);
  assert.equal(await count({ dealId: lead.id }), 4, "lead chats untouched");
  const after2 = await worker({});
  assert.equal(after2.accounts.find((a) => a.id === seo.id)?.importGen, 1, "next switch-on imports from scratch");
  who = null;
});
