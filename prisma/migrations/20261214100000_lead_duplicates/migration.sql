-- Lead duplicates, part A: every inquiry of a lead (the first one and the repeats), relations between leads, per-inquiry GA4 attribution,
-- and a journal of duplicate-logic failures (no personal data). Only new tables, idempotent. Existing tables are never altered.
-- The app also creates them lazily (src/lib/duplicatesSchema.ts) — and only when the «leadDuplicates» switch in Setting is on.

CREATE TABLE IF NOT EXISTS "LeadInquiry" (
  "id"           TEXT PRIMARY KEY,
  "leadId"       TEXT NOT NULL REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "kind"         TEXT NOT NULL,                      -- initial | repeat
  "at"           TIMESTAMPTZ(3) NOT NULL,            -- when the request was made
  "source"       TEXT,
  "sourceDetail" TEXT,
  "siteLeadId"   TEXT NOT NULL DEFAULT '',           -- the same site request again → the same inquiry
  "metaLeadId"   TEXT NOT NULL DEFAULT '',
  "tech"         JSONB NOT NULL DEFAULT '{}',        -- technical keys only: gclid / gbraid / wbraid / utm_* / campaign_id / ad_id …
  "text"         TEXT NOT NULL DEFAULT '',           -- the form answers as written in the history
  "via"          TEXT NOT NULL DEFAULT 'webhook',
  "createdAt"    TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "LeadInquiry_leadId_at_idx" ON "LeadInquiry" ("leadId", "at");
CREATE UNIQUE INDEX IF NOT EXISTS "LeadInquiry_siteLeadId_key" ON "LeadInquiry" ("siteLeadId") WHERE "siteLeadId" <> '';
CREATE UNIQUE INDEX IF NOT EXISTS "LeadInquiry_metaLeadId_key" ON "LeadInquiry" ("metaLeadId") WHERE "metaLeadId" <> '';

CREATE TABLE IF NOT EXISTS "InquiryAttribution" (
  "inquiryId"       TEXT PRIMARY KEY REFERENCES "LeadInquiry"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "level"           SMALLINT NOT NULL,
  "method"          TEXT NOT NULL,
  "ga4Key"          TEXT,
  "deltaSec"        INTEGER,
  "sourceMedium"    TEXT NOT NULL DEFAULT '',
  "campaign"        TEXT NOT NULL DEFAULT '',
  "adsCampaignType" TEXT NOT NULL DEFAULT '',
  "landingPage"     TEXT NOT NULL DEFAULT '',
  "device"          TEXT NOT NULL DEFAULT '',
  "city"            TEXT NOT NULL DEFAULT '',
  "matchedAt"       TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "checkedAt"       TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS "LeadRelation" (
  "id"        TEXT PRIMARY KEY,
  "leadId"    TEXT NOT NULL REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE,  -- the related (newer / duplicate) lead
  "mainId"    TEXT NOT NULL REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE,  -- the main lead
  "kind"      TEXT NOT NULL,                         -- repeat_sale | after_loss | duplicate | group
  "by"        TEXT NOT NULL DEFAULT 'auto',          -- auto | manual | backfill
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "LeadRelation_leadId_mainId_key" ON "LeadRelation" ("leadId", "mainId");
CREATE INDEX IF NOT EXISTS "LeadRelation_mainId_idx" ON "LeadRelation" ("mainId");

CREATE TABLE IF NOT EXISTS "LeadDupLog" (
  "id"    SERIAL PRIMARY KEY,
  "at"    TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "step"  TEXT NOT NULL,                             -- which part of the duplicate logic failed
  "error" TEXT NOT NULL DEFAULT ''                   -- the message with digits / e-mails masked — never lead data
);
CREATE INDEX IF NOT EXISTS "LeadDupLog_at_idx" ON "LeadDupLog" ("at");
