import { db } from "@/lib/db";

// Facebook Ads tables (prisma/schema.prisma → «Реклама / Facebook Ads»). Deploys don't run migrations,
// so it is created lazily here, once per server instance, before any query.
let ensured: Promise<void> | null = null;
export function ensureAdsSchema(): Promise<void> {
  if (!ensured) {
    ensured = (async () => {
      const q = (sql: string) => db.$executeRawUnsafe(sql);
      await q(`CREATE TABLE IF NOT EXISTS "AdDaily" (
        "date" DATE NOT NULL, "adId" TEXT NOT NULL, "campaignId" TEXT NOT NULL,
        "campaignName" TEXT NOT NULL DEFAULT '', "adsetId" TEXT NOT NULL DEFAULT '', "adsetName" TEXT NOT NULL DEFAULT '', "adName" TEXT NOT NULL DEFAULT '',
        "spend" DOUBLE PRECISION NOT NULL, "currency" TEXT NOT NULL, "rate" DOUBLE PRECISION NOT NULL DEFAULT 1, "spendUah" DOUBLE PRECISION NOT NULL,
        "impressions" INTEGER NOT NULL DEFAULT 0, "reach" INTEGER NOT NULL DEFAULT 0, "clicks" INTEGER NOT NULL DEFAULT 0, "leads" INTEGER NOT NULL DEFAULT 0,
        "importedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "AdDaily_pkey" PRIMARY KEY ("date","adId"))`);
      await q(`CREATE INDEX IF NOT EXISTS "AdDaily_campaignId_idx" ON "AdDaily"("campaignId")`);
      // «CRM → Facebook»: events already appended to the sheet (one row per lead × event)
      await q(`CREATE TABLE IF NOT EXISTS "AdsExport" (
        "leadId" TEXT NOT NULL, "event" TEXT NOT NULL, "eventTime" TIMESTAMP(3) NOT NULL,
        "exportedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT "AdsExport_pkey" PRIMARY KEY ("leadId","event"))`);
      await q(`CREATE INDEX IF NOT EXISTS "AdsExport_exportedAt_idx" ON "AdsExport"("exportedAt")`);
    })().catch((e) => { ensured = null; throw e; });
  }
  return ensured;
}
