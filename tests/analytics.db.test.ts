// «Аналітика»: маршрут /api/dashboard/analytics на ЛОКАЛЬНІЙ тестовій базі (назва закінчується на _test; TRUNCATE).
import { test, after } from "node:test";
import assert from "node:assert/strict";

(process.env as Record<string, string>).NODE_ENV = "test";
const url = process.env.DATABASE_URL ?? "";
const on = process.env.TEST_DB === "1" && /@(localhost|127\.0\.0\.1)[:/][^/]*\/[\w]+_test$/.test(url);
const skip = on ? false : "set TEST_DB=1 with a local DATABASE_URL of a database whose name ends with _test";
after(async () => { if (on) { const { db } = await import("@/lib/db"); await db.$disconnect(); } });

test("аналітика: 401 / 403, воронка, гроші лише з доступом до фінансів, КП, швидкість, CSV, нічого не пише", { skip }, async () => {
  const { db, ensureSchema } = await import("@/lib/db");
  await ensureSchema();
  await (await import("@/lib/voiceServer")).ensureVoiceSchema();
  await (await import("@/lib/kpServer")).ensureKpSchema();
  await (await import("@/lib/leadChannelSchema")).ensureLeadChannelSchema();
  await (await import("@/lib/messenger/schema")).ensureChatSchema();
  await db.$executeRawUnsafe(`TRUNCATE "Lead", "Setting", "Activity", "Transaction", "PaymentStage", "GAdsDaily", "User", "LeadCall", "KpPage", "KpEvent", "LeadChannel", "ChatMessage" CASCADE`);
  const { setAccessForTests } = await import("@/lib/accessServer");
  const { getCrmSettings } = await import("@/lib/crmSettingsServer");
  const settings = await getCrmSettings();
  const route = await import("@/app/api/dashboard/analytics/route");
  const { NextRequest } = await import("next/server");
  const get = async (qs: string): Promise<Response> => (await route.GET(new NextRequest(`http://x/api/dashboard/analytics?${qs}`)))!;
  const base = { email: "x@example.com", roleId: "r", roleName: "Роль", notify: [] as never[] };
  const all = { [settings.funnels[0].id]: { view: true, create: false, edit: false, delete: false } };

  // ── access ──
  setAccessForTests(() => null);
  assert.equal((await get("from=2026-11-01&to=2026-11-30")).status, 401, "no login → 401");
  setAccessForTests(() => ({ ...base, owner: false, userId: "u_x", name: "Х", pages: ["crm"], funnels: all }));
  assert.equal((await get("from=2026-11-01&to=2026-11-30")).status, 403, "a role without «Ліди і конверсії» → 403");
  setAccessForTests(() => ({ ...base, owner: true, userId: "owner", name: "Власник", pages: ["dashboard", "dash_leads", "pnl"], funnels: {} }));
  assert.equal((await get("from=2026-11-31x&to=2026-11-30")).status, 400, "bad date");
  assert.equal((await get("from=2026-12-01&to=2026-11-30")).status, 400, "from > to");
  assert.equal((await get("from=2026-11-01&to=2026-11-30&source=evil")).status, 400, "unknown source");

  // ── data ──
  await db.user.create({ data: { id: "u_al", email: "al@example.com", name: "Аліна", passwordHash: "x" } });
  const a = await db.lead.create({ data: { name: "A", source: "Контекст", status: "QUALIFIED", createdAt: new Date("2026-11-03T10:00:00Z") } });
  const b = await db.lead.create({ data: { name: "B", source: "Таргет", status: "NEW_LEAD", createdAt: new Date("2026-11-04T10:00:00Z") } });
  const c = await db.lead.create({ data: { name: "C", source: "Контекст", status: "WON", closedAt: new Date("2026-11-20T10:00:00Z"), createdAt: new Date("2026-11-05T10:00:00Z") } });
  await db.lead.create({ data: { name: "Old", source: "Таргет", status: "NEW_LEAD", createdAt: new Date("2026-10-01T10:00:00Z") } });
  await db.transaction.create({ data: { date: new Date("2026-11-21T10:00:00Z"), kind: "income", amount: 450, currency: "EUR", rate: 50, amountUah: 22500, accountId: "acc", leadId: c.id } });
  await db.gAdsDaily.createMany({ data: [{ date: new Date("2026-11-02"), campaignId: "c1", spend: 50, currency: "EUR", rate: 50, spendUah: 2500 }, { date: new Date("2026-11-10"), campaignId: "c1", spend: 50, currency: "EUR", rate: 50, spendUah: 2500 }] });
  await db.$executeRaw`INSERT INTO "LeadCall" ("id","leadId","source","status","userId","createdAt","updatedAt") VALUES ('call1', ${a.id}, 'record', 'done', 'u_al', ${new Date("2026-11-03T10:12:00Z")}, now())`;
  await db.$executeRaw`INSERT INTO "KpPage" ("leadId","slug","status","publishedAt","slides","updatedAt") VALUES (${c.id}, 'slugslugslugslugslugslugslugslug', 'published', ${new Date("2026-11-06T10:00:00Z")}, '["cover","idea","price","start"]'::jsonb, now())`;
  await db.$executeRaw`INSERT INTO "KpEvent" ("id","slug","leadId","kind","slide","key","sid","at") VALUES
    ('e1','slugslugslugslugslugslugslugslug',${c.id},'open',NULL,NULL,'s1',${new Date("2026-11-06T11:00:00Z")}),
    ('e2','slugslugslugslugslugslugslugslug',${c.id},'slide',3,'price','s1',${new Date("2026-11-06T11:02:00Z")})`;
  const before = await db.transaction.count();

  const r = await get("from=2026-11-01&to=2026-11-30");
  assert.equal(r.status, 200);
  const d = await r.json();
  const tot = d.funnel.find((x: { month: string; src: string }) => x.month === "Разом" && x.src === "Усі").c;
  assert.equal(tot.leads, 3, "the October lead is outside");
  assert.equal(tot.qualified, 2, "QUALIFIED + the won lead");
  assert.equal(tot.paid, 1);
  assert.equal(d.money.spendUah, 5000);
  assert.equal(d.money.ctx.perLead, 2500, "2 Контекст leads");
  assert.deepEqual(d.money.revenue, [{ src: "Контекст", uah: 22500, payments: 1 }]);
  assert.equal(d.kp.published, 1); assert.equal(d.kp.opened, 1); assert.equal(d.kp.priceShare, 1); assert.equal(d.kp.kpToPaid, 1);
  assert.deepEqual(d.kp.stops, [{ key: "price", n: 1 }]);
  const al = d.speed.find((x: { by: string }) => x.by === "Аліна");
  assert.equal(al.medianMin, 12);
  assert.ok(d.managers.some((m: { id: string; name: string }) => m.id === "u_al" && m.name === "Аліна"));
  assert.equal((await (await get("from=2026-11-01&to=2026-11-30&manager=u_al")).json()).funnel.find((x: { month: string; src: string }) => x.month === "Разом" && x.src === "Усі").c.leads, 1, "manager filter");
  assert.equal((await (await get("from=2026-11-01&to=2026-11-30&source=Таргет")).json()).funnel.find((x: { month: string; src: string }) => x.month === "Разом" && x.src === "Усі").c.leads, 1, "source filter");
  void b;

  // CSV
  const csv = await get("from=2026-11-01&to=2026-11-30&format=csv");
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get("content-type") ?? "", /text\/csv/);
  assert.match(csv.headers.get("content-disposition") ?? "", /analytics-2026-11-01_2026-11-30\.csv/);
  assert.match(await csv.text(), /Разом;Усі;3;2;/);

  // a manager with the report but no finance page: no money; leads of funnels they cannot see are hidden
  setAccessForTests(() => ({ ...base, owner: false, userId: "u_m", name: "М", pages: ["dashboard", "dash_leads"], funnels: all }));
  const dm = await (await get("from=2026-11-01&to=2026-11-30")).json();
  assert.equal(dm.money, null, "no finance access → no money");
  setAccessForTests(() => ({ ...base, owner: false, userId: "u_n", name: "Н", pages: ["dashboard", "dash_leads"], funnels: {} }));
  const dn = await (await get("from=2026-11-01&to=2026-11-30")).json();
  assert.equal(dn.funnel.length, 0, "no funnel → no leads");
  assert.equal(await db.transaction.count(), before, "read-only");
  setAccessForTests(null);
});
