import { db } from "@/lib/db";
import { splitSql } from "@/lib/contextSchema";

// LeadAction: manual actions on a lead (see leadActions.ts). Deploys don't run migrations, so — like duplicatesSchema.ts — the migration SQL
// (only CREATE … IF NOT EXISTS, nothing on existing tables) is applied lazily, once per server instance.
// The text below must equal prisma/migrations/<name>/migration.sql byte for byte (tests/leadActions.test.ts checks it).

export const LEAD_ACTIONS_MIGRATIONS: { name: string; sql: string }[] = [
  { name: "20261215100000_lead_actions", sql: `-- Manual actions on a lead made in the CRM interface (not the webhook, not automation): stage change, comment, step, touch, task, amount.
-- Used for the leads list: sort «За останньою дією» and the filter «Дії за 1 / 7 / 30 днів». Only a new table, idempotent; existing tables are never altered.
-- The app also creates it lazily (src/lib/leadActionsSchema.ts).

CREATE TABLE IF NOT EXISTS "LeadAction" (
  "id"     TEXT PRIMARY KEY,
  "leadId" TEXT NOT NULL REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "kind"   TEXT NOT NULL,                          -- stage | comment | step | touch | task | amount
  "at"     TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "userId" TEXT                                    -- who: a CRM user id («owner» for the owner); empty when unknown
);
CREATE INDEX IF NOT EXISTS "LeadAction_leadId_at_idx" ON "LeadAction" ("leadId", "at");
CREATE INDEX IF NOT EXISTS "LeadAction_at_idx" ON "LeadAction" ("at");
` },
];

let ensured: Promise<void> | null = null;
export function ensureLeadActionsSchema(): Promise<void> {
  if (!ensured) {
    ensured = (async () => {
      for (const m of LEAD_ACTIONS_MIGRATIONS) for (const stmt of splitSql(m.sql)) await db.$executeRawUnsafe(stmt);
    })().catch((e) => { ensured = null; throw e; });
  }
  return ensured;
}
