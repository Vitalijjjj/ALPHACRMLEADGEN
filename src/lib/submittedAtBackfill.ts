// Backfill of «Час заявки» for old leads (scripts/backfill-submitted-at.ts). Dry run by default: a READ ONLY transaction, nothing written.
// --apply writes only where submittedAt is still empty (… AND "submittedAt" IS NULL) → running it twice changes nothing the second time.
import { db, ensureSchema } from "@/lib/db";
import { planBackfill, type BRow, type BackfillLead, type Plan } from "@/lib/submittedAt";

export type BackfillReport = Plan & { applied: number; total: number; bySource: { A: number; B: number } };

export async function runSubmittedAtBackfill(b: BRow[], opts: { apply?: boolean } = {}): Promise<BackfillReport> {
  if (opts.apply) await ensureSchema(); // the column may not exist yet; a dry run never makes it
  const hasColumn = (await db.$queryRaw<{ n: number }[]>`
    SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'Lead' AND column_name = 'submittedAt'`)[0]?.n > 0;

  return db.$transaction(async (tx) => {
    if (!opts.apply) await tx.$executeRawUnsafe(`SET TRANSACTION READ ONLY`);
    const leads = hasColumn
      ? await tx.$queryRaw<BackfillLead[]>`SELECT "id", "number", "createdAt", "submittedAt", "customFields" FROM "Lead"`
      : (await tx.$queryRaw<Omit<BackfillLead, "submittedAt">[]>`SELECT "id", "number", "createdAt", "customFields" FROM "Lead"`).map((l) => ({ ...l, submittedAt: null }));
    const plan = planBackfill(leads, b);
    let applied = 0;
    if (opts.apply) {
      for (const s of plan.set) applied += await tx.$executeRaw`UPDATE "Lead" SET "submittedAt" = ${s.at} WHERE "id" = ${s.id} AND "submittedAt" IS NULL`;
    }
    const bySource = { A: plan.set.filter((s) => s.from === "A").length, B: plan.set.filter((s) => s.from === "B").length };
    return { ...plan, applied, total: leads.length, bySource };
  }, { timeout: 120_000 });
}
