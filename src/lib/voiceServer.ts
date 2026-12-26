// «Розмови» — server part. Lazy table "LeadCall" (nothing on existing tables). The audio itself is never here: only status + transcript.
import { randomBytes, timingSafeEqual } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { db, ensureSchema } from "@/lib/db";
import { splitSql } from "@/lib/contextSchema";
import { uploadToken } from "@/lib/voiceToken";
import { canMove, cleanSegments, transcriptText, WORKER_STALE_MS, LANGS, MAX_AUDIO_SECONDS, type CallStatus, type Segment } from "@/lib/voice";
import { TestEnvError, newTablesAllowed } from "@/lib/devDbGuard";

export const VOICE_SQL = `CREATE TABLE IF NOT EXISTS "LeadCall" (
  "id"          TEXT PRIMARY KEY,
  "leadId"      TEXT NOT NULL REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "source"      TEXT NOT NULL DEFAULT 'upload',            -- record | upload
  "fileName"    TEXT,
  "durationSec" INTEGER,
  "status"      TEXT NOT NULL DEFAULT 'uploading',         -- uploading | queued | processing | done | error
  "progress"    INTEGER,
  "language"    TEXT,
  "segments"    JSONB,
  "text"        TEXT,
  "error"       TEXT,
  "retry"       BOOLEAN NOT NULL DEFAULT false,
  "model"       TEXT,
  "elapsedSec"  INTEGER,
  "userId"      TEXT,
  "createdAt"   TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"   TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "doneAt"      TIMESTAMPTZ(3)
);
CREATE INDEX IF NOT EXISTS "LeadCall_leadId_idx" ON "LeadCall" ("leadId", "createdAt");
CREATE INDEX IF NOT EXISTS "LeadCall_status_idx" ON "LeadCall" ("status");
`;

let ready: Promise<void> | null = null;
export function ensureVoiceSchema(): Promise<void> {
  if (!newTablesAllowed()) return Promise.reject(new TestEnvError());
  ready ??= (async () => {
    await ensureSchema();
    for (const s of splitSql(VOICE_SQL)) await db.$executeRawUnsafe(s);
  })().catch((e) => { ready = null; throw e; });
  return ready;
}

export type CallRow = {
  id: string; leadId: string; source: string; fileName: string | null; durationSec: number | null; status: CallStatus; progress: number | null;
  language: string | null; segments: Segment[] | null; text: string | null; error: string | null; retry: boolean; model: string | null;
  elapsedSec: number | null; createdAt: Date; updatedAt: Date; doneAt: Date | null;
};

export async function listCalls(leadId: string): Promise<CallRow[]> {
  await ensureVoiceSchema();
  return db.$queryRaw<CallRow[]>`SELECT "id","leadId","source","fileName","durationSec","status","progress","language","segments","text","error","retry","model","elapsedSec","createdAt","updatedAt","doneAt"
    FROM "LeadCall" WHERE "leadId" = ${leadId} ORDER BY "createdAt" DESC LIMIT 200`;
}
export async function getCall(id: string): Promise<CallRow | null> {
  await ensureVoiceSchema();
  return (await db.$queryRaw<CallRow[]>`SELECT * FROM "LeadCall" WHERE "id" = ${id}`)[0] ?? null;
}

export const workerSecret = () => process.env.VOICE_WORKER_SECRET ?? "";
export const workerUrl = () => (process.env.VOICE_WORKER_URL || "http://127.0.0.1:3005").replace(/\/+$/, "");

