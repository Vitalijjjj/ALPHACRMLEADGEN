// Mac worker for «Розмови» (CRM lead card). Run: `npm start` (or launchd, see README.md).
// 1. The browser sends the audio straight here: POST http://127.0.0.1:3005/upload with the CRM's upload token (no CRM call needed).
// 2. Jobs wait in data/queue/ (survive restarts / sleep), one at a time, only while the Mac is not overloaded (load < MAX_LOAD).
// 3. whisper.cpp → the transcript goes to the CRM (POST /api/voice/worker/sync, Bearer VOICE_WORKER_SECRET); the audio is deleted
//    once the CRM has it. A failed job keeps its audio 24 h for «Повторити».
// Logs: call ids and states only — never the secret, the token, the audio or the transcript text.
import http from "node:http";
import os from "node:os";
import { createWriteStream, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Queue } from "./lib/queue.mjs";
import { checkUploadToken } from "./lib/token.mjs";
import { parseHint } from "./lib/prompt.mjs";
import { transcribe } from "./lib/transcribe.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const env = process.env;
export const cfg = {
  crm: (env.CRM_URL || "http://localhost:3002").replace(/\/+$/, ""),
  secret: env.VOICE_WORKER_SECRET || "",
  port: Number(env.VOICE_PORT || 3005),
  origins: (env.VOICE_ALLOWED_ORIGINS || "http://localhost:3002").split(",").map((s) => s.trim()).filter(Boolean),
  data: resolve(HERE, env.VOICE_DATA_DIR || "data"),
  whisper: env.WHISPER_BIN || "/opt/homebrew/bin/whisper-cli",
  model: resolve(HERE, env.WHISPER_MODEL || "models/ggml-large-v3-turbo.bin"),
  ffmpeg: env.FFMPEG_BIN || "/opt/homebrew/bin/ffmpeg",
  maxLoad: Number(env.MAX_LOAD || 16),
  threads: Number(env.THREADS || Math.max(2, Math.min(8, os.cpus().length - 2))),
  fake: env.VOICE_FAKE === "1",
  maxBytes: 400 * 1024 * 1024,
  syncMs: Number(env.SYNC_MS || 20_000),
};
const EXT = ["mp3", "m4a", "ogg", "webm", "wav", "mp4", "aac", "opus"];
const log = (...a) => console.log(new Date().toISOString(), ...a);

export function extOf(name, mime) {
  const e = String(name || "").split(".").pop().toLowerCase();
  if (EXT.includes(e)) return e;
  const m = String(mime || "");
  return m.includes("webm") ? "webm" : m.includes("ogg") ? "ogg" : m.includes("mpeg") ? "mp3" : m.includes("wav") ? "wav" : m.includes("mp4") || m.includes("aac") ? "m4a" : null;
}

