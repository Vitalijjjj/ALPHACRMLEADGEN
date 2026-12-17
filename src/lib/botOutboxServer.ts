// The outbox: CRM writes events, the bot claims them every minute (lease 2 min), delivers, acks. Lazy table, nothing on existing ones:
//   BotOutbox (id, type, payload, dueAt, claimedAt, attempts, deliveredAt, lastError, createdAt, dedupKey UNIQUE)
// Retries after a failed delivery: 1, 5, 30 min, then «failed». Reminders older than 6 h are closed as stale. > 5 events to one person
// in a claim → one digest.batch. Test mode: events for others come to the owner as copies with testFor.
import { randomBytes } from "node:crypto";
import { db } from "@/lib/db";
import { CLAIM_MAX, LEASE_MS, MAX_ATTEMPTS, planClaim, publicId, rawId, retryAt, bad, type EventPayload, type OutRow } from "@/lib/botCore";
import { getPeople, ownerOf, testMode } from "@/lib/botAuthServer";

let ready: Promise<unknown> | null = null;
export function ensureOutbox() {
  ready ??= (async () => {
    await db.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "BotOutbox" (
      "id" TEXT PRIMARY KEY, "type" TEXT NOT NULL, "payload" JSONB NOT NULL, "dueAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "claimedAt" TIMESTAMPTZ(3), "attempts" INTEGER NOT NULL DEFAULT 0, "deliveredAt" TIMESTAMPTZ(3), "lastError" TEXT,
      "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "dedupKey" TEXT UNIQUE)`);
    await db.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "BotOutbox_open_idx" ON "BotOutbox" ("deliveredAt", "dueAt")`);
  })().catch((e) => { ready = null; throw e; });
  return ready;
}

export const newId = () => randomBytes(12).toString("hex");

/** add an event; with a `key` only once (a second call with the same key does nothing → null) */
export async function enqueue(type: string, payload: EventPayload, o: { dueAt?: Date; key?: string } = {}): Promise<string | null> {
  await ensureOutbox();
  if (!payload.recipients.length) return null;
  const id = newId();
  const n = await db.$executeRaw`INSERT INTO "BotOutbox" ("id","type","payload","dueAt","dedupKey")
    VALUES (${id}, ${type}, ${JSON.stringify(payload)}::jsonb, ${o.dueAt ?? new Date()}, ${o.key ?? null}) ON CONFLICT ("dedupKey") DO NOTHING`;
  return n > 0 ? id : null;
}

type Row = { id: string; type: string; payload: EventPayload; dueAt: Date; attempts: number };
export type ClaimedEvent = { id: string; type: string; dueAt: string; attempt: number; data: EventPayload };

/** claim: first the events whose time has come are created (`produce`), then up to `limit` are leased for 2 min */
export async function claim(limit: number, now: Date, o: { produce?: (now: Date) => Promise<unknown>; url: (p: string) => string }): Promise<{ leaseSeconds: number; events: ClaimedEvent[] }> {
  await ensureOutbox();
  if (o.produce) await o.produce(now).catch((e) => console.error("bot produce:", e instanceof Error ? e.message : e));
  const lim = Math.max(1, Math.min(CLAIM_MAX, Math.floor(limit) || 50));
  const leaseEnd = new Date(now.getTime() - LEASE_MS);
  const rows = await db.$queryRaw<Row[]>`UPDATE "BotOutbox" SET "claimedAt" = ${now} WHERE "id" IN (
      SELECT "id" FROM "BotOutbox" WHERE "deliveredAt" IS NULL AND "attempts" < ${MAX_ATTEMPTS} AND "dueAt" <= ${now}
        AND ("claimedAt" IS NULL OR "claimedAt" <= ${leaseEnd})
      ORDER BY "dueAt", "createdAt" LIMIT ${CLAIM_MAX} FOR UPDATE SKIP LOCKED)
    RETURNING "id", "type", "payload", "dueAt", "attempts"`;
  rows.sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime() || a.id.localeCompare(b.id));
  const people = await getPeople();
  const plan = planClaim(rows as OutRow[], now, { testMode: await testMode(), owner: ownerOf(people), people, newId, url: o.url });
  for (const c of plan.close) await db.$executeRaw`UPDATE "BotOutbox" SET "deliveredAt" = ${now}, "claimedAt" = NULL, "lastError" = ${c.reason} WHERE "id" = ${c.id}`;
  for (const r of plan.create) {
    await db.$executeRaw`INSERT INTO "BotOutbox" ("id","type","payload","dueAt","claimedAt") VALUES (${r.id}, ${r.type}, ${JSON.stringify(r.payload)}::jsonb, ${r.dueAt}, ${now})`;
  }
  const serve = plan.serve.slice(0, lim);
  const back = plan.serve.slice(lim).map((r) => r.id);
  if (back.length) await db.$executeRaw`UPDATE "BotOutbox" SET "claimedAt" = NULL WHERE "id" = ANY(${back})`;
  // a narrowed original (test mode: the owner was also a recipient) is stored as served
  for (const r of serve) if (!plan.create.includes(r)) await db.$executeRaw`UPDATE "BotOutbox" SET "payload" = ${JSON.stringify(r.payload)}::jsonb WHERE "id" = ${r.id}`;
  return { leaseSeconds: LEASE_MS / 1000, events: serve.map((r) => ({ id: publicId(r.id), type: r.type, dueAt: r.dueAt.toISOString(), attempt: r.attempts + 1, data: r.payload })) };
}

export type AckBody = { ids?: unknown; results?: unknown };
export async function ack(body: AckBody, now: Date) {
  await ensureOutbox();
  const ids = Array.isArray(body.ids) ? body.ids.map(String) : [];
  const results = Array.isArray(body.results) ? body.results.filter((r) => r && typeof r === "object").map((r) => r as { id?: unknown; ok?: unknown; error?: unknown }) : [];
  if (!ids.length && !results.length) throw bad("Порожнє підтвердження");
  if (ids.length + results.length > 500) throw bad("Забагато подій за раз");
  const outcome = new Map<string, { ok: boolean; error?: string }>();
  for (const id of ids) outcome.set(rawId(id), { ok: true });
  for (const r of results) if (r.id) outcome.set(rawId(String(r.id)), { ok: r.ok !== false, error: typeof r.error === "string" ? r.error : undefined });
  const out = { delivered: [] as string[], retry: [] as { id: string; at: string }[], failed: [] as string[], ignored: [] as string[] };
  for (const [id, o] of outcome) {
    const row = (await db.$queryRaw<{ attempts: number; deliveredAt: Date | null }[]>`SELECT "attempts", "deliveredAt" FROM "BotOutbox" WHERE "id" = ${id}`)[0];
    if (!row || row.deliveredAt || row.attempts >= MAX_ATTEMPTS) { out.ignored.push(publicId(id)); continue; }
    if (o.ok) {
      await db.$executeRaw`UPDATE "BotOutbox" SET "deliveredAt" = ${now}, "claimedAt" = NULL, "lastError" = NULL WHERE "id" = ${id}`;
      out.delivered.push(publicId(id)); continue;
    }
    const attempts = row.attempts + 1;
    const at = retryAt(attempts, now);
    const err = (o.error ?? "Бот не зміг доставити").slice(0, 500);
    await db.$executeRaw`UPDATE "BotOutbox" SET "attempts" = ${attempts}, "claimedAt" = NULL, "lastError" = ${err}, "dueAt" = COALESCE(${at}, "dueAt") WHERE "id" = ${id}`;
    if (at) out.retry.push({ id: publicId(id), at: at.toISOString() }); else out.failed.push(publicId(id));
  }
  return out;
}

/** the queue screen in Settings → Бот: counts and the last failures */
export async function outboxStats() {
  await ensureOutbox();
  const [c] = await db.$queryRaw<{ pending: bigint; failed: bigint; delivered24: bigint }[]>`SELECT
    COUNT(*) FILTER (WHERE "deliveredAt" IS NULL AND "attempts" < ${MAX_ATTEMPTS}) AS pending,
    COUNT(*) FILTER (WHERE "deliveredAt" IS NULL AND "attempts" >= ${MAX_ATTEMPTS}) AS failed,
    COUNT(*) FILTER (WHERE "deliveredAt" > NOW() - INTERVAL '24 hours' AND "lastError" IS NULL) AS delivered24 FROM "BotOutbox"`;
  const lastFailed = await db.$queryRaw<{ id: string; type: string; lastError: string | null }[]>`SELECT "id","type","lastError" FROM "BotOutbox"
    WHERE "deliveredAt" IS NULL AND "attempts" >= ${MAX_ATTEMPTS} ORDER BY "createdAt" DESC LIMIT 5`;
  return { pending: Number(c.pending), failed: Number(c.failed), delivered24: Number(c.delivered24), lastFailed: lastFailed.map((r) => ({ id: publicId(r.id), type: r.type, error: r.lastError })) };
}
/** «Повторити» for failed events (owner, Settings → Бот) */
export async function retryFailed(now = new Date()) {
  await ensureOutbox();
  return db.$executeRaw`UPDATE "BotOutbox" SET "attempts" = 0, "dueAt" = ${now}, "claimedAt" = NULL WHERE "deliveredAt" IS NULL AND "attempts" >= ${MAX_ATTEMPTS}`;
}

