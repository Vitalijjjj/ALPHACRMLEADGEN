// A queue on disk: data/queue/<callId>.json (+ the audio <callId>.<ext>). Survives restarts and sleep: a job left «processing»
// (the Mac slept / the process died) goes back to «queued» on start. Updates for the CRM wait in data/outbox.json until it answers.
import { mkdirSync, readdirSync, readFileSync, writeFileSync, renameSync, rmSync, existsSync, statSync, chmodSync } from "node:fs";
import { join } from "node:path";

export class Queue {
  constructor(dir) {
    this.dir = dir; this.q = join(dir, "queue"); this.outboxFile = join(dir, "outbox.json");
    mkdirSync(this.q, { recursive: true, mode: 0o700 });
    try { chmodSync(dir, 0o700); chmodSync(this.q, 0o700); } catch { /* not ours to fix */ }
  }
  jobFile(id) { return join(this.q, `${id}.json`); }
  /** write atomically: a crash mid-write never leaves half a file */
  write(file, data) { const tmp = `${file}.tmp`; writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 }); renameSync(tmp, file); }
  jobs() {
    return readdirSync(this.q).filter((f) => f.endsWith(".json")).map((f) => { try { return JSON.parse(readFileSync(join(this.q, f), "utf8")); } catch { return null; } })
      .filter(Boolean).sort((a, b) => a.createdAt - b.createdAt);
  }
  get(id) { try { return JSON.parse(readFileSync(this.jobFile(id), "utf8")); } catch { return null; } }
  put(job) { this.write(this.jobFile(job.callId), job); return job; }
  audioPath(job) { return join(this.q, `${job.callId}.${job.ext}`); }
  /** hint = { name, niche } of the lead for the whisper prompt (kept with the job, gone with it) */
  add(callId, ext, now = Date.now(), hint = null) { return this.put({ callId, ext, state: "queued", attempts: 0, createdAt: now, updatedAt: now, ...(hint ? { hint } : {}) }); }
  /** on start: interrupted jobs go back to the queue */
  recover(now = Date.now()) {
    let n = 0;
    for (const j of this.jobs()) if (j.state === "processing") { this.put({ ...j, state: "queued", updatedAt: now }); n++; }
    return n;
  }
  next() { return this.jobs().find((j) => j.state === "queued" && existsSync(this.audioPath(j))) ?? null; }
  set(id, patch, now = Date.now()) { const j = this.get(id); return j ? this.put({ ...j, ...patch, updatedAt: now }) : null; }
  /** the audio and the job are gone for good (after success, or when the CRM no longer wants it) */
  drop(id) {
    for (const f of readdirSync(this.q)) if (f.startsWith(`${id}.`)) rmSync(join(this.q, f), { force: true });
  }
  /** failed jobs keep their audio for «Повторити» — at most `ttlMs` (24 h) */
  sweep(ttlMs = 24 * 3600_000, now = Date.now()) {
    const gone = [];
    for (const j of this.jobs()) if (j.state === "error" && now - j.updatedAt > ttlMs) { this.drop(j.callId); gone.push(j.callId); }
    // leftovers of an interrupted upload
    for (const f of readdirSync(this.q)) if (f.endsWith(".part") && now - statSync(join(this.q, f)).mtimeMs > 3600_000) rmSync(join(this.q, f), { force: true });
    return gone;
  }
  /** calls whose audio is still here (the CRM hands back retries only for these) */
  held() { return this.jobs().filter((j) => existsSync(this.audioPath(j))).map((j) => j.callId); }
  // ── updates for the CRM: kept until a sync succeeds (the newest per call wins, a final one is never replaced by a progress one) ──
  outbox() { try { return JSON.parse(readFileSync(this.outboxFile, "utf8")); } catch { return []; } }
  report(u) {
    u = { ...u, seq: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}` };
    const list = this.outbox();
    const i = list.findIndex((x) => x.callId === u.callId);
    if (i >= 0 && (list[i].status === "done" || list[i].status === "error") && u.status === "processing") return;
    if (i >= 0) list[i] = u; else list.push(u);
    this.write(this.outboxFile, list);
  }
  /** the CRM has seen these updates (by seq — an update added during the sync stays) */
  sent(seqs) { this.write(this.outboxFile, this.outbox().filter((x) => !seqs.includes(x.seq))); }
}
