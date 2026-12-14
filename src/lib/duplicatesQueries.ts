// Lead duplicates — reads for the list and the card (server). Only called when the switch is on (the new tables exist then).
import { db } from "@/lib/db";
import { isRelKind, type RelKind } from "@/lib/leadDuplicates";
import { expandIds, type GEdge } from "@/lib/leadGroups";
export { expandIds };

export type InquiryRow = {
  id: string; kind: "initial" | "repeat"; at: string; source: string | null; sourceDetail: string | null;
  siteLeadId: string; tech: Record<string, string>; text: string; via: string;
  /** an «initial» inquiry rebuilt from the lead itself (the lead is older than the switch) */
  synthesized?: boolean;
};

const edgeOf = (r: { leadId: string; mainId: string; kind: string }): GEdge | null => (isRelKind(r.kind) ? { leadId: r.leadId, mainId: r.mainId, kind: r.kind as RelKind } : null);

/** every relation edge (the table only holds linked leads — small) */
export async function allEdges(): Promise<GEdge[]> {
  const rows = await db.leadRelation.findMany({ select: { leadId: true, mainId: true, kind: true } });
  return rows.map(edgeOf).filter((e): e is GEdge => !!e);
}

/** last repeat inquiry and the number of repeat inquiries per lead */
export async function inquiryMeta(ids: string[]): Promise<Record<string, { lastInquiryAt: string | null; repeats: number }>> {
  if (!ids.length) return {};
  const rows = await db.$queryRaw<{ leadId: string; at: Date | null; n: bigint }[]>`
    SELECT "leadId", MAX("at") AS "at", COUNT(*) AS "n" FROM "LeadInquiry" WHERE "kind" = 'repeat' AND "leadId" = ANY(${ids}::text[]) GROUP BY "leadId"`;
  const out: Record<string, { lastInquiryAt: string | null; repeats: number }> = Object.fromEntries(ids.map((id) => [id, { lastInquiryAt: null, repeats: 0 }]));
  for (const r of rows) out[r.leadId] = { lastInquiryAt: r.at ? r.at.toISOString() : null, repeats: Number(r.n) };
  return out;
}

const TECH = ["site_lead_id", "gclid", "gbraid", "wbraid", "utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "campaign_id", "ad_id", "meta_lead_id", "landing_page"] as const;

/** the chronology of a lead: its inquiries in time order; an old lead (no «initial» row) gets one rebuilt from the lead itself */
export async function inquiriesOf(lead: { id: string; createdAt: Date; source: string | null; sourceDetail: string | null; comment: string | null; customFields: unknown }): Promise<InquiryRow[]> {
  const rows = await db.leadInquiry.findMany({ where: { leadId: lead.id }, orderBy: { at: "asc" } });
  const list: InquiryRow[] = rows.map((r) => ({
    id: r.id, kind: r.kind === "repeat" ? "repeat" : "initial", at: r.at.toISOString(), source: r.source, sourceDetail: r.sourceDetail,
    siteLeadId: r.siteLeadId, tech: (r.tech && typeof r.tech === "object" ? r.tech : {}) as Record<string, string>, text: r.text, via: r.via,
  }));
  if (!list.some((i) => i.kind === "initial")) {
    const cf = (lead.customFields && typeof lead.customFields === "object" ? lead.customFields : {}) as Record<string, unknown>;
    const tech = Object.fromEntries(TECH.filter((k) => cf[k]).map((k) => [k, String(cf[k])]));
    list.unshift({ id: `initial-${lead.id}`, kind: "initial", at: lead.createdAt.toISOString(), source: lead.source, sourceDetail: lead.sourceDetail, siteLeadId: String(cf.site_lead_id ?? ""), tech, text: lead.comment ?? "", via: String(cf.intake ?? ""), synthesized: true });
  }
  return list;
}
