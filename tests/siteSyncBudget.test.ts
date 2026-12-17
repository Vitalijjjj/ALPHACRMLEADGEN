// /api/site/sync inside ONE time budget: deadline = start + 60 s − 8 s = 52 s. Fake clock, fake GA4, fake DB — no real calls.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "fs";
import { ga4Call, pageReport, type ApiReport, type Ga4Io } from "@/lib/ga4Api";
import { LEAD_FIELDS, fetchWithFallback } from "@/lib/ga4Leads";
import { leadSyncCore, type LeadLogEntry, type LeadSyncIo } from "@/lib/ga4LeadsServer";
import { GOOGLE_SKIPPED, runSitePipeline } from "@/lib/siteSyncBudget";
import { SKIPPED, TimeBudgetError, budgetFrom, eachChunkWithinBudget, requestTimeoutMs } from "@/lib/timeBudget";
import { type AttributionRunResult } from "@/lib/leadAttributionServer";
import type { SiteSyncResult } from "@/lib/siteServer";

const DEADLINE = 52_000;
const NOW = new Date("2026-12-10T12:00:00Z"); // the fixture's events are of 10.12 (Kyiv)
const fx = JSON.parse(readFileSync("tests/fixtures/ga4-lead-events.json", "utf8")) as { rows: { dims: string[]; mets: number[] }[] };
const LEVELS = { 0: 0, 1: 0, 2: 0, 3: 0 } as AttributionRunResult["levels"];

/** a clock that only moves when a fake step «takes time» */
const clock = (start = 0) => { let t = start; return { now: () => t, advance: (ms: number) => { t += ms; } }; };
type Clock = ReturnType<typeof clock>;

// ── pieces ──

test("deadline = 60 s − 8 s from the START of the request; every step gets what is left", () => {
  const c = clock(1_000_000);
  const b = budgetFrom(c.now(), c.now);
  assert.equal(b.left(), DEADLINE);
  c.advance(30_000);
  assert.equal(b.left(), 22_000);
  c.advance(30_000);
  assert.equal(b.left(), -8_000);
});

test("one GA4 request: timeout = min(30 s, left − 5 s); with no budget as before (30 s)", () => {
  const b = (left: number) => ({ left: () => left });
  assert.equal(requestTimeoutMs(b(52_000)), 30_000);
  assert.equal(requestTimeoutMs(b(35_000)), 30_000);
  assert.equal(requestTimeoutMs(b(34_000)), 29_000);
  assert.equal(requestTimeoutMs(b(20_000)), 15_000);
  assert.equal(requestTimeoutMs(b(6_000)), 1_000);
  assert.equal(requestTimeoutMs(undefined), 30_000);
});

/** `takes` = how long GA4 would need (Infinity = hangs); a real fetch is aborted when it exceeds the request's timeout — the fake does the same */
function ga4Io(c: Clock, script: { takes: number; status?: number; body?: unknown }[]) {
  const timeouts: number[] = [];
  const io: Ga4Io = {
    token: async () => "fake",
    sleep: async (ms) => { c.advance(ms); },
    timeout: (ms) => { timeouts.push(ms); return new AbortController().signal; },
    fetch: (async () => {
      const s = script.shift() ?? { takes: 0 };
      const limit = timeouts.at(-1) ?? 30_000;
      if (s.takes > limit) { c.advance(limit); throw new Error("aborted by the timeout"); }
      c.advance(s.takes);
      return new Response(JSON.stringify(s.body ?? {}), { status: s.status ?? 200 });
    }) as typeof fetch,
  };
  return { io, timeouts };
}

test("ga4Call: the request timeout follows the budget; no time → no request at all", async () => {
  const c = clock(); const b = budgetFrom(0, c.now);
  const g = ga4Io(c, [{ takes: 1_000 }, { takes: 1_000 }, { takes: 0 }]);
  await ga4Call("x", {}, { budget: b, io: g.io });
  c.advance(30_000); // left 21 s
  await ga4Call("x", {}, { budget: b, io: g.io });
  assert.deepEqual(g.timeouts, [30_000, 16_000]); // left 52 s → 30 s; left 21 s → 16 s
  c.advance(18_000); // left 2 s → below the 1 s floor after the 5 s margin
  const before = g.timeouts.length;
  await assert.rejects(ga4Call("x", {}, { budget: b, io: g.io }), (e) => e instanceof TimeBudgetError && e.message.startsWith(SKIPPED));
  assert.equal(g.timeouts.length, before, "no request was started");
});

