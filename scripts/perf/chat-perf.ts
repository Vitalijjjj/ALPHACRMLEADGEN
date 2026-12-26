// Заміри швидкості на ТЕСТОВІЙ базі (_test, TRUNCATE): 500 лідів, 10 000 повідомлень (у «гарячій» угоді — 2 000), дзвінки,
// події КП, стадії. Міряє самі обробники (без мережі й браузера): медіана з 5 запусків + розмір відповіді.
//   source <testenv crm_unit_test>; npx tsx --tsconfig tsconfig.json scripts/perf/chat-perf.ts [--seed]
import { performance } from "node:perf_hooks";

(process.env as Record<string, string>).NODE_ENV = "test";
if (!/@(localhost|127\.0\.0\.1)[:/][^/]*\/[\w]+_test$/.test(process.env.DATABASE_URL ?? "")) throw new Error("лише локальна база *_test");

async function seed() {
  const { db, ensureSchema } = await import("@/lib/db");
  await ensureSchema();
  await (await import("@/lib/messenger/schema")).ensureChatSchema();
  await (await import("@/lib/voiceServer")).ensureVoiceSchema();
  await (await import("@/lib/kpServer")).ensureKpSchema();
  await db.$executeRawUnsafe(`TRUNCATE "Lead", "Setting", "Activity", "ChatAccount", "ChatMessage", "ChatRead", "ChatRateHit", "LeadCall", "KpPage", "KpEvent" CASCADE`);
  const acc = await db.chatAccount.create({ data: { id: "acc_perf", channel: "telegram", title: "Perf", status: "ready" } as never });
  const t0 = new Date("2026-06-01T08:00:00Z").getTime();
  const leads = Array.from({ length: 500 }, (_, i) => ({ id: `lead_${String(i).padStart(4, "0")}`, name: `Лід ${i}`, phone: `+38067${String(1000000 + i)}`, telegram: `perf_user_${i}`, status: i % 5 ? "QUALIFIED" : "NEW_LEAD", source: ["Контекст", "Таргет", "Органіка"][i % 3], createdAt: new Date(t0 + i * 3_600_000) }));
  await db.lead.createMany({ data: leads });
  const msgs: object[] = [];
  for (let i = 0; i < 10_000; i++) {
    const hot = i < 2000;
    const li = hot ? 0 : 1 + (i % 499);
    msgs.push({ id: `m_${i}`, accountId: acc.id, channel: "telegram", peer: `peer_${li}`, peerName: `Лід ${li}`, peerUsername: `perf_user_${li}`, direction: i % 3 ? "in" : "out",
      text: `Повідомлення ${i} — текст середньої довжини, щоб відповідь мала реальний розмір.`, externalId: `ext_${i}`, status: i % 3 ? "received" : "sent", dealId: leads[li].id, authorId: i % 3 ? null : "owner",
      createdAt: new Date(t0 + i * 60_000) });
  }
  for (let i = 0; i < msgs.length; i += 1000) await db.chatMessage.createMany({ data: msgs.slice(i, i + 1000) as never });
  const acts: object[] = [];
  for (let i = 0; i < 3000; i++) acts.push({ leadId: leads[i % 500].id, type: i % 2 ? "NOTE" : "STATUS_CHANGE", content: i % 2 ? `Нотатка ${i}` : "Статус змінено: NEW_LEAD → QUALIFIED", createdAt: new Date(t0 + i * 120_000) });
  for (let i = 0; i < 300; i++) acts.push({ leadId: leads[0].id, type: "NOTE", content: `Нотатка гарячої угоди ${i}`, createdAt: new Date(t0 + i * 300_000) });
  await db.activity.createMany({ data: acts as never });
  for (let i = 0; i < 400; i++) await db.$executeRaw`INSERT INTO "LeadCall" ("id","leadId","source","status","text","userId","createdAt","updatedAt") VALUES (${`call_${i}`}, ${leads[i % 500].id}, 'record', 'done', 'Розмова', 'owner', ${new Date(t0 + i * 600_000)}, now())`;
  await db.$disconnect();
}

async function measure() {
  const { db } = await import("@/lib/db");
  const { setAccessForTests } = await import("@/lib/accessServer");
  setAccessForTests(() => ({ owner: true, userId: "owner", name: "Власник", email: "o@example.com", roleId: null, roleName: "Власник", pages: ["dashboard", "dash_leads", "pnl", "messages", "crm"], funnels: {}, notify: [] }));
  const { NextRequest } = await import("next/server");
  const deal = await import("@/app/api/chat/deal/[id]/route");
  const conv = await import("@/app/api/chat/conversations/route");
  const feed = await import("@/app/api/leads/[id]/feed/route");
  const an = await import("@/app/api/dashboard/analytics/route");
  const p = (id: string) => ({ params: Promise.resolve({ id }) });
  const cases: [string, () => Promise<Response | undefined>][] = [
    ["чат гарячої угоди (2 000 повідомлень)", () => deal.GET(new NextRequest("http://localhost/api/chat/deal/lead_0000"), p("lead_0000"))],
    ["«Повідомлення» (500 розмов)", () => conv.GET() as Promise<Response>],
    ["стрічка гарячої угоди", () => feed.GET(new NextRequest("http://localhost/api/leads/lead_0000/feed"), p("lead_0000"))],
    ["аналітика за рік", () => an.GET(new NextRequest("http://localhost/api/dashboard/analytics?from=2026-01-01&to=2026-12-31"))],
  ];
  for (const [name, fn] of cases) {
    await fn(); // warm-up
    const t: number[] = []; let bytes = 0;
    for (let i = 0; i < 5; i++) { const s = performance.now(); const r = await fn(); bytes = (await r!.arrayBuffer()).byteLength; t.push(performance.now() - s); }
    t.sort((a, b) => a - b);
    console.log(`${name}: ${Math.round(t[2])} мс (медіана з 5), відповідь ${Math.round(bytes / 1024)} КБ`);
  }
  setAccessForTests(null);
  await db.$disconnect();
}

(async () => { if (process.argv.includes("--seed")) await seed(); await measure(); })().catch((e) => { console.error(e); process.exitCode = 1; });
