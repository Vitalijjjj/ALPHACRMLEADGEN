// Месенджери (messenger-kit) end to end на ЛОКАЛЬНІЙ тестовій базі (назва закінчується на _test; TRUNCATE).
// Сервіс месенджерів імітується: тест сам шле в /api/chat/worker/sync ті самі JSON-події, що й messenger-kit/worker/worker.mjs.
// Жодних справжніх акаунтів Telegram / WhatsApp, жодної мережі.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

(process.env as Record<string, string>).NODE_ENV = "test";
const url = process.env.DATABASE_URL ?? "";
const on = process.env.TEST_DB === "1" && /@(localhost|127\.0\.0\.1)[:/][^/]*\/[\w]+_test$/.test(url);
const skip = on ? false : "set TEST_DB=1 with a local DATABASE_URL of a database whose name ends with _test";
after(async () => { if (on) { const { db } = await import("@/lib/db"); await db.$disconnect(); } });

const SECRET = "test-chat-worker-secret-0123456789";
const PASSWORD = "Tw0-step-PASS-do-not-log";

type Who = "owner" | "stranger" | "viewer" | null;
let who: Who = null;

async function setup() {
  process.env.CHAT_WORKER_SECRET = SECRET;
  process.env.CHAT_SECRET_KEY = "test-chat-secret-key-0123456789abcdef";
  process.env.APP_URL = "https://crm.example.com";
  const { db, ensureSchema } = await import("@/lib/db");
  await ensureSchema();
  const { ensureChatSchema } = await import("@/lib/messenger/schema");
  await ensureChatSchema();
  await db.$executeRawUnsafe(`TRUNCATE "Lead", "Setting", "Activity", "ChatAccount", "ChatMessage", "ChatFile", "ChatRead", "ChatAvatar", "ChatSetting", "ChatRateHit" CASCADE`);
  const { getCrmSettings } = await import("@/lib/crmSettingsServer");
  const settings = await getCrmSettings();
  const A = await import("@/lib/messenger/adapter");
  const base = { email: "x@example.com", roleId: "r", roleName: "Роль", pages: [], notify: [] };
  A.setChatAccessForTests(async () => {
    if (who === "owner") return { crm: { ...base, owner: true, userId: "owner", name: "Артур", funnels: {} }, settings };
    // менеджер без жодної воронки — чужі ліди йому закриті
    if (who === "stranger") return { crm: { ...base, owner: false, userId: "u_stranger", name: "Чужий", funnels: {} }, settings };
    // менеджер, який бачить лідів першої воронки, але жодного акаунта месенджера йому не відкрито
    if (who === "viewer") return { crm: { ...base, owner: false, userId: "u_viewer", name: "Менеджер", funnels: { [settings.funnels[0].id]: { view: true, create: false, edit: true, delete: false } } }, settings };
    return null;
  });
  return db;
}

