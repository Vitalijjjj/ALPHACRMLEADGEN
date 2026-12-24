// Imitation of the messenger worker for the local dev of feature/voice-kp-chats — no real Telegram / WhatsApp.
// Talks to the CRM exactly like messenger-kit/worker (POST /api/chat/worker/sync every 3 s, Bearer CHAT_WORKER_SECRET):
// creates a test account «Тестовий Telegram», sends one incoming message from the test lead, confirms outgoing messages
// as «sent» after HOLD_MS (a message containing «#fail» is never confirmed → the CRM marks it failed after 2 min).
// Run (with scripts/dev-voice-kp.sh running in another terminal): node scripts/chat-worker-sim.mjs   · Ctrl+C stops it.
import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";

const env = Object.fromEntries(readFileSync(new URL("../.env.local", import.meta.url), "utf8").split("\n")
  .filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^["']|["']$/g, "")]));
const CRM = process.env.CRM_URL || "http://localhost:3002";
const host = new URL(env.DATABASE_URL).hostname;
if (!["localhost", "127.0.0.1"].includes(host) || !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(CRM)) { console.error("Лише локально — зупиняюсь."); process.exit(1); }
const HOLD_MS = Number(process.env.HOLD_MS || 4000);
const PEER_NICK = process.env.PEER_NICK || "olena_flowers_test";

const db = new PrismaClient({ datasources: { db: { url: env.DATABASE_URL } } });
const acc = (await db.chatAccount.findFirst({ where: { title: "Тестовий Telegram", status: { not: "removed" } } }))
  ?? await db.chatAccount.create({ data: { channel: "telegram", title: "Тестовий Telegram", phone: "+380500000001", status: "ready" } });
await db.$disconnect();

const state = { id: acc.id, status: "ready", pairingData: null, error: null, phone: "+380500000001", consumedInput: false, loggedOut: false };
let events = [{ type: "message", accountId: acc.id, externalId: `sim-in-${Date.now()}`, peer: "5551", peerName: "Олена", peerUsername: PEER_NICK, peerPhone: null,
  direction: "in", text: "Добрий день! Хочу уточнити терміни сайту для Квіткової Лавки.", at: new Date().toISOString() }];
const held = new Map(); // outbox id → { since, peer }
let n = 0;
async function tick() {
  const now = Date.now();
  for (const [id, h] of held) if (!h.fail && now - h.since >= HOLD_MS) {
    events.push({ type: "status", accountId: acc.id, messageId: id, status: "sent", externalId: `sim-out-${++n}`, peer: h.peer });
    held.delete(id);
  }
  const body = { accounts: [state], events, avatars: [], caps: ["edit", "media", "react", "delete", "reply", "deal-history"] };
  events = [];
  const r = await fetch(`${CRM}/api/chat/worker/sync`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${env.CHAT_WORKER_SECRET}` }, body: JSON.stringify(body) });
  if (!r.ok) { console.log(`sync: HTTP ${r.status}`); return; }
  const out = await r.json();
  for (const m of out.outbox ?? []) if (!held.has(m.id)) {
    held.set(m.id, { since: Date.now(), peer: m.peer || "5551", fail: /#fail/.test(m.text || "") });
    console.log(`вихідне взято: ${m.id}${/#fail/.test(m.text || "") ? " (без підтвердження → failed через 2 хв)" : ""}`);
  }
}
console.log(`імітація worker'а → ${CRM}, акаунт ${acc.id}`);
for (;;) { await tick().catch((e) => console.log(`sync: ${e.code || e.message}`)); await new Promise((r) => setTimeout(r, 3000)); }