test("ga4Call: a retry after 503 starts only with > 10 s left", async () => {
  const c = clock(); const b = budgetFrom(0, c.now);
  const ok = ga4Io(c, [{ takes: 1_000, status: 503 }, { takes: 1_000, body: { ok: 1 } }]);
  assert.deepEqual(await ga4Call("x", {}, { budget: b, io: ok.io }), { ok: 1 }); // 50 s left → retried
  assert.equal(ok.timeouts.length, 2);

  const c2 = clock(); const b2 = budgetFrom(0, c2.now);
  c2.advance(42_000); // 10 s left
  const late = ga4Io(c2, [{ takes: 1_000, status: 503 }, { takes: 0, body: { ok: 1 } }]);
  await assert.rejects(ga4Call("x", {}, { budget: b2, io: late.io }), (e) => e instanceof TimeBudgetError && /retry/.test(e.message));
  assert.equal(late.timeouts.length, 1, "no second request");
});

test("pageReport: the next page does not start with < 10 s left — the pages so far are returned, onPartial is called", async () => {
  const c = clock(); const b = budgetFrom(0, c.now);
  const page = (offset: number): Promise<ApiReport> => { c.advance(22_000); return Promise.resolve({ rowCount: 250_000, rows: [{ dimensionValues: [{ value: `p${offset / 100_000}` }], metricValues: [{ value: "1" }] }] }); };
  let partial = 0;
  const rows = await pageReport(page, { dimensions: ["x"], budget: b, onPartial: () => { partial++; } });
  // page 1 (left 52 s → 30 s), page 2 (left 30 s → 8 s), page 3 is NOT started (8 s < 10 s)
  assert.deepEqual(rows.map((r) => r.dims[0]), ["p0", "p1"]);
  assert.equal(partial, 1);
  // plenty of time → all 3 pages, no partial
  const c2 = clock(); const b2 = budgetFrom(0, c2.now);
  const quick = (offset: number): Promise<ApiReport> => { c2.advance(100); return Promise.resolve({ rowCount: 250_000, rows: [{ dimensionValues: [{ value: `p${offset}` }], metricValues: [{ value: "1" }] }] }); };
  let partial2 = 0;
  assert.equal((await pageReport(quick, { dimensions: ["x"], budget: b2, onPartial: () => { partial2++; } })).length, 3);
  assert.equal(partial2, 0);
  // no budget at all: as before
  assert.equal((await pageReport(quick, { dimensions: ["x"] })).length, 3);
});

test("fetchWithFallback: a retry with fewer dimensions starts only with ≥ 10 s left", async () => {
  const err400 = Object.assign(new Error("Field adsCampaignType is not a valid dimension"), { status: 400 });
  let calls = 0;
  const run = async () => { calls++; if (calls === 1) throw err400; return []; };
  await assert.rejects(fetchWithFallback(run, null, { left: () => 9_000 }), (e) => e instanceof TimeBudgetError && /retry/.test(e.message));
  assert.equal(calls, 1);
  calls = 0;
  const ok = await fetchWithFallback(run, null, { left: () => 12_000 });
  assert.equal(calls, 2);
  assert.ok(ok.fields.length < LEAD_FIELDS.length);
  calls = 0; // no budget: unchanged
  await fetchWithFallback(run, null);
  assert.equal(calls, 2);
});

test("eachChunkWithinBudget (attribution writes): stops between chunks with < 5 s left, the rest stays pending", async () => {
  const c = clock(); const b = budgetFrom(0, c.now);
  const written: number[][] = [];
  const items = Array.from({ length: 100 }, (_, i) => i);
  const r = await eachChunkWithinBudget(items, 10, b, 5_000, async (chunk) => { written.push(chunk); c.advance(6_000); });
  // left: 52 → 46 → … a chunk starts while left ≥ 5 s: starts at t = 0,6,…,42 (left 52…10) and t=48 (left 4) is refused
  assert.equal(written.length, 8);
  assert.deepEqual(r, { done: 80, pending: 20 });
  assert.ok(c.now() <= DEADLINE, `finished at ${c.now()} ms`);
  assert.deepEqual(await eachChunkWithinBudget(items, 10, undefined, 5_000, async () => {}), { done: 100, pending: 0 }); // no budget: everything
});

