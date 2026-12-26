// Нові й змінені ліди зберігають телефон у E.164 (POST /api/leads, PATCH /api/leads/[id]) — ЛОКАЛЬНА тестова база (_test).
import { test, after } from "node:test";
import assert from "node:assert/strict";

(process.env as Record<string, string>).NODE_ENV = "test";
const url = process.env.DATABASE_URL ?? "";
const on = process.env.TEST_DB === "1" && /@(localhost|127\.0\.0\.1)[:/][^/]*\/[\w]+_test$/.test(url);
const skip = on ? false : "set TEST_DB=1 with a local DATABASE_URL of a database whose name ends with _test";
after(async () => { if (on) { const { db } = await import("@/lib/db"); await db.$disconnect(); } });

test("телефон ліда: створення і зміна → E.164; невідома країна — цифри як були", { skip }, async () => {
  const { db, ensureSchema } = await import("@/lib/db");
  await ensureSchema();
  await db.$executeRawUnsafe(`TRUNCATE "Lead", "Setting", "Activity" CASCADE`);
  const { setAccessForTests } = await import("@/lib/accessServer");
  setAccessForTests(() => ({ owner: true, userId: "owner", name: "Власник", email: "o@example.com", roleId: null, roleName: "Власник", pages: ["crm"], funnels: {}, notify: [] }));
  const { NextRequest } = await import("next/server");
  const list = await import("@/app/api/leads/route");
  const one = await import("@/app/api/leads/[id]/route");
  const req = (u: string, method: string, body: unknown) => new NextRequest(`http://x${u}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const r = (await list.POST(req("/api/leads", "POST", { name: "Тест", phone: "067 123 45 67" })))!;
  assert.ok(r.status < 300, `POST ${r.status}`);
  const lead = await db.lead.findFirstOrThrow({ where: { name: "Тест" } });
  assert.equal(lead.phone, "+380671234567");
  const params = { params: Promise.resolve({ id: lead.id }) };
  const p = (await one.PATCH(req(`/api/leads/${lead.id}`, "PATCH", { phone: "+48 512 345 678, 0151 2345678" }), params))!;
  assert.ok(p.status < 300, `PATCH ${p.status}`);
  assert.equal((await db.lead.findUniqueOrThrow({ where: { id: lead.id } })).phone, "+48512345678, 01512345678");
  setAccessForTests(null);
});
