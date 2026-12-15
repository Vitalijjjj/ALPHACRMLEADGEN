// «Кроки», «Мої дії» (LeadAction) and «Бюджет → Сума» on a LOCAL throwaway database (docker postgres, db name must end with _test;
// the tests TRUNCATE it). Opt-in: TEST_DB=1 DATABASE_URL=postgresql://…@localhost:…/<name>_test npm test.
// Telegram is captured (fetch replaced) — nothing leaves the machine.
import { test, mock, after, before } from "node:test";
import assert from "node:assert/strict";

const url = process.env.DATABASE_URL ?? "";
const on = process.env.TEST_DB === "1" && /@(localhost|127\.0\.0\.1)[:/][^/]*\/[\w]+_test$/.test(url);
const skip = on ? false : "set TEST_DB=1 with a local DATABASE_URL of a database whose name ends with _test";

const sent: string[] = [];
before(async () => {
  if (!on) return;
  process.env.TELEGRAM_BOT_TOKEN = "test-token"; process.env.TELEGRAM_CHAT_ID = "1";
  mock.method(globalThis, "fetch", (async (_u: unknown, init: { body: string }) => { sent.push(String(init?.body ?? "")); return new Response("{}", { status: 200 }); }) as typeof fetch);
  const { db } = await import("@/lib/db");
  // like production: the table does not exist until the app creates it lazily (with the FK → ON DELETE CASCADE)
  await db.$executeRawUnsafe(`DROP TABLE IF EXISTS "LeadAction" CASCADE`);
});
after(async () => { if (on) { const { db } = await import("@/lib/db"); await db.$disconnect(); } });

async function env() {
  const { db, ensureSchema } = await import("@/lib/db");
  await ensureSchema();
  await db.$executeRawUnsafe(`TRUNCATE "Lead", "Setting", "Task", "Activity" CASCADE`);
  const { normalizeCrmSettings } = await import("@/lib/crmSettings");
  const settings = normalizeCrmSettings({}); // the default main funnel — with the first set of steps
  const mk = (data: Record<string, unknown>) => db.lead.create({ data: { name: "T", status: "NEW_LEAD", tags: [], usedServices: [], customFields: {}, ...data } });
  const actions = (leadId: string) => db.$queryRaw<{ kind: string; userId: string | null }[]>`SELECT "kind", "userId" FROM "LeadAction" WHERE "leadId" = ${leadId} ORDER BY "at"`;
  const notes = (leadId: string) => db.activity.findMany({ where: { leadId, type: "NOTE" }, orderBy: { createdAt: "asc" } }).then((r) => r.map((a) => a.content));
  return { db, settings, mk, actions, notes };
}

test("Кроки: tick → history + action (with the user); second click unticks; other customFields kept", { skip }, async () => {
  const e = await env();
  const { toggleLeadStep } = await import("@/lib/stageStepsServer");
  const l = await e.mk({ status: "PROPOSAL", customFields: { site_lead_id: "S-9", touches: { stage: "QUALIFICATION", at: [] } } });
  const t0 = new Date("2026-12-01T09:00:00Z"); // before «now» — the history is ordered by time
  const r1 = await toggleLeadStep(e.settings, l.id, "proposal-2", "owner", t0);
  assert.deepEqual(r1, { ok: true, done: true, stage: "PROPOSAL", ticks: { "proposal-2": t0.toISOString() } });
  const cf1 = (await e.db.lead.findUnique({ where: { id: l.id } }))!.customFields as Record<string, unknown>;
  assert.equal(cf1.site_lead_id, "S-9");
  assert.deepEqual(cf1.touches, { stage: "QUALIFICATION", at: [] });
  assert.deepEqual(cf1.stageSteps, { PROPOSAL: { "proposal-2": t0.toISOString() } });
  assert.deepEqual(await e.notes(l.id), ["Крок «Надіслано» виконано («Комерційна пропозиція»)"]);
  const r2 = await toggleLeadStep(e.settings, l.id, "proposal-2", "u-7");
  assert.equal(r2.ok && r2.done, false);
  assert.equal(((await e.db.lead.findUnique({ where: { id: l.id } }))!.customFields as Record<string, unknown>).stageSteps, undefined);
  assert.deepEqual((await e.notes(l.id)).at(-1), "Крок «Надіслано» знято («Комерційна пропозиція»)");
  assert.deepEqual(await e.actions(l.id), [{ kind: "step", userId: "owner" }, { kind: "step", userId: "u-7" }]);
});

