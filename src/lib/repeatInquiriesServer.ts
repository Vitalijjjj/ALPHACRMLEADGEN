// «Повторні звернення» — repeat requests of a person who already has a lead in work (LeadInquiry kind = 'repeat').
// Shown APART from new leads: they are not leads, so «Всього лідів», CPL and conversions do not change.
// The table exists only once «Автоматичні дублі» was switched on; without it the count is 0 (nothing is created here).
import { db } from "@/lib/db";

export type RepeatRow = { leadId: string; at: Date; source: string | null };

export async function repeatInquiries(from: Date, to: Date): Promise<RepeatRow[]> {
  const t = (await db.$queryRaw<{ t: string | null }[]>`SELECT to_regclass('"LeadInquiry"')::text AS t`)[0]?.t;
  if (!t) return [];
  return db.$queryRaw<RepeatRow[]>`
    SELECT "leadId", "at", "source" FROM "LeadInquiry" WHERE "kind" = 'repeat' AND "at" >= ${from} AND "at" < ${to} ORDER BY "at"`;
}
