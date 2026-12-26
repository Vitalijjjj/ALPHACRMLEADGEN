// Contact buttons: a click → LeadAction + timeline, on a LOCAL throwaway database (name ends with _test; TRUNCATEs). Opt-in: TEST_DB=1.
import { test, after } from "node:test";
import assert from "node:assert/strict";

const url = process.env.DATABASE_URL ?? "";
const on = process.env.TEST_DB === "1" && /@(localhost|127\.0\.0\.1)[:/][^/]*\/[\w]+_test$/.test(url);
const skip = on ? false : "set TEST_DB=1 with a local DATABASE_URL of a database whose name ends with _test";
after(async () => { if (on) { const { db } = await import("@/lib/db"); await db.$disconnect(); } });

test("contact click: «Написав у WhatsApp» in LeadAction + timeline; bad channel 400; no edit right 403", { skip }, async () => {
  const { db, ensureSchema } = await import("@/lib/db");
  await ensureSchema();
  const { ensureLeadActionsSchema } = await import("@/lib/leadActionsSchema");
  await ensureLeadActionsSchema();
  await db.$executeRawUnsafe(`TRUNCATE "Lead", "Setting", "Activity", "LeadAction" CASCADE`);
  const { normalizeCrmSettings } = await import("@/lib/crmSettings");
  const { logContactClick } = await import("@/lib/contactServer");
  const settings = normalizeCrmSettings({});
  const owner = { owner: true, userId: "owner", name: "В", email: "", roleId: null, roleName: "", pages: [], funnels: {}, notify: [] } as never;
  const guest = { owner: false, userId: "u1", name: "Г", email: "", roleId: null, roleName: "", pages: [], funnels: {}, notify: [] } as never;
  const l = await db.lead.create({ data: { name: "Олена", phone: "380991234567", status: "NEW_LEAD", tags: [], usedServices: [], customFields: {} } });
  const r = await logContactClick(owner, settings, l.id, { channel: "whatsapp", template: "Перше повідомлення" });
  assert.equal(r.status, 200);
  const acts = await db.$queryRaw<{ kind: string; userId: string }[]>`SELECT "kind","userId" FROM "LeadAction" WHERE "leadId" = ${l.id}`;
  assert.deepEqual(acts, [{ kind: "wrote_whatsapp", userId: "owner" }]);
  const tl = await db.activity.findMany({ where: { leadId: l.id } });
  assert.equal(tl[0].content, "Написав у WhatsApp · шаблон «Перше повідомлення»");
  assert.equal((await logContactClick(owner, settings, l.id, { channel: "sms" })).status, 400);
  assert.equal((await logContactClick(guest, settings, l.id, { channel: "call" })).status, 403);
  await db.$executeRawUnsafe(`TRUNCATE "Lead", "Activity", "LeadAction" CASCADE`);
});
