// «Розмови» end to end on a LOCAL throwaway database (name ends with _test; TRUNCATEs): the Mac worker (voice-worker/, FAKE whisper)
// ↔ the CRM sync route ↔ transcript.ready in the bot outbox ↔ the bot's analysis ↔ the owner's decisions. No network beyond 127.0.0.1.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const url = process.env.DATABASE_URL ?? "";
const on = process.env.TEST_DB === "1" && /@(localhost|127\.0\.0\.1)[:/][^/]*\/[\w]+_test$/.test(url);
const skip = on ? false : "set TEST_DB=1 with a local DATABASE_URL of a database whose name ends with _test";
after(async () => { if (on) { const { db } = await import("@/lib/db"); await db.$disconnect(); } });

const SECRET = "test-voice-secret-0123456789";

async function setup() {
  process.env.VOICE_WORKER_SECRET = SECRET;
  process.env.APP_URL = "https://crm.example.com";
  const { db, ensureSchema } = await import("@/lib/db");
  await ensureSchema();
  const { ensureAnalysisSchema } = await import("@/lib/callAnalysisServer");
  const { ensureOutbox } = await import("@/lib/botOutboxServer");
  const { ensureLeadActionsSchema } = await import("@/lib/leadActionsSchema");
  await ensureAnalysisSchema(); await ensureOutbox(); await ensureLeadActionsSchema();
  await db.$executeRawUnsafe(`TRUNCATE "Lead", "Setting", "Task", "Activity", "LeadAction", "BotOutbox", "LeadCall", "CallAnalysis" CASCADE`);
  await db.setting.create({ data: { key: "ownerBot", value: { enabled: true } } });
  return db;
}