// ── the GA4 lead-event step (fake GA4 + fake DB) ──

function fakeIo(c: Clock, o: { available?: number; report?: (n: number) => Promise<void>; attribution?: (b: { left(): number }) => Promise<AttributionRunResult>; partial?: boolean } = {}) {
  const calls = { report: 0, store: [] as { replace: string[]; rows: number; partial: boolean }[], attribution: 0, log: [] as LeadLogEntry[] };
  const io: LeadSyncIo = {
    available: async () => { c.advance(o.available ?? 300); return null; },
    report: async (_dims, _range, cb) => { calls.report++; await o.report?.(calls.report); if (o.partial) cb.onPartial(); return fx.rows.map((r) => ({ dims: r.dims.slice(0, LEAD_FIELDS.length), mets: r.mets })); },
    filledDays: async () => new Map(),
    store: async (a) => { calls.store.push({ replace: a.replace, rows: a.rows.length, partial: a.partial }); },
    log: async (e) => { calls.log.push(e); },
    attribution: async (b) => { calls.attribution++; return o.attribution ? o.attribution(b ?? budgetFrom(0, c.now)) : { checked: 0, changed: 0, levels: LEVELS }; },
  };
  return { io, calls };
}

test("fast run: the events AND the matching both run, the journal gets one clean row", async () => {
  const c = clock(); const b = budgetFrom(0, c.now);
  const f = fakeIo(c, { report: async () => c.advance(2_000) });
  const r = await leadSyncCore(f.io, "Europe/Kyiv", NOW, b);
  assert.equal(r.ok, true);
  assert.equal(f.calls.report, 1);
  assert.equal(f.calls.store.length, 1);
  assert.equal(f.calls.store[0].partial, false);
  assert.ok(f.calls.store[0].rows > 0 && f.calls.store[0].replace.length > 0);
  assert.equal(f.calls.attribution, 1);
  assert.deepEqual(f.calls.log.map((e) => e.error), [null]);
  assert.ok(c.now() <= DEADLINE);
});

test("less than 15 s left at the start: both GA4 steps are skipped and the journal says why", async () => {
  const c = clock(); const b = budgetFrom(0, c.now);
  c.advance(38_000); // left 14 s
  const f = fakeIo(c);
  const r = await leadSyncCore(f.io, "Europe/Kyiv", NOW, b);
  assert.equal(f.calls.report, 0, "no GA4 request");
  assert.equal(f.calls.store.length, 0);
  assert.equal(f.calls.attribution, 0);
  assert.equal(r.ok, false);
  assert.deepEqual(r.attribution, { skipped: SKIPPED });
  assert.deepEqual(f.calls.log.map((e) => e.error), [`${SKIPPED} (GA4 events)`, `${SKIPPED} (attribution)`]);
  // exactly 15 s left is enough
  const c2 = clock(); const b2 = budgetFrom(0, c2.now); c2.advance(37_000);
  const g = fakeIo(c2, { available: 0 });
  assert.equal((await leadSyncCore(g.io, "Europe/Kyiv", NOW, b2)).ok, true);
  assert.equal(g.calls.attribution, 1);
});

test("slow GA4: a failed request is NOT retried with fewer dimensions when < 10 s is left; the step ends in time and says why", async () => {
  const c = clock(); const b = budgetFrom(0, c.now);
  c.advance(20_000);
  const f = fakeIo(c, { report: async () => { c.advance(25_000); throw Object.assign(new Error("Field city is not a valid dimension"), { status: 400 }); } });
  const r = await leadSyncCore(f.io, "Europe/Kyiv", NOW, b);
  assert.equal(f.calls.report, 1, "no second request");
  assert.equal(r.ok, false);
  assert.match(r.error ?? "", /skipped: time budget \(GA4 retry\)/);
  assert.equal(f.calls.attribution, 0, "left 7 s → the matching is skipped too");
  assert.deepEqual(f.calls.log.map((e) => e.error), [`${SKIPPED} (GA4 retry)`, `${SKIPPED} (attribution)`]);
  assert.ok(c.now() <= DEADLINE, `finished at ${c.now()} ms`);
});

