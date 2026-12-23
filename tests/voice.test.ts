import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, existsSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canMove, cleanSegments, searchSegments, audioExt, fmtClock } from "@/lib/voice";
import { uploadToken, checkUploadToken } from "@/lib/voiceToken";
import { parseAnalysis, fieldText, fieldFromText, confirmedFacts } from "@/lib/callAnalysis";

test("call statuses only move forward; done / error are final for the worker", () => {
  assert.ok(canMove("uploading", "queued") && canMove("queued", "processing") && canMove("processing", "done") && canMove("processing", "error"));
  assert.ok(canMove("processing", "queued"), "the Mac slept mid-job");
  assert.ok(canMove("processing", "processing"), "progress");
  assert.ok(!canMove("done", "processing") && !canMove("done", "error") && !canMove("error", "processing") && !canMove("queued", "queued"));
});

test("upload token: the CRM's (TS) and the worker's (mjs) checks agree; expiry, other secret, tampering", async () => {
  // @ts-expect-error — plain JS module of the worker
  const W = await import("../voice-worker/lib/token.mjs");
  const id = "call_0123456789abcdef01234567";
  const t = uploadToken("s3cret", id, 1_000_000);
  assert.equal(checkUploadToken("s3cret", t, 1_000_000), id);
  assert.equal(W.checkUploadToken("s3cret", t, 1_000_000), id);
  assert.equal(W.checkUploadToken("other", t, 1_000_000), null);
  assert.equal(W.checkUploadToken("s3cret", t, 1_000_000 + 4 * 3600_000), null, "expired");
  assert.equal(W.checkUploadToken("s3cret", t.replace(id, "call_ffffffffffffffffffffffff"), 1_000_000), null);
  assert.equal(checkUploadToken("", t, 1_000_000), null);
});

test("segments: cleaned, sorted, searchable; formats", () => {
  const s = cleanSegments([{ start: 5, end: 7, text: " Бюджет  до 600 " }, { start: 1, end: 2, text: "Добрий день" }, { start: "x", text: "bad" }, { start: 3, text: "" }]);
  assert.deepEqual(s.map((x) => x.text), ["Добрий день", "Бюджет до 600"]);
  assert.deepEqual(searchSegments(s, "бюджет 600"), [1]);
  assert.deepEqual(searchSegments(s, ""), []);
  assert.equal(audioExt("a.M4A"), "m4a"); assert.equal(audioExt("blob", "audio/webm;codecs=opus"), "webm"); assert.equal(audioExt("x.exe"), null);
  assert.equal(fmtClock(3725), "1:02:05"); assert.equal(fmtClock(65), "1:05");
});

test("worker queue on disk: recover after restart, outbox keeps a final update, 24 h sweep of failed audio", async () => {
  // @ts-expect-error — plain JS module of the worker
  const { Queue } = await import("../voice-worker/lib/queue.mjs");
  const dir = mkdtempSync(join(tmpdir(), "vq-"));
  try {
    const q = new Queue(dir);
    const id = "call_aaaaaaaaaaaaaaaaaaaaaaaa";
    writeFileSync(join(dir, "queue", `${id}.webm`), "x");
    q.add(id, "webm", 1);
    q.set(id, { state: "processing" });
    assert.equal(new Queue(dir).recover(), 1);
    assert.equal(q.next().callId, id);
    q.report({ callId: id, status: "done", segments: [] });
    q.report({ callId: id, status: "processing", progress: 50 });
    assert.equal(q.outbox()[0].status, "done", "a late progress never replaces the result");
    const seq = q.outbox()[0].seq;
    q.report({ callId: "call_bbbbbbbbbbbbbbbbbbbbbbbb", status: "queued" });
    q.sent([seq]);
    assert.deepEqual(q.outbox().map((x: { callId: string }) => x.callId), ["call_bbbbbbbbbbbbbbbbbbbbbbbb"]);
    q.set(id, { state: "error" }, 1000);
    assert.deepEqual(q.sweep(24 * 3600_000, 1000 + 25 * 3600_000), [id]);
    assert.equal(existsSync(join(dir, "queue", `${id}.webm`)), false);
    writeFileSync(join(dir, "queue", "call_c.webm.part"), "x"); utimesSync(join(dir, "queue", "call_c.webm.part"), 0, 0);
    q.sweep();
    assert.equal(existsSync(join(dir, "queue", "call_c.webm.part")), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("AI analysis: validation, text round trip, confirmed facts", () => {
  assert.equal(parseAnalysis(null).ok, false);
  assert.equal(parseAnalysis({ foo: 1 }).ok, false);
  const p = parseAnalysis({ niche: " квіти ", needs: "заявки", pages: ["Головна", { name: "Каталог", blocks: ["Фільтри", 3] }], languages: ["uk"], kpDraft: { price: "від 550 €", junk: 1 } });
  assert.ok(p.ok);
  if (!p.ok) return;
  assert.equal(p.data.niche, "квіти");
  assert.deepEqual(p.data.needs, ["заявки"]);
  assert.deepEqual(p.data.pages, [{ name: "Головна", blocks: [] }, { name: "Каталог", blocks: ["Фільтри"] }]);
  assert.deepEqual(p.data.kpDraft, { price: "від 550 €" });
  const t = fieldText("pages", p.data.pages);
  assert.equal(t, "Головна\nКаталог: Фільтри");
  assert.deepEqual(fieldFromText("pages", t), p.data.pages);
  assert.deepEqual(fieldFromText("kpDraft", fieldText("kpDraft", { price: "від 550 €", timeline: "3 тижні" })), { timeline: "3 тижні", price: "від 550 €" });
  const facts = confirmedFacts([
    { data: { niche: "нове" }, decisions: { niche: { state: "rejected", at: "", by: null } } },
    { data: { niche: "старе", budget: "500" }, decisions: { niche: { state: "applied", value: "старе (ред.)", at: "", by: null } } },
  ]);
  assert.deepEqual(facts, { niche: "старе (ред.)" });
});
