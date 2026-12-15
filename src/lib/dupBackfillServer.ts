// Old duplicates — server. report: a READ ONLY transaction (nothing is written, the switch and its tables are not needed);
// apply: inserts relations only (LeadRelation, by = 'backfill', ON CONFLICT DO NOTHING) — no lead is changed or deleted.
import { randomUUID } from "crypto";
import { db, ensureSchema } from "@/lib/db";
import { getCrmSettings } from "@/lib/crmSettingsServer";
import { resolveStage } from "@/lib/crmSettings";
import { ensureDuplicatesSchema } from "@/lib/duplicatesSchema";
import { planDupBackfill, type BGroup } from "@/lib/dupBackfill";

export type DupBackfillResult = { mode: "report" | "apply"; leads: number; groups: BGroup[]; planned: number; inserted: number };

export async function runDupBackfill(opts: { apply?: boolean } = {}): Promise<DupBackfillResult> {
  await ensureSchema();
  if (opts.apply) await ensureDuplicatesSchema(); // the report never creates tables
  const settings = await getCrmSettings();
  const first = settings.funnels[0]?.id ?? "";
  const payFunnels = settings.funnels.filter((f) => f.payments).map((f) => f.id);
  return db.$transaction(async (tx) => {
    if (!opts.apply) await tx.$executeRawUnsafe(`SET TRANSACTION READ ONLY`);
    const rows = await tx.lead.findMany({
      // not the copies made by business processes (they ARE the same person on purpose) and not the project funnels
      where: { AND: [
        { OR: [{ phone: { not: null } }, { email: { not: null } }] },
        { sourceLeadId: null },
        ...(payFunnels.length ? [{ OR: [{ funnelId: null }, { funnelId: { notIn: payFunnels } }] }] : []),
      ] },
      select: { id: true, number: true, funnelId: true, phone: true, email: true, createdAt: true, closedAt: true, status: true, closeReason: true },
    });
    const hasRel = (await tx.$queryRaw<{ t: string | null }[]>`SELECT to_regclass('"LeadRelation"')::text AS t`)[0]?.t;
    const existing = hasRel ? await tx.$queryRaw<{ leadId: string; mainId: string }[]>`SELECT "leadId", "mainId" FROM "LeadRelation"` : [];
    const leads = rows.map((l) => {
      const r = resolveStage(settings, l);
      return { ...l, kind: r.stage.kind, stage: r.reason ? `${r.stage.label} · ${r.reason.label}` : r.stage.label };
    });
    const plan = planDupBackfill(leads, existing, first);
    let inserted = 0;
    if (opts.apply) {
      for (const e of plan.edges) {
        inserted += await tx.$executeRaw`
          INSERT INTO "LeadRelation" ("id", "leadId", "mainId", "kind", "by") VALUES (${randomUUID()}, ${e.leadId}, ${e.mainId}, ${e.kind}, 'backfill')
          ON CONFLICT ("leadId", "mainId") DO NOTHING`;
      }
    }
    return { mode: opts.apply ? "apply" : "report", leads: rows.length, groups: plan.groups, planned: plan.edges.length, inserted };
  }, { timeout: 120_000 });
}