test("slow GA4 pages: what was fetched is stored WITHOUT replacing days, the journal says «partial»", async () => {
  const c = clock(); const b = budgetFrom(0, c.now);
  const f = fakeIo(c, { partial: true, report: async () => c.advance(20_000) });
  const r = await leadSyncCore(f.io, "Europe/Kyiv", NOW, b);
  assert.equal(r.ok, true);
  assert.equal(r.partial, true);
  assert.deepEqual([f.calls.store[0].replace, f.calls.store[0].partial], [[], true]); // nothing is deleted
  assert.ok(f.calls.store[0].rows > 0);
  assert.equal(f.calls.log[0].error, `partial: ${SKIPPED}`);
});

test("the matching gets the budget and the step before it does not eat its 15 s", async () => {
  const c = clock(); const b = budgetFrom(0, c.now);
  let seen = -1;
  const f = fakeIo(c, { report: async () => c.advance(30_000), attribution: async (bb) => { seen = bb.left(); return { checked: 1, changed: 1, levels: LEVELS }; } });
  const r = await leadSyncCore(f.io, "Europe/Kyiv", NOW, b);
  assert.equal(f.calls.attribution, 1); // left 52 − 0.3 − 30 = 21.7 s ≥ 15 s
  assert.ok(seen > 15_000 && seen < 22_000, `left at the start of the matching: ${seen}`);
  assert.equal(r.ok, true);
});

// ── the whole route: main sync + GA4 steps ──

const okSite: SiteSyncResult = { ok: true, refreshed: null, history: null, historyDone: false };

test("pipeline: the main sync gets min(40 s, what is left)", async () => {
  const asked: number[] = [];
  for (const spent of [0, 20_000, 45_000, 60_000]) {
    const c = clock(); const b = budgetFrom(0, c.now); c.advance(spent);
    await runSitePipeline({ site: async (ms) => { asked.push(ms); return okSite; }, leads: async () => ({}) }, b);
  }
  assert.deepEqual(asked, [40_000, 32_000, 7_000, 0]);
});

test("pipeline: a SLOW main sync → the GA4 steps are skipped with a journal entry, the route still answers with the main result (200)", async () => {
  const c = clock(); const b = budgetFrom(0, c.now);
  const f = fakeIo(c);
  const out = await runSitePipeline({
    site: async (ms) => { c.advance(Math.min(ms, 41_000)); return okSite; }, // the main sync used its 40 s
    leads: (bb) => leadSyncCore(f.io, "Europe/Kyiv", NOW, bb),
  }, b);
  assert.equal(out.site.ok, true); // → the route's status stays 200
  assert.equal(f.calls.report, 0);
  assert.equal(f.calls.attribution, 0);
  assert.deepEqual(f.calls.log.map((e) => e.error), [`${SKIPPED} (GA4 events)`, `${SKIPPED} (attribution)`]);
  assert.ok(c.now() <= DEADLINE);
});

test("pipeline: a FAST run does every step", async () => {
  const c = clock(); const b = budgetFrom(0, c.now);
  const f = fakeIo(c, { report: async () => c.advance(3_000) });
  const out = await runSitePipeline({ site: async () => { c.advance(8_000); return okSite; }, leads: (bb) => leadSyncCore(f.io, "Europe/Kyiv", NOW, bb) }, b);
  assert.equal(out.site.ok, true);
  assert.deepEqual([f.calls.report, f.calls.store.length, f.calls.attribution], [1, 1, 1]);
  assert.deepEqual(f.calls.log.map((e) => e.error), [null]);
});

