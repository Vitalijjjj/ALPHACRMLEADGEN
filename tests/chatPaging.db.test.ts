// Сторінки чату угоди (по 50, «Показати попередні» через ?before) і «Повідомлень» (?limit, ?q, total) на ЛОКАЛЬНІЙ тестовій базі (_test; TRUNCATE).
// Без мережі й справжніх акаунтів: повідомлення пишуться прямо в базу, як їх зберіг би сервіс месенджерів.
import { test, after } from "node:test";
import assert from "node:assert/strict";

(process.env as Record<string, string>).NODE_ENV = "test";
const url = process.env.DATABASE_URL ?? "";
const on = process.env.TEST_DB === "1" && /@(localhost|127\.0\.0\.1)[:/][^/]*\/[\w]+_test$/.test(url);
const skip = on ? false : "set TEST_DB=1 with a local DATABASE_URL of a database whose name ends with _test";
after(async () => { if (on) { const { db } = await import("@/lib/db"); await db.$disconnect(); } });

test("чат угоди: 50 свіжих + hasMore, ?before без дублів і пропусків, ліміт ≤ 300; «Повідомлення»: ?limit, total, ?q на сервері", { skip }, async () => {
  process.env.CHAT_SECRET_KEY = "test-chat-secret-key-0123456789abcdef";
  const { db, ensureSchema } = await import("@/lib/db");
  await ensureSchema();
  const { ensureChatSchema } = await import("@/lib/messenger/schema");
  await ensureChatSchema();
  await db.$executeRawUnsafe(`TRUNCATE "Lead", "Setting", "Activity", "ChatAccount", "ChatMessage", "ChatFile", "ChatRead", "ChatAvatar", "ChatSetting", "ChatRateHit" CASCADE`);
  const { getCrmSettings } = await import("@/lib/crmSettingsServer");
  const settings = await getCrmSettings();
  const A = await import("@/lib/messenger/adapter");
  A.setChatAccessForTests(async () => ({ crm: { email: "x@example.com", roleId: "r", roleName: "Роль", pages: [], notify: [], owner: true, userId: "owner", name: "Артур", funnels: {} }, settings }));
  const { NextRequest } = await import("next/server");
  const deal = await import("@/app/api/chat/deal/[id]/route");
  const conversations = await import("@/app/api/chat/conversations/route");
  const get = (u: string) => new NextRequest(`http://crm.test${u}`);
  const params = (id: string) => ({ params: Promise.resolve({ id }) });

  const tg = await db.chatAccount.create({ data: { channel: "telegram", title: "Робочий Telegram", phone: "+380500000001", status: "ready" } });
  const lead = await db.lead.create({ data: { name: "Демо Сторінки", phone: "+380991112233", telegram: "@demo_pages", status: "NEW_LEAD", tags: [], usedServices: [], customFields: {} } });
  const t0 = Date.UTC(2026, 0, 1);
  // 120 повідомлень, два з однаковим часом на межі сторінки — порядок має бути стабільним (createdAt, id)
  await db.chatMessage.createMany({ data: Array.from({ length: 120 }, (_, i) => ({ accountId: tg.id, channel: "telegram", peer: "5551", peerUsername: "demo_pages", direction: i % 2 ? "out" : "in", text: `m${i}`, status: "sent", dealId: lead.id, externalId: `e${i}`, createdAt: new Date(t0 + (i === 70 ? 69 : i) * 60_000) })) });

  type Page = { messages?: { id: string; text: string; createdAt: string }[]; hasMore: boolean };
  const texts = (p: Page) => (p.messages ?? []).map(m => m.text);
  const page = async (q = "") => {
    const r = await deal.GET(get(`/api/chat/deal/${lead.id}${q}`), params(lead.id));
    assert.equal(r.status, 200);
    const j = await r.json();
    // повідомлення можуть іти в полі messages або всередині thread — беремо те, що є
    const msgs = (j.messages ?? j.thread?.flatMap((g: { items?: unknown[] }) => g.items ?? [g]) ?? []) as Page["messages"];
    return { messages: msgs, hasMore: j.hasMore } as Page;
  };

  const first = await page();
  assert.equal(first.messages!.length, 50, "перша сторінка — 50 свіжих");
  assert.equal(first.hasMore, true);
  const seen = new Set(texts(first));
  assert.ok(seen.has("m119") && !seen.has("m69"), "свіжі зверху за часом");

  // гортаємо назад до кінця: усі 120 рівно по разу
  let cur = first;
  for (let guard = 0; cur.hasMore && guard < 5; guard++) {
    const oldest = cur.messages!.reduce((a, m) => (m.createdAt < a ? m.createdAt : a), cur.messages![0].createdAt);
    const last = cur.messages!.filter(m => m.createdAt === oldest).sort((a, b) => (a.id < b.id ? -1 : 1))[0];
    cur = await page(`?before=${encodeURIComponent(oldest)}&beforeId=${encodeURIComponent(last.id)}`);
    for (const t of texts(cur)) { assert.ok(!seen.has(t), `дубль ${t}`); seen.add(t); }
  }
  // m69 і m70 мають однаковий час на межі сторінки — курсор (час, id) не губить жодного
  assert.equal(seen.size, 120, `пройдено ${seen.size} з 120`);
  // старий клієнт без beforeId — лише строго старші (зворотна сумісність)
  assert.ok((await page(`?before=${encodeURIComponent(new Date(t0 + 69 * 60_000).toISOString())}`)).messages!.every(m => m.text !== "m69" && m.text !== "m70"));
  assert.equal(cur.hasMore, false, "остання сторінка без hasMore");

  assert.equal((await page("?limit=5000")).messages!.length, 120, "limit обрізається до 300, а тут усього 120");
  assert.equal((await page("?limit=abc")).messages!.length, 50, "кривий limit → 50");
  assert.equal((await page("?before=not-a-date")).messages!.length, 50, "кривий before ігнорується");

  // «Повідомлення»: 55 розмов з різними лідами
  for (let i = 0; i < 55; i++) {
    const l = await db.lead.create({ data: { name: i === 7 ? "Особлива Квітка" : `Клієнт ${i}`, phone: `+38067000${String(i).padStart(4, "0")}`, status: "NEW_LEAD", tags: [], usedServices: [], customFields: {} } });
    await db.chatMessage.create({ data: { accountId: tg.id, channel: "telegram", peer: `p${i}`, direction: "in", text: `привіт ${i}`, status: "sent", dealId: l.id, externalId: `c${i}`, createdAt: new Date(t0 + (200 + i) * 60_000) } });
  }
  const conv = async (q = "") => { const r = await conversations.GET(get(`/api/chat/conversations${q}`)); assert.equal(r.status, 200); return r.json() as Promise<{ threads: { client: string }[]; total: number; unreadTotal: number }>; };
  const all = await conv();
  assert.ok(all.total >= 56, `усього розмов ${all.total}`);
  assert.equal(all.threads.length, 50, "за замовчуванням 50");
  assert.equal((await conv("?limit=10")).threads.length, 10);
  assert.equal((await conv(`?limit=${all.total}`)).threads.length, all.total, "«Показати ще» добирає решту");
  const found = await conv(`?q=${encodeURIComponent("квітка")}`);
  assert.equal(found.total, 1, "пошук на сервері, без урахування регістру");
  assert.equal(found.threads[0].client, "Особлива Квітка");
  assert.ok(found.unreadTotal >= 56 || found.unreadTotal === all.unreadTotal, "лічильник непрочитаних — по всіх розмовах, а не по знайдених");
});