test("Розмови: upload → queue → fake whisper → transcript in the CRM once; audio deleted; retry; 401; transcript.ready; AI decisions", { skip }, async () => {
  const db = await setup();
  const { NextRequest } = await import("next/server");
  const V = await import("@/lib/voiceServer");
  const route = await import("@/app/api/voice/worker/sync/route");
  const W = await import("../voice-worker/worker.mjs");
  const { Queue } = await import("../voice-worker/lib/queue.mjs");
  const dir = mkdtempSync(join(tmpdir(), "voice-test-"));
  const cfg = { ...W.cfg, secret: SECRET, data: dir, fake: true, origins: ["http://localhost:3002"], crm: "http://crm.test" };
  const queue = new Queue(dir);
  // the worker's fetch goes straight into the route handler
  const toCrm = (async (u: string, init: RequestInit) => route.POST(new NextRequest(u, init as never))) as typeof fetch;
  const server = W.makeServer(queue, cfg);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as { port: number }).port;
  try {
    const lead = await db.lead.create({ data: { name: "Олена Квіти", phone: "380991112233", status: "QUALIFIED", tags: [], usedServices: [], customFields: {} } });
    const c = (await V.createCall(lead.id, { source: "record", fileName: "запис.webm", durationSec: 62, userId: "owner" })) as { id: string; upload: { url: string; token: string } };
    assert.ok(c.id && c.upload.url.endsWith("/upload"));
    const up = (token: string, origin = "http://localhost:3002") => fetch(`http://127.0.0.1:${port}/upload`, { method: "POST", headers: { origin, "x-upload-token": token, "x-file-name": "zapis.webm", "content-type": "audio/webm" }, body: new Uint8Array(2048).fill(7) });
    assert.equal((await up("call_000000000000000000000000.9999999999.bad")).status, 401, "bad token");
    assert.equal((await up(c.upload.token, "https://evil.example")).status, 403, "foreign origin");
    const pre = await fetch(`http://127.0.0.1:${port}/upload`, { method: "OPTIONS", headers: { origin: "http://localhost:3002", "access-control-request-private-network": "true" } });
    assert.equal(pre.headers.get("access-control-allow-private-network"), "true");
    assert.equal((await up(c.upload.token)).status, 202);
    assert.equal((await up(c.upload.token)).status, 200, "the same upload twice → no second job");
    assert.equal(queue.jobs().length, 1);

    // sync without / with a wrong secret → 401
    assert.equal((await route.POST(new NextRequest("http://x/api/voice/worker/sync", { method: "POST", body: "{}" }))).status, 401);
    assert.equal((await route.POST(new NextRequest("http://x/api/voice/worker/sync", { method: "POST", headers: { authorization: "Bearer nope" }, body: "{}" }))).status, 401);

    await W.syncOnce(queue, cfg, toCrm);
    assert.equal((await V.getCall(c.id))?.status, "queued");
    // the Mac «sleeps» mid-job: the job is processing when the process dies → back to the queue on start
    queue.set(c.id, { state: "processing" });
    assert.equal(new Queue(dir).recover(), 1);
    assert.equal(queue.get(c.id).state, "queued");

    assert.equal(await W.workOnce(queue, cfg), true);
    const outbox = queue.outbox();
    await W.syncOnce(queue, cfg, toCrm);
    const done = await V.getCall(c.id);
    assert.equal(done?.status, "done");
    assert.equal(done?.language, "uk");
    assert.equal(done?.segments?.length, 3);
    assert.match(done?.text ?? "", /квіткового магазину/);
    assert.deepEqual(readdirSync(join(dir, "queue")), [], "audio and job deleted after the CRM has the transcript");
    // the same final update again (a lost answer) → nothing changes, transcript.ready only once
    const again = await V.workerSync({ updates: outbox }, new Date(), (await import("@/lib/callAnalysisServer")).onTranscriptReady);
    assert.deepEqual(again.ready, []);
    const ev = await db.$queryRaw<{ type: string; payload: { call: { id: string; segments: unknown[] }; answer: { path: string }; fields: Record<string, unknown> } }[]>`SELECT "type","payload" FROM "BotOutbox"`;
    assert.equal(ev.length, 1);
    assert.equal(ev[0].type, "transcript.ready");
    assert.equal(ev[0].payload.call.id, c.id);
    assert.equal(ev[0].payload.call.segments.length, 3);
    assert.equal(ev[0].payload.answer.path, `/api/bot/conversations/${c.id}/analysis`);
    assert.ok("niche" in ev[0].payload.fields);
    // the «Шаблон КП» preset goes along: no site type yet → landing, uk (the AI fits it to the conversation)
    const kpPreset = (ev[0].payload as unknown as { kpPreset: { type: string; lang: string; headline: string; steps: string } }).kpPreset;
    assert.equal(kpPreset.type, "landing");
    assert.equal(kpPreset.lang, "uk");
    assert.ok(kpPreset.headline.length > 10 && kpPreset.steps.split("|").length === 3);

    // a failed job → «Повторити» → the worker gets it back (it still has the audio) → done
    const c2 = (await V.createCall(lead.id, { source: "upload", fileName: "a.mp3" })) as { id: string; upload: { url: string; token: string } };
    assert.equal((await up(c2.upload.token)).status, 202);
    await W.workOnce(queue, { ...cfg, fake: false, maxLoad: 10_000, whisper: "/nonexistent/whisper-cli" });
    await W.syncOnce(queue, cfg, toCrm);
    const failed = await V.getCall(c2.id);
    assert.equal(failed?.status, "error");
    assert.match(failed?.error ?? "", /setup\.sh/);
    assert.equal(await V.retryCall(c2.id), true);
    assert.equal(await V.retryCall(c2.id), false, "only a failed call can be retried");
    const j = await W.syncOnce(queue, cfg, toCrm);
    assert.deepEqual(j.retry, [c2.id]);
    await W.workOnce(queue, cfg);
    await W.syncOnce(queue, cfg, toCrm);
    assert.equal((await V.getCall(c2.id))?.status, "done");
    // a retry whose audio is gone → a clear error
    await db.$executeRaw`UPDATE "LeadCall" SET "status" = 'error' WHERE "id" = ${c2.id}`;
    await V.retryCall(c2.id);
    await W.syncOnce(queue, cfg, toCrm);
    assert.match((await V.getCall(c2.id))?.error ?? "", /Аудіо немає на Mac/);
    const ws = await V.workerState();
    assert.equal(ws.alive, true);
    assert.equal((await V.workerState(Date.now() + 3 * 60_000)).alive, false, "no sync for 2+ min → the card warns");

    // ── the bot's analysis → «Пропозиції AI» → only confirmed fields reach the lead ──
    const A = await import("@/lib/callAnalysisServer");
    assert.equal((await A.saveAnalysis(c.id, { nonsense: 1 })).status, 400);
    const s1 = await A.saveAnalysis(c.id, { summary: "Магазин квітів, хоче каталог.", niche: "квіти", languages: ["uk", "en"], nextStep: "Надіслати КП до п'ятниці", budget: "до 600 €" });
    assert.equal(s1.status, 200);
    let l = await db.lead.findUniqueOrThrow({ where: { id: lead.id } });
    assert.equal(l.niche, null, "nothing written without the owner");
    if (s1.status !== 200) return;
    assert.equal((await A.decide(s1.id, "niche", "apply", undefined, "owner")).status, 200);
    assert.equal((await A.decide(s1.id, "languages", "apply", ["uk", "pl", "en"], "owner")).status, 200);
    assert.equal((await A.decide(s1.id, "budget", "reject", undefined, "owner")).status, 200);
    l = await db.lead.findUniqueOrThrow({ where: { id: lead.id } });
    assert.equal(l.niche, "квіти");
    assert.equal(l.languages, "uk, pl, en");
    assert.equal(l.hasExtraLang, true);
    assert.equal(l.budget, null, "rejected → untouched");
    assert.equal(await db.task.count({ where: { leadId: lead.id } }), 0, "no task before the owner confirms");
    const t1 = await A.decide(s1.id, "nextStep", "apply", undefined, "owner");
    await A.decide(s1.id, "nextStep", "apply", undefined, "owner");
    assert.ok(t1.status === 200 && t1.taskId);
    assert.equal(await db.task.count({ where: { leadId: lead.id } }), 1, "one task even after a double click");
    // the bot repeats its answer → suggestions replaced, decisions kept
    const s2 = await A.saveAnalysis(c.id, { niche: "флористика", summary: "Інше" });
    assert.ok(s2.status === 200 && s2.replaced);
    const facts = await A.leadFacts(lead.id);
    assert.equal(facts.niche, "квіти");
    assert.deepEqual(facts.languages, ["uk", "pl", "en"]);
    assert.equal(facts.budget, undefined);

    // the Bot API endpoint (token auth)
    const Auth = await import("@/lib/botAuthServer");
    const token = (await Auth.issueToken()).token;
    const br = await import("@/app/api/bot/conversations/[id]/analysis/route");
    const call = (t: string | null, body: unknown) => br.POST(new NextRequest(`http://x/api/bot/conversations/${c.id}/analysis`, { method: "POST", headers: { "content-type": "application/json", ...(t ? { authorization: `Bearer ${t}` } : {}) }, body: JSON.stringify(body) }), { params: Promise.resolve({ id: c.id }) });
    assert.equal((await call(null, { niche: "x" })).status, 401);
    const notReady = await br.POST(new NextRequest(`http://x/api/bot/conversations/${c2.id}/analysis`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ niche: "x" }) }), { params: Promise.resolve({ id: c2.id }) });
    assert.equal(notReady.status, 409, "a failed call has no transcript");
    const ok = await call(token, { niche: "квіти", pages: [{ name: "Головна", blocks: ["Перший екран"] }] });
    assert.equal(ok.status, 200);
    assert.deepEqual((await ok.json()).analysis.fields, ["niche", "pages"]);
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
    await db.$executeRawUnsafe(`TRUNCATE "Lead", "Setting", "Task", "Activity", "LeadAction", "BotOutbox", "LeadCall", "CallAnalysis" CASCADE`);
  }
});