test("Кроки: unknown step / stage without steps / closed lead / no lead → refused, nothing written", { skip }, async () => {
  const e = await env();
  const { toggleLeadStep } = await import("@/lib/stageStepsServer");
  const a = await e.mk({ status: "PROPOSAL" });
  const q = await e.mk({ status: "QUALIFICATION" });
  const w = await e.mk({ status: "WON" });
  assert.equal((await toggleLeadStep(e.settings, a.id, "invoice-1", null)).ok, false); // a step of another stage
  assert.equal((await toggleLeadStep(e.settings, q.id, "qualification-1", null)).ok, false);
  assert.equal((await toggleLeadStep(e.settings, w.id, "proposal-1", null)).ok, false);
  const none = await toggleLeadStep(e.settings, "nope", "proposal-1", null);
  assert.equal(!none.ok && none.status, 404);
  assert.equal(await e.db.activity.count(), 0);
  for (const id of [a.id, q.id, w.id]) assert.deepEqual(await e.actions(id), []);
});

test("LeadAction: created lazily with the FK; last action per lead; a deleted lead takes its actions with it", { skip }, async () => {
  const e = await env();
  const { recordAction, lastActionsFor } = await import("@/lib/leadActionsServer");
  const a = await e.mk({}), b = await e.mk({}), c = await e.mk({});
  await recordAction(a.id, "comment", "owner", new Date("2026-12-10T10:00:00Z"));
  await recordAction(a.id, "stage", null, new Date("2026-12-12T10:00:00Z"));
  await recordAction(b.id, "amount", "u1", new Date("2026-12-11T10:00:00Z"));
  await recordAction(null, "task", "owner");                      // no lead → nothing
  await recordAction(c.id, "nonsense" as never, "owner");         // unknown kind → nothing
  const last = await lastActionsFor([a.id, b.id, c.id]);
  assert.deepEqual(Object.fromEntries(Object.entries(last).map(([k, v]) => [k, v.toISOString()])),
    { [a.id]: "2026-12-12T10:00:00.000Z", [b.id]: "2026-12-11T10:00:00.000Z" });
  const fk = await e.db.$queryRaw<{ n: bigint }[]>`
    SELECT count(*) AS n FROM information_schema.table_constraints WHERE table_name = 'LeadAction' AND constraint_type = 'FOREIGN KEY'`;
  assert.equal(Number(fk[0].n), 1);
  await e.db.lead.delete({ where: { id: a.id } });
  assert.deepEqual(await e.actions(a.id), []);
  assert.deepEqual(await lastActionsFor([]), {});
});

test("Бюджет → Сума: preview, apply, nothing deleted, idempotent, two runs at once do the work once", { skip }, async () => {
  const e = await env();
  const { budgetPreview, applyBudgetToAmount } = await import("@/lib/budgetAmountServer");
  const move = await e.mk({ budget: "200€" });
  const usd = await e.mk({ budget: "$1 500" });
  const plain = await e.mk({ budget: "500" });
  const range = await e.mk({ budget: "500–1000€" });
  const text = await e.mk({ budget: "не знаю" });
  const has = await e.mk({ budget: "300€", amount: 999, currency: "UAH" });
  const done = await e.mk({ budget: "250 $" });
  await e.db.activity.create({ data: { leadId: done.id, type: "NOTE", content: "Бюджет з форми: 250 $ (у суму не перенесено: діапазон)" } });
  await e.mk({ budget: "  " }); await e.mk({});

  const p = await budgetPreview();
  assert.deepEqual({ ...p, examples: undefined }, { withBudget: 7, hasAmount: 1, done: 1, move: 2, noCurrency: 1, range: 1, text: 1, examples: undefined });
  assert.deepEqual(p.examples.move.sort(), ["$1 500", "200€"]);
  assert.equal(await e.db.activity.count(), 1, "the preview writes nothing");
  assert.equal((await e.db.lead.findUnique({ where: { id: move.id } }))!.amount, null);

  // two runs at the same moment: the advisory lock lets only one of them do the work
  const [r1, r2] = await Promise.all([applyBudgetToAmount(), applyBudgetToAmount()]);
  const worked = [r1, r2].find((r) => r.move === 2)!;
  const idle = [r1, r2].find((r) => r !== worked)!;
  assert.ok(worked && idle, "one run did it");
  assert.deepEqual([idle.move, idle.noCurrency, idle.range, idle.text], [0, 0, 0, 0]);

  const get = async (id: string) => (await e.db.lead.findUnique({ where: { id } }))!;
  assert.deepEqual([(await get(move.id)).amount, (await get(move.id)).currency], [200, "EUR"]);
  assert.deepEqual([(await get(usd.id)).amount, (await get(usd.id)).currency], [1500, "USD"]);
  for (const l of [plain, range, text]) assert.equal((await get(l.id)).amount, null);
  assert.deepEqual([(await get(has.id)).amount, (await get(has.id)).currency], [999, "UAH"]);
  // the budget text is never deleted
  for (const [l, b] of [[move, "200€"], [plain, "500"], [range, "500–1000€"], [has, "300€"]] as const) assert.equal((await get(l.id)).budget, b);
  assert.deepEqual(await e.notes(move.id), ["Бюджет з форми: 200€ → Сума 200 €"]);
  assert.deepEqual(await e.notes(plain.id), ["Бюджет з форми: 500 (у суму не перенесено: без валюти)"]);
  assert.deepEqual(await e.notes(range.id), ["Бюджет з форми: 500–1000€ (у суму не перенесено: діапазон)"]);
  assert.deepEqual(await e.notes(text.id), ["Бюджет з форми: не знаю (у суму не перенесено: не число)"]);
  assert.deepEqual(await e.notes(has.id), []);
  assert.equal((await e.notes(done.id)).length, 1);

  // again: nothing to do, nothing written — even after a manager cleared a moved amount
  await e.db.lead.update({ where: { id: move.id }, data: { amount: null } });
  const before = await e.db.activity.count();
  const r3 = await applyBudgetToAmount();
  assert.deepEqual([r3.move, r3.noCurrency, r3.range, r3.text], [0, 0, 0, 0]);
  assert.equal(await e.db.activity.count(), before);
  assert.equal((await get(move.id)).amount, null);
});