/** { name, niche } → base64url JSON for the worker's x-hint header ("" when there is nothing useful) */
export function whisperHint(l: { name?: string | null; niche?: string | null } | null): string {
  const first = (l?.name ?? "").trim().split(/\s+/)[0] ?? "";
  const name = /^(угода|лід|lead)$/i.test(first) || /^[#\d+]/.test(first) ? "" : first.slice(0, 40);
  const niche = (l?.niche ?? "").trim().slice(0, 60);
  return name || niche ? Buffer.from(JSON.stringify({ name, niche }), "utf8").toString("base64url") : "";
}

/** a new call: the row + where / how the browser hands the audio to the Mac worker */
export async function createCall(leadId: string, o: { source: "record" | "upload"; fileName?: string | null; durationSec?: number | null; userId?: string | null }) {
  await ensureVoiceSchema();
  const secret = workerSecret();
  if (!secret) return { error: "Розпізнавання не налаштоване: немає VOICE_WORKER_SECRET (див. voice-worker/README.md)" } as const;
  const dur = o.durationSec && Number.isFinite(o.durationSec) ? Math.round(o.durationSec) : null;
  if (dur && dur > MAX_AUDIO_SECONDS) return { error: "Запис довший за 2 години" } as const;
  const id = `call_${randomBytes(12).toString("hex")}`;
  const name = (o.fileName ?? "").replace(/[\\/\0]/g, "_").slice(0, 120) || null;
  await db.$executeRaw`INSERT INTO "LeadCall" ("id","leadId","source","fileName","durationSec","userId") VALUES (${id}, ${leadId}, ${o.source}, ${name}, ${dur}, ${o.userId ?? null})`;
  // whisper prompt hint: the client's first name and niche (the browser hands it to the worker with the audio; nothing else of the lead)
  const lead = await db.lead.findUnique({ where: { id: leadId }, select: { name: true, niche: true } });
  return { id, upload: { url: `${workerUrl()}/upload`, token: uploadToken(secret, id), hint: whisperHint(lead) } } as const;
}

/** «Повторити»: only a failed call; the worker re-runs it if it still has the audio, otherwise the call says so */
export async function retryCall(id: string) {
  await ensureVoiceSchema();
  const n = await db.$executeRaw`UPDATE "LeadCall" SET "status" = 'queued', "retry" = true, "error" = NULL, "progress" = NULL, "updatedAt" = NOW()
    WHERE "id" = ${id} AND "status" IN ('error')`;
  return n > 0;
}
/** a call that never reached the worker (the upload failed in the browser) */
export async function failUpload(id: string, error: string) {
  await ensureVoiceSchema();
  await db.$executeRaw`UPDATE "LeadCall" SET "status" = 'error', "error" = ${error.slice(0, 300)}, "updatedAt" = NOW() WHERE "id" = ${id} AND "status" = 'uploading'`;
}

// ── the worker ──
export function checkWorkerAuth(header: string | null): boolean {
  const secret = workerSecret();
  const got = (header ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!secret || !got) return false;
  const a = Buffer.from(secret), b = Buffer.from(got);
  return a.length === b.length && timingSafeEqual(a, b);
}

export type WorkerUpdate = { callId?: unknown; status?: unknown; progress?: unknown; durationSec?: unknown; language?: unknown; segments?: unknown; error?: unknown; model?: unknown; elapsedSec?: unknown };
export type SyncBody = { updates?: unknown; have?: unknown; info?: unknown };
export type SyncResult = { applied: string[]; ignored: string[]; retry: string[]; drop: string[]; ready: string[] };

/**
 * One sync of the Mac worker. Idempotent: the same body twice changes nothing more (statuses only move forward, a «done» stays).
 * `have` — calls whose audio the worker still holds: a retry is handed back only for those, the rest of the retries fail with a hint;
 * held calls the CRM no longer wants (deleted lead, done) are returned in `drop` so the worker deletes the audio.
 */
export async function workerSync(body: SyncBody, now = new Date(), onReady?: (callId: string) => Promise<unknown>): Promise<SyncResult> {
  await ensureVoiceSchema();
  const updates = (Array.isArray(body.updates) ? body.updates : []).slice(0, 200) as WorkerUpdate[];
  const have = (Array.isArray(body.have) ? body.have : []).map(String).filter((x) => /^call_[a-f0-9]{24}$/.test(x)).slice(0, 1000);
  const out: SyncResult = { applied: [], ignored: [], retry: [], drop: [], ready: [] };
  for (const u of updates) {
    const id = String(u.callId ?? "");
    const to = String(u.status ?? "") as CallStatus;
    const cur = /^call_[a-f0-9]{24}$/.test(id) ? await getCall(id) : null;
    if (!cur || !["queued", "processing", "done", "error"].includes(to) || !canMove(cur.status, to)) { out.ignored.push(id); continue; }
    const dur = Number(u.durationSec);
    const durSql = Number.isFinite(dur) && dur > 0 ? Math.round(dur) : null;
    if (to === "done") {
      const segs = cleanSegments(u.segments);
      const lang = (LANGS as readonly string[]).includes(String(u.language)) ? String(u.language) : null;
      const n = await db.$executeRaw`UPDATE "LeadCall" SET "status" = 'done', "segments" = ${JSON.stringify(segs)}::jsonb, "text" = ${transcriptText(segs)},
          "language" = ${lang}, "durationSec" = COALESCE(${durSql}, "durationSec"), "model" = ${String(u.model ?? "").slice(0, 60) || null},
          "elapsedSec" = ${Number.isFinite(Number(u.elapsedSec)) ? Math.round(Number(u.elapsedSec)) : null}, "error" = NULL, "progress" = 100, "retry" = false,
          "updatedAt" = ${now}, "doneAt" = ${now}
        WHERE "id" = ${id} AND "status" <> 'done'`;
      if (n > 0) { out.ready.push(id); if (onReady) await onReady(id).catch((e) => console.error("transcript.ready:", e instanceof Error ? e.message : e)); }
    } else if (to === "error") {
      await db.$executeRaw`UPDATE "LeadCall" SET "status" = 'error', "error" = ${String(u.error ?? "Помилка розпізнавання").slice(0, 300)}, "retry" = false, "updatedAt" = ${now} WHERE "id" = ${id} AND "status" NOT IN ('done','error')`;
    } else {
      const p = Number(u.progress);
      await db.$executeRaw`UPDATE "LeadCall" SET "status" = ${to}, "progress" = ${Number.isFinite(p) ? Math.max(0, Math.min(99, Math.round(p))) : null},
        "durationSec" = COALESCE(${durSql}, "durationSec"), "updatedAt" = ${now} WHERE "id" = ${id} AND "status" NOT IN ('done','error')`;
    }
    out.applied.push(id);
  }
  // retries
  const retries = await db.$queryRaw<{ id: string }[]>`SELECT "id" FROM "LeadCall" WHERE "retry" = true AND "status" = 'queued'`;
  for (const r of retries) {
    if (have.includes(r.id)) { out.retry.push(r.id); await db.$executeRaw`UPDATE "LeadCall" SET "retry" = false, "updatedAt" = ${now} WHERE "id" = ${r.id}`; }
    else await db.$executeRaw`UPDATE "LeadCall" SET "status" = 'error', "retry" = false, "error" = 'Аудіо немає на Mac (не дійшло або вже видалене) — запиши ще раз або завантаж файл', "updatedAt" = ${now} WHERE "id" = ${r.id}`;
  }
  // held audio the CRM no longer needs → the worker deletes it
  if (have.length) {
    const known = await db.$queryRaw<{ id: string; status: string }[]>`SELECT "id","status" FROM "LeadCall" WHERE "id" = ANY(${have})`;
    const st = new Map(known.map((k) => [k.id, k.status]));
    out.drop = have.filter((id) => !st.has(id) || st.get(id) === "done");
  }
  const info = body.info && typeof body.info === "object" ? (body.info as Record<string, unknown>) : {};
  const hb = { lastSeen: now.toISOString(), queue: Number(info.queue) || 0, load: Number(info.load) || 0, model: String(info.model ?? "").slice(0, 60), version: String(info.version ?? "").slice(0, 20) };
  await db.setting.upsert({ where: { key: "voiceWorker" }, create: { key: "voiceWorker", value: hb as Prisma.InputJsonObject }, update: { value: hb as Prisma.InputJsonObject } });
  return out;
}

/** for the card: is the Mac worker alive? (null — never seen) */
export async function workerState(now = Date.now()) {
  await ensureSchema();
  const v = (await db.setting.findUnique({ where: { key: "voiceWorker" } }))?.value as { lastSeen?: string; queue?: number; model?: string } | undefined;
  if (!v?.lastSeen) return { seen: false, alive: false, lastSeen: null as string | null, queue: 0, model: null as string | null };
  return { seen: true, alive: now - new Date(v.lastSeen).getTime() < WORKER_STALE_MS, lastSeen: v.lastSeen, queue: v.queue ?? 0, model: v.model ?? null };
}
