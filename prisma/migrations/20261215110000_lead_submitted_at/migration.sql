ALTER TABLE "Lead" ADD COLUMN IF NOT EXISTS "submittedAt" TIMESTAMPTZ(3);
CREATE INDEX IF NOT EXISTS "Lead_submittedAt_idx" ON "Lead" ("submittedAt");