test("pipeline: the whole function never passes the deadline — any main-sync duration × GA4 hanging until its timeout", async () => {
  for (let site = 0; site <= 52_000; site += 2_000) {
    for (const mode of ["hang", "slow503", "fast"] as const) {
      const c = clock(); const b = budgetFrom(0, c.now);
      const log: (string | null)[] = [];
      // the real GA4 client (fake transport) + the real paging and fallback, fake DB
      const g = ga4Io(c, Array.from({ length: 12 }, () => (mode === "hang" ? { takes: Infinity } : mode === "slow503" ? { takes: 9_000, status: 503 } : { takes: 500, body: { rows: [], rowCount: 0 } })));
      const io: LeadSyncIo = {
        available: async () => null,
        report: async (dims, _r, cb) => pageReport((off) => ga4Call<ApiReport>(`r${off}`, {}, { budget: cb.budget, io: g.io }), { dimensions: dims, budget: cb.budget, onPartial: cb.onPartial }),
        filledDays: async () => new Map(), store: async () => {}, log: async (e) => { log.push(e.error); },
        attribution: async (bb) => { await eachChunkWithinBudget(Array.from({ length: 300 }, (_, i) => i), 10, bb, 5_000, async () => { c.advance(2_000); }); return { checked: 300, changed: 0, levels: LEVELS }; },
      };
      await runSitePipeline({ site: async (ms) => { c.advance(Math.min(ms, site)); return okSite; }, leads: (bb) => leadSyncCore(io, "Europe/Kyiv", NOW, bb) }, b);
      assert.ok(c.now() <= DEADLINE, `main sync ${site} ms, GA4 ${mode}: finished at ${c.now()} ms (deadline ${DEADLINE})`);
    }
  }
});

// ── the Google Ads sheets: last step of /api/site/sync (no separate cron) ──

test("pipeline: a FAST run → the Google sheets sync runs after the GA4 steps", async () => {
  const c = clock(); const b = budgetFrom(0, c.now);
  const order: string[] = []; const skipped: string[] = [];
  const out = await runSitePipeline({
    site: async () => { order.push("site"); c.advance(5_000); return okSite; },
    leads: async () => { order.push("leads"); c.advance(5_000); return {}; },
    google: async (bb) => { order.push(`google@${bb.left()}`); c.advance(3_000); return { ok: true }; },
    skipLog: async (r) => { skipped.push(r); },
  }, b);
  assert.deepEqual(order, ["site", "leads", "google@42000"]);
  assert.deepEqual(out.googleSheets, { ok: true });
  assert.deepEqual(skipped, []);
  assert.ok(c.now() <= DEADLINE);
});

test("pipeline: a SLOW run (< 15 s left) → the Google sheets are skipped with a journal entry; the main result (200) stays", async () => {
  const c = clock(); const b = budgetFrom(0, c.now);
  let ran = false; const skipped: string[] = [];
  const out = await runSitePipeline({
    site: async (ms) => { c.advance(Math.min(ms, 40_000)); return okSite; },
    leads: async () => { c.advance(1_000); return {}; }, // 11 s left
    google: async () => { ran = true; return { ok: true }; },
    skipLog: async (r) => { skipped.push(r); },
  }, b);
  assert.equal(ran, false);
  assert.deepEqual(skipped, [GOOGLE_SKIPPED]);
  assert.equal(GOOGLE_SKIPPED, `${SKIPPED} (Google sheets)`);
  assert.deepEqual(out.googleSheets, { skipped: GOOGLE_SKIPPED });
  assert.equal(out.site.ok, true);
});

test("pipeline: a failing Google sheets step never breaks the answer", async () => {
  const c = clock(); const b = budgetFrom(0, c.now);
  const out = await runSitePipeline({ site: async () => okSite, leads: async () => ({}), google: async () => { throw new Error("sheet down"); } }, b);
  assert.equal(out.site.ok, true);
  assert.deepEqual(out.googleSheets, { ok: false, error: "sheet down" });
});

test("vercel.json: no separate cron for /api/ads/google/sync (it runs inside /api/site/sync)", () => {
  const v = JSON.parse(readFileSync("vercel.json", "utf8")) as { crons: { path: string }[] };
  assert.ok(!v.crons.some((c) => c.path === "/api/ads/google/sync"));
  assert.ok(v.crons.some((c) => c.path === "/api/site/sync"));
});
