import { db } from "@/lib/db";

// GA4 tables (prisma/schema.prisma → «Сайт / Google Analytics 4»). Deploys don't run migrations,
// so they are created lazily here, once per server instance, before any query.
let ensured: Promise<void> | null = null;
export function ensureSiteSchema(): Promise<void> {
  if (!ensured) {
    ensured = (async () => {
      const q = (sql: string) => db.$executeRawUnsafe(sql);
      const metrics = `"sessions" INTEGER NOT NULL, "users" INTEGER NOT NULL, "newUsers" INTEGER NOT NULL,
        "engagedSessions" INTEGER NOT NULL, "durationSec" DOUBLE PRECISION NOT NULL, "leads" INTEGER NOT NULL`;
      await q(`CREATE TABLE IF NOT EXISTS "Ga4State" (
        "id" TEXT PRIMARY KEY, "cursor" DATE, "historyDone" BOOLEAN NOT NULL DEFAULT false, "customDims" TEXT[] DEFAULT ARRAY[]::TEXT[],
        "lastSyncAt" TIMESTAMP(3), "lastError" TEXT, "lastErrorAt" TIMESTAMP(3), "updatedAt" TIMESTAMP(3) NOT NULL)`);
      await q(`CREATE TABLE IF NOT EXISTS "Ga4Daily" ("date" DATE PRIMARY KEY, ${metrics})`);
      await q(`CREATE TABLE IF NOT EXISTS "Ga4Period" (
        "from" DATE NOT NULL, "to" DATE NOT NULL, "sessions" INTEGER NOT NULL, "users" INTEGER NOT NULL, "newUsers" INTEGER NOT NULL,
        "engagedSessions" INTEGER NOT NULL, "durationSec" DOUBLE PRECISION NOT NULL,
        CONSTRAINT "Ga4Period_pkey" PRIMARY KEY ("from","to"))`);
      await q(`CREATE TABLE IF NOT EXISTS "Ga4SliceDay" (
        "date" DATE NOT NULL, "dim" TEXT NOT NULL, "value" TEXT NOT NULL, ${metrics},
        CONSTRAINT "Ga4SliceDay_pkey" PRIMARY KEY ("date","dim","value"))`);
      await q(`CREATE TABLE IF NOT EXISTS "Ga4EventDay" (
        "date" DATE NOT NULL, "eventName" TEXT NOT NULL, "count" INTEGER NOT NULL, "users" INTEGER NOT NULL,
        CONSTRAINT "Ga4EventDay_pkey" PRIMARY KEY ("date","eventName"))`);
      await q(`CREATE TABLE IF NOT EXISTS "Ga4FormDay" (
        "date" DATE NOT NULL, "form" TEXT NOT NULL, "page" TEXT NOT NULL, "source" TEXT NOT NULL, "service" TEXT NOT NULL, "channel" TEXT NOT NULL,
        "count" INTEGER NOT NULL,
        CONSTRAINT "Ga4FormDay_pkey" PRIMARY KEY ("date","form","page","source","service","channel"))`);
      // Microsoft Clarity
      await q(`CREATE TABLE IF NOT EXISTS "ClarityFetch" (
        "day" DATE PRIMARY KEY, "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "ok" BOOLEAN NOT NULL DEFAULT false,
        "status" INTEGER, "error" TEXT, "rows" INTEGER NOT NULL DEFAULT 0, "dataDay" DATE, "raw" JSONB)`);
      await q(`CREATE TABLE IF NOT EXISTS "ClarityDay" (
        "date" DATE NOT NULL, "url" TEXT NOT NULL, "device" TEXT NOT NULL,
        "sessions" INTEGER NOT NULL, "botSessions" INTEGER NOT NULL, "users" INTEGER NOT NULL,
        "scrollDepth" DOUBLE PRECISION, "totalTimeSec" DOUBLE PRECISION, "activeTimeSec" DOUBLE PRECISION,
        "deadClicks" INTEGER NOT NULL, "rageClicks" INTEGER NOT NULL, "quickbacks" INTEGER NOT NULL,
        "excessiveScrolls" INTEGER NOT NULL, "scriptErrors" INTEGER NOT NULL, "errorClicks" INTEGER NOT NULL, "extra" JSONB,
        CONSTRAINT "ClarityDay_pkey" PRIMARY KEY ("date","url","device"))`);
    })().catch((e) => { ensured = null; throw e; });
  }
  return ensured;
}
