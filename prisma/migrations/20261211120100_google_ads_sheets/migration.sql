-- Context analytics, part B: Google Ads data from the sheets «Google → CRM», «Google запити», «GA зміни», «GA аудит*».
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
