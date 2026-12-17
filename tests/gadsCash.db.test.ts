// Block 2 (night 17.12) on a LOCAL throwaway database (docker postgres, name ends with _test; TRUNCATEs it). Opt-in: TEST_DB=1.
// «Google → CRM» fixture → GAdsDaily → cashflow: Google Ads spend in the cashflow = the GAdsDaily sum of the same period; a rerun adds nothing;
// «Реклама → Контекст» (ctxReport) now counts it → CPL appears. Switched off: nothing is written, the report is the same as before.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "fs";

const url = process.env.DATABASE_URL ?? "";
const on = process.env.TEST_DB === "1" && /@(localhost|127\.0\.0\.1)[:/][^/]*\/[\w]+_test$/.test(url);
const skip = on ? false : "set TEST_DB=1 with a local DATABASE_URL of a database whose name ends with _test";
after(async () => { if (on) { const { db } = await import("@/lib/db"); await db.$disconnect(); } });

test("Google Ads spend → cashflow = GAdsDaily; idempotent; CPL counts it; off = unchanged", { skip }, async () => {
  const { db, ensureSchema } = await import("@/lib/db");
  const { ensureContextSchema } = await import("@/lib/contextSchema");
  const { parseGoogleDaily } = await import("@/lib/gadsFeed");
  const { writeGAdsDaily } = await import("@/lib/gadsFeedServer");
  const { syncGoogleCashflow } = await import("@/lib/gadsCashServer");
  const { ctxReport } = await import("@/lib/adsContextServer");
  const { defaultFinance, FINANCE_KEY } = await import("@/lib/finance");
  const { GADS_CASH_KEY, GADS_CASH_CREATED_BY } = await import("@/lib/gadsCash");
  await ensureSchema();
  await ensureContextSchema();
  await db.$executeRawUnsafe(`TRUNCATE "Lead", "Setting", "Transaction", "GAdsDaily", "AdCampaign" CASCADE`);

  const fx = JSON.parse(readFileSync("tests/fixtures/google-sheets.json", "utf8")) as Record<string, unknown[][]>;
  const p = parseGoogleDaily(fx.daily, "2026-12-11");
  await writeGAdsDaily(p.rows, async (cur) => (cur === "UAH" ? 1 : cur === "USD" ? 41.5 : 48.2)); // fixed NBU rates for the test
  const days = [...new Set(p.rows.map((r) => r.date))].sort();
  const from = days[0], to = days[days.length - 1];
  const sumGads = (await db.gAdsDaily.aggregate({ _sum: { spendUah: true } }))._sum.spendUah ?? 0;
  assert.ok(sumGads > 0);

  const fin = defaultFinance();
  fin.accounts.push({ id: "a_google_ads", name: "Рекламний кабінет Google Ads", currency: "UAH", group: "Реклама", start: 0, tax6: false, offBooks: false });
  await db.setting.create({ data: { key: FINANCE_KEY, value: JSON.parse(JSON.stringify(fin)) } });
  for (const [i, d] of days.entries()) await db.lead.create({ data: { name: `ctx${i}`, status: "NEW_LEAD", tags: [], usedServices: [], source: "Контекст", createdAt: new Date(`${d}T10:00:00Z`) } });

  const before = await ctxReport(from, to);
  // switched off (default): nothing is written, the report is unchanged
  assert.deepEqual(await syncGoogleCashflow(), { off: true });
  assert.deepEqual(await ctxReport(from, to), before);
  assert.equal(await db.transaction.count(), 0);

  await db.setting.create({ data: { key: GADS_CASH_KEY, value: { enabled: true, accountId: "a_google_ads", from: "" } } });
  const r1 = await syncGoogleCashflow();
  assert.ok((r1.created ?? 0) > 0);
  const cash = (await db.transaction.aggregate({ where: { createdBy: GADS_CASH_CREATED_BY }, _sum: { amountUah: true } }))._sum.amountUah ?? 0;
  assert.ok(Math.abs(cash - sumGads) < 0.01 * (r1.created ?? 1), `cashflow ${cash} = GAdsDaily ${sumGads}`);
  const r2 = await syncGoogleCashflow();
  assert.deepEqual([r2.created, r2.updated, r2.deleted], [0, 0, 0], "a rerun adds nothing");

  const afterR = await ctxReport(from, to);
  assert.equal(afterR.total.leads, before.total.leads);
  assert.equal(before.total.spend, 0);
  assert.ok(Math.abs(afterR.total.spend - Math.round(sumGads)) <= 1, `spend ${afterR.total.spend} ≈ ${sumGads}`);
  console.log("ctx report before/after:", JSON.stringify({ before: { spend: before.total.spend, leads: before.total.leads, cpl: null },
    after: { spend: afterR.total.spend, leads: afterR.total.leads, cpl: Math.round(afterR.total.spend / afterR.total.leads) } }));

  // a manual expense on a day → that day is left to it; our rows of that day go
  await db.transaction.create({ data: { date: new Date(`${from}T09:00:00Z`), kind: "expense", amount: 100, currency: "UAH", rate: 1, amountUah: 100, accountId: "a_google_ads", counterparty: "Google Ads", category: "Реклама" } });
  const r3 = await syncGoogleCashflow();
  assert.deepEqual(r3.manualDays, [from]);
  assert.equal(await db.transaction.count({ where: { createdBy: GADS_CASH_CREATED_BY, date: { gte: new Date(`${from}T00:00:00Z`), lt: new Date(`${from}T23:59:59Z`) } } }), 0);
});
