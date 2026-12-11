import { db } from "@/lib/db";

// Context analytics tables (GA4 lead events). Deploys don't run migrations, so — like siteSchema.ts —
// the migration SQL (only CREATE … IF NOT EXISTS, nothing on existing tables) is applied lazily, once per server instance.
// The text below must equal prisma/migrations/<name>/migration.sql byte for byte (tests/contextSchema.test.ts checks it).

export const CONTEXT_MIGRATIONS: { name: string; sql: string }[] = [
  { name: "20261211120000_ga4_lead_events", sql: `-- Context analytics, part A: GA4 «success_send_form» events by minute (no personal data) + sync log.
-- Only new tables, idempotent. The app also creates them lazily (src/lib/contextSchema.ts).

CREATE TABLE IF NOT EXISTS "Ga4LeadEvent" (
  "key"             TEXT PRIMARY KEY,               -- sha1 of the minute + every dimension value
  "day"             DATE NOT NULL,                  -- the day in the GA4 property time zone
  "minuteAt"        TIMESTAMPTZ(3) NOT NULL,        -- dateHourMinute converted to UTC
  "dhm"             TEXT NOT NULL,                  -- raw dateHourMinute (YYYYMMDDHHmm, property time zone)
  "siteLeadId"      TEXT NOT NULL DEFAULT '',       -- customEvent:lead_id
  "sourceMedium"    TEXT NOT NULL DEFAULT '',
  "campaign"        TEXT NOT NULL DEFAULT '',
  "adsCampaignType" TEXT NOT NULL DEFAULT '',       -- sessionGoogleAdsCampaignType (Search / Performance Max …)
  "landingPage"     TEXT NOT NULL DEFAULT '',
  "pagePath"        TEXT NOT NULL DEFAULT '',
  "device"          TEXT NOT NULL DEFAULT '',
  "city"            TEXT NOT NULL DEFAULT '',
  "count"           INTEGER NOT NULL,
  "dims"            TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[], -- which fields were requested for this row
  "syncedAt"        TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "Ga4LeadEvent_minuteAt_idx" ON "Ga4LeadEvent" ("minuteAt");
CREATE INDEX IF NOT EXISTS "Ga4LeadEvent_siteLeadId_idx" ON "Ga4LeadEvent" ("siteLeadId");
CREATE INDEX IF NOT EXISTS "Ga4LeadEvent_day_idx" ON "Ga4LeadEvent" ("day");

CREATE TABLE IF NOT EXISTS "Ga4LeadSyncLog" (
  "id"          SERIAL PRIMARY KEY,
  "at"          TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "from"        DATE NOT NULL,
  "to"          DATE NOT NULL,
  "rows"        INTEGER NOT NULL DEFAULT 0,
  "dimsUsed"    TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "dropped"     JSONB NOT NULL DEFAULT '{}',        -- field → reason
  "skippedDays" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[], -- days kept as they were (a dropped field was filled there)
  "quota"       JSONB,
  "error"       TEXT
);
CREATE INDEX IF NOT EXISTS "Ga4LeadSyncLog_at_idx" ON "Ga4LeadSyncLog" ("at");
` },
];

/** migration.sql → single statements (comments dropped) */
export function splitSql(sql: string): string[] {
  return sql.split("\n").map((l) => l.replace(/--.*$/, "")).join("\n").split(";").map((s) => s.trim()).filter(Boolean);
}

let ensured: Promise<void> | null = null;
export function ensureContextSchema(): Promise<void> {
  if (!ensured) {
    ensured = (async () => {
      for (const m of CONTEXT_MIGRATIONS) for (const stmt of splitSql(m.sql)) await db.$executeRawUnsafe(stmt);
    })().catch((e) => { ensured = null; throw e; });
  }
  return ensured;
}
