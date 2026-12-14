-- Manual actions on a lead made in the CRM interface (not the webhook, not automation): stage change, comment, step, touch, task, amount.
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