test("месенджери: доступ, вхідні без дублів, чужі не зберігаються, queued → sending → sent / failed, сервіс зупинено, пароль 2FA, посилання 7 днів", { skip }, async () => {
  const db = await setup();
  const { NextRequest } = await import("next/server");
  const sync = await import("@/app/api/chat/worker/sync/route");
  const deal = await import("@/app/api/chat/deal/[id]/route");
  const accounts = await import("@/app/api/chat/accounts/route");
  const account = await import("@/app/api/chat/accounts/[id]/route");
  const conversations = await import("@/app/api/chat/conversations/route");
  const share = await import("@/app/api/chat/share/[id]/route");
  const C = await import("@/lib/messenger/chat");
  const F = await import("@/lib/messenger/files");

  // ── imitation of messenger-kit/worker: POST /api/chat/worker/sync with the same JSON body as worker.mjs ──
  const syncReq = (body: unknown, auth: string | null = `Bearer ${SECRET}`) =>
    sync.POST(new NextRequest("http://crm.test/api/chat/worker/sync", { method: "POST", headers: { "content-type": "application/json", ...(auth ? { authorization: auth } : {}) }, body: JSON.stringify(body) }));
  const worker = async (body: Record<string, unknown> = {}) => {
    const r = await syncReq({ accounts: [], events: [], avatars: [], caps: ["edit", "media", "react", "delete", "reply", "deal-history"], ...body });
    assert.equal(r.status, 200);
    return r.json() as Promise<{ accounts: { id: string; pairingInput: string | null }[]; outbox: { id: string; peer: string; text: string; username: string | null; phone: string | null }[]; rejected: number[] }>;
  };
  const get = (u: string) => new NextRequest(`http://crm.test${u}`);
  const params = (id: string) => ({ params: Promise.resolve({ id }) });
  const json = (u: string, method: string, body: unknown) => new NextRequest(`http://crm.test${u}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  // ── sync without / with a wrong secret → 401 ──
  assert.equal((await syncReq({}, null)).status, 401, "sync without secret");
  assert.equal((await syncReq({}, "Bearer wrong-secret-wrong-secret-xx")).status, 401, "sync with a wrong secret");

  const lead = await db.lead.create({ data: { name: "Олена Квіти", phone: "+380991112233", telegram: "@olena_kvity", status: "NEW_LEAD", tags: [], usedServices: [], customFields: {} } });
  const tg = await db.chatAccount.create({ data: { channel: "telegram", title: "Робочий Telegram", phone: "+380500000001", status: "ready" } });
  assert.deepEqual(JSON.parse(tg.userIds), ["owner"], "a new account is owner-only by default");

  // ── no login → 401; someone else's lead / account list → 403 ──
  who = null;
  assert.equal((await deal.GET(get(`/api/chat/deal/${lead.id}`), params(lead.id))).status, 401, "no login → 401");
  assert.equal((await accounts.GET()).status, 401);
  assert.equal((await conversations.GET()).status, 401);
  who = "stranger";
  assert.equal((await deal.GET(get(`/api/chat/deal/${lead.id}`), params(lead.id))).status, 403, "non-owner without the funnel → 403 on the conversation");
  assert.equal((await deal.POST(json(`/api/chat/deal/${lead.id}`, "POST", { accountId: tg.id, text: "x" }), params(lead.id))).status, 403);
  assert.equal((await accounts.GET()).status, 403, "non-owner → 403 on the account list");
  assert.equal((await conversations.GET()).status, 403, "«Повідомлення» are owner-only for now");

  // ── incoming message from a known lead (matched by the Telegram nick) appears once; the same request again → no duplicate ──
  const incoming = { type: "message", accountId: tg.id, externalId: "101", peer: "5551", peerName: "Олена", peerUsername: "olena_kvity", peerPhone: null, direction: "in", text: "Добрий день, цікавить сайт", at: new Date().toISOString() };
  await worker({ events: [incoming] });
  await worker({ events: [incoming] });
  const got = await db.chatMessage.findMany({ where: { externalId: "101" } });
  assert.equal(got.length, 1, "no duplicate");
  assert.equal(got[0].dealId, lead.id);
  // matched by phone too (WhatsApp = phone)
  await worker({ events: [{ ...incoming, externalId: "102", peer: "5553", peerUsername: null, peerPhone: "380991112233", text: "і ще питання" }] });
  assert.equal((await db.chatMessage.findFirst({ where: { externalId: "102" } }))?.dealId, lead.id, "matched by phone");

  // ── a stranger → not stored, no lead created; Telegram service chat (login codes) → never stored ──
  const leadsBefore = await db.lead.count();
  await worker({ events: [{ ...incoming, externalId: "900", peer: "7777", peerName: "Незнайомець", peerUsername: "random_person", peerPhone: "380671234567", text: "привіт, це особисте" }] });
  await worker({ events: [{ ...incoming, externalId: "901", peer: "777000", peerName: "Telegram", peerUsername: "olena_kvity", text: "Login code: 12345" }] });
  assert.equal(await db.chatMessage.count({ where: { externalId: { in: ["900", "901"] } } }), 0, "stranger / service chat not stored");
  assert.equal(await db.lead.count(), leadsBefore, "no lead created automatically");

  // ── outgoing from the card: queued → sending (once) → sent ──
  who = "owner";
  const post = await deal.POST(json(`/api/chat/deal/${lead.id}`, "POST", { accountId: tg.id, text: "Вітаю, Олено!" }), params(lead.id));
  assert.equal(post.status, 201);
  const { id: outId } = await post.json();
  assert.equal((await db.chatMessage.findUnique({ where: { id: outId } }))?.status, "queued");
  const s1 = await worker();
  const taken = s1.outbox.find((m) => m.id === outId);
  assert.ok(taken, "the worker gets the queued message");
  assert.ok(["5551", "5553"].includes(taken!.peer), "an existing conversation with this person is reused (no new pending: peer)");
  assert.equal((await db.chatMessage.findUnique({ where: { id: outId } }))?.status, "sending");
  const s2 = await worker();
  assert.ok(!s2.outbox.some((m) => m.id === outId), "a message in «sending» is never handed out twice");
  await worker({ events: [{ type: "status", accountId: tg.id, messageId: outId, status: "sent", externalId: "201", peer: taken!.peer }] });
  assert.equal((await db.chatMessage.findUnique({ where: { id: outId } }))?.status, "sent");

  // writing first to a lead with no conversation yet: pending:<nick>
  const lead2 = await db.lead.create({ data: { name: "Ігор", phone: "+380631112244", status: "NEW_LEAD", tags: [], usedServices: [], customFields: {} } });
  const p2 = await deal.POST(json(`/api/chat/deal/${lead2.id}`, "POST", { accountId: tg.id, text: "Добрий день, Ігоре" }), params(lead2.id));
  assert.equal(p2.status, 201);
  const { id: id2 } = await p2.json();
  assert.equal((await db.chatMessage.findUnique({ where: { id: id2 } }))?.peer, "pending:380631112244");

  // ── no worker answer for 2 minutes → failed ──
  const s3 = await worker();
  assert.ok(s3.outbox.some((m) => m.id === id2));
  await db.$executeRaw`UPDATE "ChatMessage" SET "takenAt" = NOW() - interval '3 minutes', "createdAt" = NOW() - interval '3 minutes' WHERE "id" = ${id2}`;
  C.sweepOutboxNow();
  await worker();
  const failed = await db.chatMessage.findUnique({ where: { id: id2 } });
  assert.equal(failed?.status, "failed");
  assert.match(failed?.error ?? "", /не підтвердив/);

  // ── the owner sees the lead's chat; a manager who sees the lead sees no account and no messages (owner-only accounts) ──
  const ownerView = await (await deal.GET(get(`/api/chat/deal/${lead.id}`), params(lead.id))).json();
  assert.ok(ownerView.messages.length >= 3);
  assert.equal(ownerView.workerOnline, true);
  who = "viewer";
  const viewerRes = await deal.GET(get(`/api/chat/deal/${lead.id}`), params(lead.id));
  assert.equal(viewerRes.status, 200);
  const viewer = await viewerRes.json();
  assert.equal(viewer.accounts.length, 0, "manager sees no owner-only account");
  assert.equal(viewer.messages.length, 0, "manager sees no messages of an owner-only account");
  who = "owner";

  // ── worker stopped → API flag false (UI shows the warning) ──
  await db.chatSetting.update({ where: { key: C.WORKER_SEEN_KEY }, data: { value: new Date(Date.now() - 5 * 60_000).toISOString() } });
  assert.equal((await (await deal.GET(get(`/api/chat/deal/${lead.id}`), params(lead.id))).json()).workerOnline, false);
  assert.equal((await (await accounts.GET()).json()).workerOnline, false);
  assert.match(readFileSync("src/components/chat/ChatPanel.tsx", "utf8"), /Сервіс месенджерів не на зв&apos;язку/);
  assert.match(readFileSync("src/components/chat/MessengersSettings.tsx", "utf8"), /Сервіс месенджерів не на зв\\'язку/);

  // ── Telegram two-step password: handed to the worker once, wiped in the same SQL, never in the browser, never logged ──
  const tg2 = await db.chatAccount.create({ data: { channel: "telegram", title: "Другий", phone: "+380500000002", status: "password" } });
  const logs: string[] = [];
  const orig = { log: console.log, error: console.error, warn: console.warn, info: console.info };
  for (const k of ["log", "error", "warn", "info"] as const) console[k] = (...a: unknown[]) => { logs.push(a.map(String).join(" ")); };
  try {
    assert.equal((await account.PATCH(json(`/api/chat/accounts/${tg2.id}`, "PATCH", { input: PASSWORD }), params(tg2.id))).status, 200);
    assert.equal((await db.chatAccount.findUnique({ where: { id: tg2.id } }))?.pairingInput, PASSWORD);
    const list = await (await accounts.GET()).text();
    assert.ok(!list.includes(PASSWORD), "the password never goes back to the browser");
    assert.match(list, /"inputPending":true/);
    const h1 = await worker({ accounts: [{ id: tg2.id, status: "password", pairingData: null, error: null, phone: null, consumedInput: false, loggedOut: false }] });
    assert.equal(h1.accounts.find((a) => a.id === tg2.id)?.pairingInput, PASSWORD, "the sync response carries it once");
    assert.equal((await db.chatAccount.findUnique({ where: { id: tg2.id } }))?.pairingInput, null, "column NULL right after the hand-over");
    const h2 = await worker();
    assert.equal(h2.accounts.find((a) => a.id === tg2.id)?.pairingInput, null, "the second sync no longer carries it");
    // an input nobody took for more than 2 minutes is wiped too
    await db.$executeRaw`UPDATE "ChatAccount" SET "pairingInput" = ${PASSWORD}, "pairingInputAt" = NOW() - interval '3 minutes' WHERE "id" = ${tg2.id}`;
    await accounts.GET();
    assert.equal((await db.chatAccount.findUnique({ where: { id: tg2.id } }))?.pairingInput, null, "stale input wiped after 2 min");
    // input is accepted only while the worker waits for it
    await db.chatAccount.update({ where: { id: tg2.id }, data: { status: "ready" } });
    await account.PATCH(json(`/api/chat/accounts/${tg2.id}`, "PATCH", { input: PASSWORD }), params(tg2.id));
    assert.equal((await db.chatAccount.findUnique({ where: { id: tg2.id } }))?.pairingInput, null);
    // a broken event in the same sync is logged without its contents
    await worker({ events: [{ type: "message", accountId: tg.id, externalId: "x1", peer: "5551", peerUsername: "olena_kvity", direction: "in", text: PASSWORD, at: "not-a-date" }] });
  } finally { Object.assign(console, orig); }
  assert.ok(!logs.some((l) => l.includes(PASSWORD) || l.includes(SECRET)), "no password / secret in the CRM logs");

  // ── share link to a file: valid 7 days, expired → 410, forged → 404 ──
  const file = await db.chatFile.create({ data: { name: "kp.pdf", mime: "application/pdf", size: 4, data: Buffer.from("%PDF") } });
  await db.chatMessage.create({ data: { accountId: tg.id, channel: "telegram", peer: "5551", direction: "out", text: "", status: "sent", dealId: lead.id, fileId: file.id, fileName: "kp.pdf", fileMime: "application/pdf", fileSize: 4 } });
  const open = (u: string) => share.GET(new NextRequest(u), params(file.id));
  const fresh = F.shareUrl(file.id, "http://crm.test");
  assert.match(fresh, /[?&]e=\d+/);
  assert.equal((await open(fresh)).status, 200, "fresh link works");
  const old = F.shareUrl(file.id, "http://crm.test", Date.now() - 8 * 86400_000);
  assert.equal((await open(old)).status, 410, "older than 7 days → 410");
  const forged = old.replace(/e=(\d+)/, (_m, e) => `e=${Number(e) + 30 * 86400}`);
  assert.equal((await open(forged)).status, 404, "moving the expiry breaks the signature → 404");
  assert.equal((await open(`https://crm.example.com/api/chat/share/${file.id}`)).status, 404, "no key → 404");
  who = null;
});

test("shareCheck: термін дії входить у підпис (без бази)", () => {
  process.env.CHAT_SECRET_KEY = "test-chat-secret-key-0123456789abcdef";
  return import("@/lib/messenger/files").then((F) => {
    const now = Date.UTC(2026, 11, 23);
    const u = new URL(F.shareUrl("f1", "http://x", now));
    const k = u.searchParams.get("k"), e = u.searchParams.get("e");
    assert.equal(Number(e) * 1000 - now, F.SHARE_TTL_MS);
    assert.equal(F.shareCheck("f1", k, e, now + F.SHARE_TTL_MS - 1000), "ok");
    assert.equal(F.shareCheck("f1", k, e, now + F.SHARE_TTL_MS + 1000), "expired");
    assert.equal(F.shareCheck("f2", k, e, now), "bad");
    assert.equal(F.shareCheck("f1", k, String(Number(e) + 1), now), "bad");
    assert.equal(F.shareCheck("f1", null, e, now), "bad");
  });
});

test("worker.mjs: журнал без секретів, пароль стирається після передачі, Viber і Vercel Blob прибрано (статична перевірка)", () => {
  const src = readFileSync("messenger-kit/worker/worker.mjs", "utf8");
  const logLines = src.split("\n").filter((l) => /\blog\(|console\.(log|error|warn|info)\(/.test(l));
  assert.ok(logLines.length > 20);
  for (const l of logLines) assert.doesNotMatch(l, /pairingInput|(?<![_A-Z])SECRET\b|\bpwd\b|session\.save|Authorization|\bauth\b[^_]|\binput\b/, l.trim());
  assert.match(src, /finally \{ pwd = null \}/, "the 2FA password is dropped from memory after sign-in");
  assert.match(src, /a\.pairingInput = null/, "the copy in the sync answer is dropped");
  assert.match(src, /fs\.chmodSync\(DATA, 0o700\)/, "data dir is 700");
  assert.doesNotMatch(src, /viber|vercel\/blob|upload-token/i);
  assert.match(src, /async function uploadBigToCrm\(\) \{\n\s+throw new Error\('Файл понад 4 МБ/);
});

test("безпека чату: програми не надсилаються, ім'я з пробілами/крапками в кінці теж ловиться", () => import("@/lib/messenger/chat").then(({ blockedFileName }) => {
  for (const n of ["setup.exe", "run.BAT", "x.js", "app.apk", "a.exe.", "b.ps1 ", "c.lnk"]) assert.equal(blockedFileName(n), true, n);
  for (const n of ["КП.pdf", "фото.jpg", "архів.zip", "doc.docx", "exe.txt"]) assert.equal(blockedFileName(n), false, n);
}));
