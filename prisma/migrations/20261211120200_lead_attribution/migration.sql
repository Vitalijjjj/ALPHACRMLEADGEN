-- Context analytics, part C: which GA4 «success_send_form» event a site lead is (no personal data).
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
