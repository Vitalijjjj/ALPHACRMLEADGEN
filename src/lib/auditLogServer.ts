// Журнал змін: lazy table «AuditLog» (CREATE TABLE IF NOT EXISTS — nothing on existing tables). Writing never breaks the action itself.
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import type { AuditAction, AuditChange, AuditEntity, AuditEntry } from "@/lib/auditLog";

let ready: Promise<unknown> | null = null;
export function ensureAudit() {
  ready ??= (async () => {
    await db.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "AuditLog" (
      "id" TEXT PRIMARY KEY, "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "actor" TEXT NOT NULL, "entity" TEXT NOT NULL,
      "entityId" TEXT NOT NULL, "leadId" TEXT, "action" TEXT NOT NULL, "summary" TEXT NOT NULL, "changes" JSONB NOT NULL DEFAULT '[]'::jsonb)`);
    await db.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "AuditLog_at_idx" ON "AuditLog" ("at")`);
    await db.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "AuditLog_lead_idx" ON "AuditLog" ("leadId", "at")`);
    await db.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "AuditLog_entity_idx" ON "AuditLog" ("entityId", "at")`);
  })().catch((e) => { ready = null; throw e; });
  return ready;
}

export interface AuditInput { actor: string | null | undefined; entity: AuditEntity; entityId: string; leadId?: string | null; action: AuditAction; summary: string; changes?: AuditChange[]; at?: Date }

export async function writeAudit(e: AuditInput): Promise<void> {
  if (e.action === "update" && !e.changes?.length) return; // nothing really changed
  try {
    await ensureAudit();
    await db.$executeRaw`INSERT INTO "AuditLog" ("id","at","actor","entity","entityId","leadId","action","summary","changes")
      VALUES (${randomUUID()}, ${e.at ?? new Date()}, ${e.actor?.trim() || "Невідомо"}, ${e.entity}, ${e.entityId}, ${e.leadId ?? null}, ${e.action}, ${e.summary}, ${JSON.stringify(e.changes ?? [])}::jsonb)`;
  } catch (err) {
    console.error("audit log:", err instanceof Error ? err.message : String(err));
  }
}

type Row = { id: string; at: Date; actor: string; entity: string; entityId: string; leadId: string | null; action: string; summary: string; changes: AuditChange[] };

/** newest first; by deal (project log: the deal, its payments and schedule), by one operation, or the whole finance log */
export async function readAudit(o: { leadId?: string; entityId?: string; entity?: AuditEntity; limit?: number; before?: Date }): Promise<AuditEntry[]> {
  await ensureAudit();
  const limit = Math.min(Math.max(o.limit ?? 200, 1), 1000);
  const rows = await db.$queryRaw<Row[]>`SELECT * FROM "AuditLog"
    WHERE (${o.leadId ?? null}::text IS NULL OR "leadId" = ${o.leadId ?? null})
      AND (${o.entityId ?? null}::text IS NULL OR "entityId" = ${o.entityId ?? null})
      AND (${o.entity ?? null}::text IS NULL OR "entity" = ${o.entity ?? null})
      AND (${o.before ?? null}::timestamptz IS NULL OR "at" < ${o.before ?? null})
    ORDER BY "at" DESC LIMIT ${limit}`;
  return rows.map((r) => ({ ...r, at: r.at.toISOString(), entity: r.entity as AuditEntity, action: r.action as AuditAction, changes: Array.isArray(r.changes) ? r.changes : [] }));
}
