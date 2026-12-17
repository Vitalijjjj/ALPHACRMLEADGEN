// Lead.submittedAt — server part. The column is NOT in the Prisma model on purpose: Prisma reads every model column of Lead,
// so a deploy that reaches a database without the column would break every lead query. Here it is read / written with raw SQL,
// after a lazy, idempotent ALTER … ADD COLUMN IF NOT EXISTS (no DEFAULT: existing rows stay NULL, nothing is rewritten).
import type { Prisma, PrismaClient } from "@prisma/client";
import { db, ensureSchema } from "@/lib/db";

/** the column is made by ensureSchema() (db.ts) — the same lazy step every Lead route already runs first.
 *  Call it BEFORE opening a transaction: ALTER TABLE waits for open transactions on "Lead". */
export const ensureSubmittedAtColumn = ensureSchema;

type Client = PrismaClient | Prisma.TransactionClient;
/** sets «Час заявки» only while it is empty (a repeat request / a retry never moves it) */
export async function setSubmittedAt(leadId: string, at: Date, client: Client = db): Promise<void> {
  if (client === db) await ensureSubmittedAtColumn(); // inside a transaction the caller has already ensured it
  await client.$executeRaw`UPDATE "Lead" SET "submittedAt" = ${at} WHERE "id" = ${leadId} AND "submittedAt" IS NULL`;
}
/** sets it by hand (the card / the create form): may change an existing value */
export async function writeSubmittedAt(leadId: string, at: Date | null, client: Client = db): Promise<void> {
  if (client === db) await ensureSubmittedAtColumn();
  await client.$executeRaw`UPDATE "Lead" SET "submittedAt" = ${at} WHERE "id" = ${leadId}`;
}
export async function submittedAtFor(ids: string[]): Promise<Record<string, Date>> {
  if (!ids.length) return {};
  await ensureSubmittedAtColumn();
  const rows = await db.$queryRaw<{ id: string; at: Date }[]>`SELECT "id", "submittedAt" AS "at" FROM "Lead" WHERE "id" = ANY(${ids}) AND "submittedAt" IS NOT NULL`;
  return Object.fromEntries(rows.map((r) => [r.id, r.at]));
}
/** ids of leads whose «Час заявки» is within [from, to] (either end optional) — for the list filter */
/** the «Час заявки» date filter: by submittedAt, and by createdAt for a lead whose request time is unknown */
export async function idsSubmittedBetween(from?: Date, to?: Date): Promise<string[]> {
  await ensureSubmittedAtColumn();
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Lead" WHERE
      (${from ?? null}::timestamptz IS NULL OR COALESCE("submittedAt", "createdAt") >= ${from ?? null}::timestamptz)
      AND (${to ?? null}::timestamptz IS NULL OR COALESCE("submittedAt", "createdAt") <= ${to ?? null}::timestamptz)`;
  return rows.map((r) => r.id);
}