// ── HTTP: only the upload from the CRM page (CORS for the CRM origins, Chrome's private-network preflight) ──
export function makeServer(queue, c = cfg, onQueued = () => {}) {
  return http.createServer((req, res) => {
    const origin = req.headers.origin || "";
    const allowed = c.origins.includes(origin);
    const head = { "Content-Type": "application/json", "Cache-Control": "no-store", ...(allowed ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" } : {}) };
    const send = (code, body) => { res.writeHead(code, head); res.end(JSON.stringify(body)); };
    if (req.method === "OPTIONS") {
      if (!allowed) return send(403, { error: "origin" });
      res.writeHead(204, { ...head, "Access-Control-Allow-Methods": "POST, GET", "Access-Control-Allow-Headers": "content-type, x-upload-token, x-file-name, x-hint", "Access-Control-Allow-Private-Network": "true", "Access-Control-Max-Age": "600" });
      return res.end();
    }
    if (req.method === "GET" && req.url === "/health") return send(200, { ok: true, queue: queue.jobs().filter((j) => j.state !== "error").length });
    if (req.method !== "POST" || req.url !== "/upload") return send(404, { error: "not found" });
    if (origin && !allowed) return send(403, { error: "Ця сторінка не може передавати аудіо (VOICE_ALLOWED_ORIGINS)" });
    const callId = checkUploadToken(c.secret, req.headers["x-upload-token"]);
    if (!callId) return send(401, { error: "Невірний або прострочений токен — онови картку" });
    if (queue.get(callId)) { req.resume(); return send(200, { ok: true, already: true }); }
    const ext = extOf(decodeURIComponent(String(req.headers["x-file-name"] || "")), req.headers["content-type"]);
    if (!ext) { req.resume(); return send(415, { error: "Формат: mp3, m4a, ogg, webm, wav" }); }
    const len = Number(req.headers["content-length"] || 0);
    if (len > c.maxBytes) { req.resume(); return send(413, { error: "Файл більший за 400 МБ" }); }
    const part = join(queue.q, `${callId}.${ext}.part`);
    const out = createWriteStream(part, { mode: 0o600 });
    let size = 0, failed = false;
    req.on("data", (d) => { size += d.length; if (size > c.maxBytes && !failed) { failed = true; req.unpipe(out); out.destroy(); rmSync(part, { force: true }); send(413, { error: "Файл більший за 400 МБ" }); req.destroy(); } });
    req.pipe(out);
    out.on("finish", () => {
      if (failed) return;
      if (!size) { rmSync(part, { force: true }); return send(400, { error: "Порожній файл" }); }
      renameSync(part, join(queue.q, `${callId}.${ext}`));
      queue.add(callId, ext, Date.now(), parseHint(req.headers["x-hint"]));
      queue.report({ callId, status: "queued" });
      log("queued", callId, `${Math.round(size / 1024)} KB`);
      send(202, { ok: true, callId });
      onQueued();
    });
    out.on("error", () => { if (!failed) { failed = true; rmSync(part, { force: true }); send(500, { error: "Не вдалося записати файл" }); } });
  });
}

// ── sync with the CRM ──
export async function syncOnce(queue, c = cfg, fetchImpl = fetch) {
  const updates = queue.outbox();
  const body = { updates, have: queue.held(), info: { queue: queue.jobs().filter((j) => j.state === "queued" || j.state === "processing").length, load: os.loadavg()[0], model: c.fake ? "fake" : c.model.split("/").pop(), version: "1.0.0" } };
  const r = await fetchImpl(`${c.crm}/api/voice/worker/sync`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${c.secret}` }, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
  if (r.status === 401) throw new Error("CRM: 401 — VOICE_WORKER_SECRET не збігається");
  if (!r.ok) throw new Error(`CRM: ${r.status}`);
  const j = await r.json();
  queue.sent(updates.map((u) => u.seq));
  // the CRM has the final result → the audio goes
  for (const u of updates) if (u.status === "done") queue.drop(u.callId);
  for (const id of j.drop ?? []) queue.drop(id);
  for (const id of j.retry ?? []) if (queue.get(id)) { queue.set(id, { state: "queued", attempts: 0 }); queue.report({ callId: id, status: "queued" }); log("retry", id); }
  return j;
}

// ── the job loop: one job at a time, only when the Mac is not overloaded ──
export async function workOnce(queue, c = cfg) {
  const job = queue.next();
  if (!job) return false;
  const load = os.loadavg()[0];
  if (!c.fake && load > c.maxLoad) { log(`load ${load.toFixed(1)} > ${c.maxLoad} — waiting`); return false; }
  queue.set(job.callId, { state: "processing", attempts: (job.attempts ?? 0) + 1 });
  queue.report({ callId: job.callId, status: "processing", progress: 0 });
  const t0 = Date.now();
  let last = 0;
  try {
    const r = await transcribe(queue.audioPath(job), c, (p) => { if (p - last >= 10) { last = p; queue.report({ callId: job.callId, status: "processing", progress: p }); } }, job.hint ?? null);
    const elapsedSec = Math.round((Date.now() - t0) / 1000);
    queue.set(job.callId, { state: "done" });
    queue.report({ callId: job.callId, status: "done", segments: r.segments, language: r.language, durationSec: r.durationSec, model: r.model, elapsedSec });
    log("done", job.callId, `${r.segments.length} segments, ${elapsedSec}s for ${Math.round(r.durationSec ?? 0)}s of audio`);
  } catch (e) {
    const msg = String(e instanceof Error ? e.message : e).slice(0, 280);
    queue.set(job.callId, { state: "error", error: msg });
    queue.report({ callId: job.callId, status: "error", error: msg });
    log("error", job.callId, msg.split("\n")[0]);
  }
  return true;
}

/** only one worker per data folder (launchd + a manual start would fight over the queue) */
function lock(dir) {
  const f = join(dir, "worker.pid");
  if (existsSync(f)) {
    const pid = Number(readFileSync(f, "utf8"));
    try { if (pid && pid !== process.pid) { process.kill(pid, 0); console.error(`Уже працює воркер (pid ${pid}) — вихід`); process.exit(0); } } catch { /* stale */ }
  }
  writeFileSync(f, String(process.pid), { mode: 0o600 });
  process.on("exit", () => { try { if (Number(readFileSync(f, "utf8")) === process.pid) rmSync(f); } catch { /* gone */ } });
}

async function main() {
  if (!cfg.secret) { console.error("Немає VOICE_WORKER_SECRET у voice-worker/.env"); process.exit(1); }
  const queue = new Queue(cfg.data);
  lock(cfg.data);
  const back = queue.recover();
  if (back) log(`recovered ${back} interrupted job(s)`);
  let busy = false, syncing = false, lastOk = 0;
  const sync = async () => {
    if (syncing) return; syncing = true;
    try { await syncOnce(queue); if (!lastOk) log("зв'язок із CRM є"); lastOk = Date.now(); }
    catch (e) { if (Date.now() - lastOk > 5 * 60_000 || !lastOk) log("sync:", e instanceof Error ? e.message : e); }
    finally { syncing = false; }
  };
  const work = async () => {
    if (busy) return; busy = true;
    try { while (await workOnce(queue)) await sync(); } finally { busy = false; }
  };
  makeServer(queue, cfg, () => { void sync(); void work(); }).listen(cfg.port, "127.0.0.1", () => log(`voice worker on 127.0.0.1:${cfg.port}${cfg.fake ? " (FAKE)" : ""}`));
  setInterval(sync, cfg.syncMs);
  setInterval(work, 30_000);   // also re-checks the load while waiting
  setInterval(() => { const g = queue.sweep(); if (g.length) log(`swept ${g.length} old failed job(s)`); }, 3600_000);
  // after sleep the timers simply fire again; the queue on disk is the source of truth
  void sync(); void work();
  const stop = () => { log("stop"); process.exit(0); };
  process.on("SIGTERM", stop); process.on("SIGINT", stop);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) void main();
