import { db } from "@/lib/db";

// Context analytics tables (GA4 lead events + Google Ads sheets + lead ↔ GA4 attribution). Deploys don't run migrations, so — like siteSchema.ts —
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
  { name: "20261211120100_google_ads_sheets", sql: `-- Context analytics, part B: Google Ads data from the sheets «Google → CRM», «Google запити», «GA зміни», «GA аудит*».
-- Only new tables, idempotent. The app also creates them lazily (src/lib/contextSchema.ts). No personal data (the «user» column of «GA зміни» is not stored).

CREATE TABLE IF NOT EXISTS "GAdsDaily" (
  "date"         DATE NOT NULL,
  "campaignId"   TEXT NOT NULL,
  "campaignName" TEXT NOT NULL DEFAULT '',
  "adgroupId"    TEXT NOT NULL DEFAULT '',
  "adgroupName"  TEXT NOT NULL DEFAULT '',
  "keywordId"    TEXT NOT NULL DEFAULT '',
  "keyword"      TEXT NOT NULL DEFAULT '',
  "matchType"    TEXT NOT NULL DEFAULT '',
  "channel"      TEXT NOT NULL DEFAULT '',        -- SEARCH / PERFORMANCE_MAX …
  "spend"        DOUBLE PRECISION NOT NULL,       -- in the account currency
  "currency"     TEXT NOT NULL,
  "rate"         DOUBLE PRECISION NOT NULL DEFAULT 1,
  "spendUah"     DOUBLE PRECISION NOT NULL,
  "impressions"  INTEGER NOT NULL DEFAULT 0,
  "clicks"       INTEGER NOT NULL DEFAULT 0,
  "conversions"  DOUBLE PRECISION NOT NULL DEFAULT 0,
  "importedAt"   TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "GAdsDaily_pkey" PRIMARY KEY ("date", "campaignId", "adgroupId", "keywordId")
);
CREATE INDEX IF NOT EXISTS "GAdsDaily_campaignId_idx" ON "GAdsDaily" ("campaignId");

CREATE TABLE IF NOT EXISTS "GAdsSearchTerm" (
  "campaign"    TEXT NOT NULL,
  "adgroup"     TEXT NOT NULL,
  "searchTerm"  TEXT NOT NULL,
  "keyword"     TEXT NOT NULL,
  "matchType"   TEXT NOT NULL,
  "status"      TEXT NOT NULL DEFAULT '',
  "impressions" INTEGER NOT NULL DEFAULT 0,
  "clicks"      INTEGER NOT NULL DEFAULT 0,
  "spend"       DOUBLE PRECISION NOT NULL DEFAULT 0,
  "conversions" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "snapshotAt"  TIMESTAMPTZ(3),
  "importedAt"  TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "GAdsSearchTerm_pkey" PRIMARY KEY ("campaign", "adgroup", "searchTerm", "keyword", "matchType")
);

CREATE TABLE IF NOT EXISTS "GAdsChange" (
  "changeId"      TEXT PRIMARY KEY,
  "changedAt"     TIMESTAMPTZ(3),                 -- «datetime» read as Kyiv time
  "rawTime"       TEXT NOT NULL DEFAULT '',
  "tool"          TEXT NOT NULL DEFAULT '',
  "object"        TEXT NOT NULL DEFAULT '',
  "operation"     TEXT NOT NULL DEFAULT '',
  "campaign"      TEXT NOT NULL DEFAULT '',
  "adgroup"       TEXT NOT NULL DEFAULT '',
  "changedFields" TEXT NOT NULL DEFAULT '',
  "importedAt"    TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "GAdsChange_changedAt_idx" ON "GAdsChange" ("changedAt");

CREATE TABLE IF NOT EXISTS "GAdsAudit" (
  "sheet"      TEXT NOT NULL,                     -- «GA аудит: кампанії» …
  "row"        INTEGER NOT NULL,                  -- row number in the sheet
  "data"       JSONB NOT NULL,                    -- header → value
  "snapshotAt" TIMESTAMPTZ(3),                    -- from the «оновлено …» header cell
  "importedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "GAdsAudit_pkey" PRIMARY KEY ("sheet", "row")
);
` },
  { name: "20261211120200_lead_attribution", sql: `-- Context analytics, part C: which GA4 «success_send_form» event a site lead is (no personal data).
-- Only a new table, idempotent; "Lead" is only referenced, never altered. The app also creates it lazily (src/lib/contextSchema.ts).

CREATE TABLE IF NOT EXISTS "LeadAttribution" (
  "leadId"          TEXT PRIMARY KEY REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "level"           SMALLINT NOT NULL,              -- 3 site_lead_id · 2 gclid/gbraid/wbraid/utm_source · 1 time estimate · 0 unknown
  "method"          TEXT NOT NULL,                  -- site_lead_id | gclid | gbraid | wbraid | utm | time | none
  "ga4Key"          TEXT,                           -- Ga4LeadEvent.key (levels 3 and 1)
  "deltaSec"        INTEGER,                        -- GA4 minute − lead moment, seconds (level 1)
  "sourceMedium"    TEXT NOT NULL DEFAULT '',
  "campaign"        TEXT NOT NULL DEFAULT '',
  "adsCampaignType" TEXT NOT NULL DEFAULT '',
  "landingPage"     TEXT NOT NULL DEFAULT '',
  "device"          TEXT NOT NULL DEFAULT '',
  "city"            TEXT NOT NULL DEFAULT '',
  "matchedAt"       TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, -- when the current level / event was set
  "checkedAt"       TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP  -- the last run that looked at the lead
);
CREATE INDEX IF NOT EXISTS "LeadAttribution_level_checkedAt_idx" ON "LeadAttribution" ("level", "checkedAt");
CREATE INDEX IF NOT EXISTS "LeadAttribution_ga4Key_idx" ON "LeadAttribution" ("ga4Key");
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
