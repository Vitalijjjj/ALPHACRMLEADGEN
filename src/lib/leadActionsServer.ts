// LeadAction — server part: write a manual action, read the last action per lead. Never breaks the request it is called from.
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { ensureLeadActionsSchema } from "@/lib/leadActionsSchema";
import { ACTION_KINDS, type ActionKind } from "@/lib/leadActions";

/** one manual action on a lead; `userId` — the CRM user (Access.userId), null when unknown. Failures are logged, never thrown. */
export async function recordAction(leadId: string | null | undefined, kind: ActionKind, userId?: string | null, at: Date = new Date()): Promise<void> {
  if (!leadId || !ACTION_KINDS.includes(kind)) return;
  try {
    await ensureLeadActionsSchema();
    await db.$executeRaw`INSERT INTO "LeadAction" ("id", "leadId", "kind", "at", "userId") VALUES (${randomUUID()}, ${leadId}, ${kind}, ${at}, ${userId || null})`;
  } catch (e) {
    console.error(`lead action [${kind}]:`, e instanceof Error ? e.message : String(e));
  }
}

/** the last manual action of each of `ids` (only leads that have one); on any failure — {} (the list then just has no such data) */
export async function lastActionsFor(ids: string[]): Promise<Record<string, Date>> {
  if (!ids.length) return {};
  try {
    await ensureLeadActionsSchema();
    const rows = await db.$queryRaw<{ leadId: string; at: Date }[]>`
      SELECT "leadId", MAX("at") AS "at" FROM "LeadAction" WHERE "leadId" = ANY(${ids}) GROUP BY "leadId"`;
    return Object.fromEntries(rows.map((r) => [r.leadId, r.at]));
  } catch (e) {
    console.error("lead actions read:", e instanceof Error ? e.message : String(e));
    return {};
  }
}
