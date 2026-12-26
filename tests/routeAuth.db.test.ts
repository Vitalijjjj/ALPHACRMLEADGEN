// Безпека нових маршрутів гілки: кожен експортований метод.
//  • без входу → 401;
//  • чужий менеджер (без сторінок і воронок) → 403 (або 404 там, де маршрут свідомо не видає, що лід існує);
//  • воркери / бот без секрету → 401.
// ЛОКАЛЬНА тестова база (_test, TRUNCATE). Мережі немає.
import { test, after } from "node:test";
import assert from "node:assert/strict";

(process.env as Record<string, string>).NODE_ENV = "test";
const url = process.env.DATABASE_URL ?? "";
const on = process.env.TEST_DB === "1" && /@(localhost|127\.0\.0\.1)[:/][^/]*\/[\w]+_test$/.test(url);
const skip = on ? false : "set TEST_DB=1 with a local DATABASE_URL of a database whose name ends with _test";
after(async () => { if (on) { const { db } = await import("@/lib/db"); await db.$disconnect(); } });

const SESSION = [
  "chat/accounts", "chat/accounts/[id]", "chat/conversations", "chat/deal/[id]", "chat/deal/[id]/avatar", "chat/deal/[id]/history",
  "chat/file/[id]", "chat/me", "chat/media", "chat/message/[id]", "chat/message/[id]/reaction", "chat/telegram-app",
  "chat/unlinked", "chat/unread", "dashboard/analytics",
  "leads/[id]/analysis", "leads/[id]/analysis/[aid]", "leads/[id]/calls", "leads/[id]/calls/[callId]", "leads/[id]/contact",
  "leads/[id]/feed", "leads/possible-duplicates", "leads/possible-duplicates/merge", "leads/possible-duplicates/dismiss", "leads/possible-duplicates/undo", "leads/[id]/kp", "leads/[id]/kp/doc", "leads/[id]/kp/preview", "leads/[id]", "leads/[id]/wipe", "leads",
  "settings/contact-templates", "settings/kp",
];
// server to server: their own secret / token, never the session
const SECRET = ["chat/worker/file", "chat/worker/file/[id]", "chat/worker/known", "chat/worker/sync", "voice/worker/sync", "kp/track", "leads/possible-duplicates/purge", "bot/conversations/[id]", "bot/conversations/[id]/analysis"];
// public on purpose: a signed link (checked inside) — no session
const PUBLIC = ["chat/share/[id]"];
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;

test("нові маршрути: 401 без входу, 403 чужому, 401 без секрету", { skip }, async () => {
  process.env.CHAT_WORKER_SECRET = "test-chat-worker-secret-0123456789";
  process.env.VOICE_WORKER_SECRET = "test-voice-worker-secret-0123456789";
  process.env.KP_TRACK_SECRET = "test-kp-track-secret-0123456789";
  const { db, ensureSchema } = await import("@/lib/db");
  await ensureSchema();
  await (await import("@/lib/messenger/schema")).ensureChatSchema();
  await db.$executeRawUnsafe(`TRUNCATE "Lead", "Setting", "Activity", "ChatRateHit" CASCADE`);
  const lead = await db.lead.create({ data: { name: "Лід", status: "NEW_LEAD" } });
  const { setAccessForTests } = await import("@/lib/accessServer");
  const { NextRequest } = await import("next/server");
  const base = { email: "x@example.com", roleId: "r", roleName: "Роль", notify: [] as never[] };

  // a valid body where the handler checks input before the lead (so the access check is what answers)
  const BODY: Record<string, unknown> = { "leads/[id]/contact": { channel: "call" }, "chat/media": { ids: ["m_x"] } };
  const call = async (route: string, m: string, raw = false) => {
    const mod = (await import(`@/app/api/${route}/route`)) as Record<string, unknown>;
    const fn = mod[m] as ((req: unknown, ctx: unknown) => Promise<Response | undefined>) | undefined;
    if (!fn) return null;
    const id = lead.id;
    const ctx = { params: Promise.resolve({ id, aid: "a_x", callId: "c_x" }) };
    const path = `/api/${route.replace("[id]", id).replace("[aid]", "a_x").replace("[callId]", "c_x")}`;
    const init = m === "GET" || m === "DELETE" ? { method: m } : { method: m, headers: { "content-type": "application/json" }, body: JSON.stringify(BODY[route] ?? {}) };
    const r = await fn(new NextRequest(`http://localhost${path}`, init), ctx);
    if (raw) return r as unknown as number;
    return r?.status ?? 0;
  };

  const seen: string[] = [], bad: string[] = [];
  // 1) nobody logged in
  setAccessForTests(() => null);
  for (const r of [...SESSION, ...SECRET]) for (const m of METHODS) {
    const s = await call(r, m);
    if (s === null) continue;
    seen.push(`${m} ${r}`);
    if (s !== 401) bad.push(`без входу ${m} /api/${r} → ${s}`);
  }
  // 2) a manager with no pages and no funnels
  setAccessForTests(() => ({ ...base, owner: false, userId: "u_stranger", name: "Чужий", pages: [], funnels: {} }));
  for (const r of SESSION) for (const m of METHODS) {
    const s = await call(r, m);
    if (s === null) continue;
    // «Без ліда» / «Повідомлення» / me / unread — personal views: a stranger gets an empty answer (200) with nothing of others
    // GET /api/leads — filtered by the funnels the user sees (checked below: empty); contact templates — read by every
    // logged-in user to write to clients (changing them is owner-only)
    const empty = ["chat/me", "chat/unread", "chat/unlinked", "chat/telegram-app", "leads", "settings/contact-templates", "leads/possible-duplicates"].includes(r) && m === "GET" && s === 200;
    // chat/media answers the service state (409 / 503) before it looks at any message — nothing about leads
    const service = r === "chat/media" && (s === 409 || s === 503);
    if (!(s === 403 || s === 404 || empty || service)) bad.push(`чужому ${m} /api/${r} → ${s}`);
  }
  const list = (await (await call("leads", "GET", true) as unknown as Response).json()) as { leads?: unknown[] } | unknown[];
  assert.equal((Array.isArray(list) ? list : list.leads ?? []).length, 0, "a stranger's lead list is empty");
  // 3) worker / bot routes ignore the session: owner logged in, no secret → still 401
  setAccessForTests(() => ({ ...base, owner: true, userId: "owner", name: "Власник", pages: [], funnels: {} }));
  for (const r of SECRET) for (const m of METHODS) {
    const s = await call(r, m);
    if (s === null) continue;
    if (s !== 401) bad.push(`без секрету (з сесією власника) ${m} /api/${r} → ${s}`);
  }
  // 4) the public share link without a signature → never 200
  for (const r of PUBLIC) { const s = await call(r, "GET"); if (s === 200) bad.push(`публічне посилання без підпису /api/${r} → 200`); }
  setAccessForTests(null);
  assert.ok(seen.length >= 50, `checked ${seen.length} handlers`);
  assert.deepEqual(bad, []);
});
