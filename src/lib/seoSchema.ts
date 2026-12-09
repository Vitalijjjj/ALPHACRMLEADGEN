import { db } from "@/lib/db";

// SEO tables (prisma/schema.prisma → «SEO / Google Search Console»). Deploys don't run migrations,
// so they are created lazily here, once per server instance, before any SEO query.
let ensured: Promise<void> | null = null;
export function ensureSeoSchema(): Promise<void> {
  if (!ensured) {
    ensured = (async () => {
      const q = (sql: string) => db.$executeRawUnsafe(sql);
      await q(`CREATE TABLE IF NOT EXISTS "GscProperty" (
        "id" TEXT PRIMARY KEY, "property" TEXT NOT NULL, "permission" TEXT NOT NULL,
        "cursor" DATE, "historyDone" BOOLEAN NOT NULL DEFAULT false,
        "lastSyncAt" TIMESTAMP(3), "lastError" TEXT, "lastErrorAt" TIMESTAMP(3),
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL)`);
      await q(`CREATE UNIQUE INDEX IF NOT EXISTS "GscProperty_property_key" ON "GscProperty"("property")`);
      await q(`CREATE TABLE IF NOT EXISTS "GscDaily" (
        "date" DATE NOT NULL, "country" TEXT NOT NULL, "device" TEXT NOT NULL,
        "clicks" INTEGER NOT NULL, "impressions" INTEGER NOT NULL, "position" DOUBLE PRECISION NOT NULL,
        CONSTRAINT "GscDaily_pkey" PRIMARY KEY ("date","country","device"))`);
      await q(`CREATE TABLE IF NOT EXISTS "GscQueryDay" (
        "date" DATE NOT NULL, "query" TEXT NOT NULL, "country" TEXT NOT NULL, "device" TEXT NOT NULL,
        "clicks" INTEGER NOT NULL, "impressions" INTEGER NOT NULL, "position" DOUBLE PRECISION NOT NULL,
        CONSTRAINT "GscQueryDay_pkey" PRIMARY KEY ("date","query","country","device"))`);
      await q(`CREATE INDEX IF NOT EXISTS "GscQueryDay_query_idx" ON "GscQueryDay"("query")`);
      await q(`CREATE TABLE IF NOT EXISTS "GscPageDay" (
        "date" DATE NOT NULL, "page" TEXT NOT NULL,
        "clicks" INTEGER NOT NULL, "impressions" INTEGER NOT NULL, "position" DOUBLE PRECISION NOT NULL,
        CONSTRAINT "GscPageDay_pkey" PRIMARY KEY ("date","page"))`);
      await q(`CREATE TABLE IF NOT EXISTS "SeoKeyGroup" (
        "id" TEXT PRIMARY KEY, "name" TEXT NOT NULL, "kind" TEXT NOT NULL DEFAULT 'SERVICE', "page" TEXT,
        "sortOrder" INTEGER NOT NULL DEFAULT 0, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
      await q(`CREATE UNIQUE INDEX IF NOT EXISTS "SeoKeyGroup_name_key" ON "SeoKeyGroup"("name")`);
      await q(`CREATE TABLE IF NOT EXISTS "SeoKey" (
        "id" TEXT PRIMARY KEY, "groupId" TEXT NOT NULL REFERENCES "SeoKeyGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE,
        "query" TEXT NOT NULL, "main" BOOLEAN NOT NULL DEFAULT false, "sortOrder" INTEGER NOT NULL DEFAULT 0, "hidden" BOOLEAN NOT NULL DEFAULT false)`);
      await q(`CREATE UNIQUE INDEX IF NOT EXISTS "SeoKey_groupId_query_key" ON "SeoKey"("groupId","query")`);
      await q(`CREATE TABLE IF NOT EXISTS "SeoQuery" (
        "id" TEXT PRIMARY KEY, "query" TEXT NOT NULL, "page" TEXT, "note" TEXT, "active" BOOLEAN NOT NULL DEFAULT true,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
      await q(`CREATE UNIQUE INDEX IF NOT EXISTS "SeoQuery_query_key" ON "SeoQuery"("query")`);
      await q(`CREATE TABLE IF NOT EXISTS "SeoPosition" (
        "id" TEXT PRIMARY KEY, "queryId" TEXT NOT NULL REFERENCES "SeoQuery"("id") ON DELETE CASCADE ON UPDATE CASCADE,
        "date" DATE NOT NULL, "position" INTEGER, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
      await q(`CREATE UNIQUE INDEX IF NOT EXISTS "SeoPosition_queryId_date_key" ON "SeoPosition"("queryId","date")`);
    })().catch((e) => { ensured = null; throw e; });
  }
  return ensured;
}