test("Бюджет → Сума: apply waits for the advisory lock held by another run (no double history entries)", { skip }, async () => {
  const e = await env();
  const { applyBudgetToAmount } = await import("@/lib/budgetAmountServer");
  const l = await e.mk({ budget: "не знаю" });
  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; });
  let locked!: () => void;
  const isLocked = new Promise<void>((r) => { locked = r; });
  const holder = e.db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('crm:budget-to-amount'))`;
    locked();
    await held;
  }, { timeout: 20_000 });
  await isLocked;
  let finished = false;
  const run = applyBudgetToAmount().then((r) => { finished = true; return r; });
  await new Promise((r) => setTimeout(r, 700));
  assert.equal(finished, false, "apply must wait while another run holds the lock");
  assert.deepEqual(await e.notes(l.id), []);
  release();
  await holder;
  const r = await run;
  assert.equal(r.text, 1);
  assert.equal((await e.notes(l.id)).length, 1);
});

test("webhook: «Бюджет» one number WITH currency fills an empty «Сума»; the text always goes to the history", { skip }, async () => {
  const e = await env();
  const { intakeLead, parseIntake } = await import("@/lib/leadIntakeServer");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const go = (b: Record<string, unknown>) => intakeLead(parseIntake(b), "webhook") as Promise<any>;
  const a = await go({ name: "Бюджет А", phone: "0631110001", source: "Контекст", budget: "200€" });
  const la = (await e.db.lead.findUnique({ where: { id: a.id } }))!;
  assert.deepEqual([la.amount, la.currency, la.budget], [200, "EUR", "200€"]);
  assert.ok((await e.notes(a.id)).includes("Бюджет з форми: 200€ → Сума 200 €"));

  const b = await go({ name: "Бюджет Б", phone: "0631110002", source: "Контекст", budget: "500" });
  const lb = (await e.db.lead.findUnique({ where: { id: b.id } }))!;
  assert.deepEqual([lb.amount, lb.budget], [null, "500"]);
  assert.ok((await e.notes(b.id)).includes("Бюджет з форми: 500 (у суму не перенесено: без валюти)"));

  const c = await go({ name: "Бюджет В", phone: "0631110003", source: "Контекст", budget: "500–1000€" });
  assert.equal((await e.db.lead.findUnique({ where: { id: c.id } }))!.amount, null);

  // a repeat request (switch off: same phone within 30 days) brings «300 $» to a lead without «Сума» → filled; the repeat note holds the text
  const d = await go({ name: "Бюджет Г", phone: "0631110004", source: "Таргет" });
  const d2 = await go({ name: "Бюджет Г", phone: "+380631110004", source: "Таргет", budget: "300 $" });
  assert.equal(d2.created, false);
  const ld = (await e.db.lead.findUnique({ where: { id: d.id } }))!;
  assert.deepEqual([ld.amount, ld.currency], [300, "USD"]);
  assert.ok((await e.notes(d.id)).some((n) => n.startsWith("Повторна заявка") && n.includes("Бюджет: 300 $")));
  // …but an amount already there is never overwritten
  await go({ name: "Бюджет А", phone: "0631110001", source: "Контекст", budget: "900€" });
  assert.equal((await e.db.lead.findUnique({ where: { id: a.id } }))!.amount, 200);

  // the migration later skips what the webhook already did
  const { budgetPreview } = await import("@/lib/budgetAmountServer");
  const p = await budgetPreview();
  assert.deepEqual([p.move, p.noCurrency, p.range, p.text], [0, 0, 0, 0]);
});
