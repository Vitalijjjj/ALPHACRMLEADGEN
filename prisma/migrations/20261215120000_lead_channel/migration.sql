-- «Звідки лід»: the channel of every lead (computed; a manager's choice is kept with manual = true). No personal data.
-- Only a new table, idempotent. The app also creates it lazily (src/lib/leadChannelSchema.ts).

CREATE TABLE IF NOT EXISTS "LeadChannel" (
  "leadId"       TEXT PRIMARY KEY REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "channel"      TEXT NOT NULL,                     -- Google Ads / Meta (Таргет) / Органіка / реферал / Прямий / невідомо
  "campaignType" TEXT NOT NULL DEFAULT '',          -- Google Ads only: Search / Performance Max / Demand Gen / Display / Video / тип невідомий
  "campaign"     TEXT NOT NULL DEFAULT '',
  "keyword"      TEXT NOT NULL DEFAULT '',
  "landing"      TEXT NOT NULL DEFAULT '',
  "device"       TEXT NOT NULL DEFAULT '',
  "city"         TEXT NOT NULL DEFAULT '',
  "sourceMedium" TEXT NOT NULL DEFAULT '',
  "domain"       TEXT NOT NULL DEFAULT '',
  "certainty"    TEXT NOT NULL,                     -- exact / labels / estimate / unknown / pending / manual
  "labels"       JSONB NOT NULL DEFAULT '[]',
  "manual"       BOOLEAN NOT NULL DEFAULT false,    -- set by a manager: never recomputed
  "manualBy"     TEXT,
  "computedAt"   TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "LeadChannel_channel_idx" ON "LeadChannel" ("channel", "campaignType");
