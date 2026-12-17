// Context analytics, part C (server): match site leads with Ga4LeadEvent → LeadAttribution.
// Runs after every GA4 lead-event sync. Reads Lead (technical customFields keys only), never writes it.
import { db, ensureSchema } from "@/lib/db";
import { ensureContextSchema } from "@/lib/contextSchema";
import { SITE_LEAD_SOURCES } from "@/lib/site";
import {
  RECHECK_DAYS, isSiteLead, leadMoment, matchLeads, needsCheck,
  type AttrEvent, type AttrLead, type Attribution, type Level,
} from "@/lib/leadAttribution";
import { MIN_LEAD_ROW_MS, eachChunkWithinBudget, type Budget } from "@/lib/timeBudget";

const TECH_KEYS = ["site_lead_id", "lead_date", "lead_time", "gclid", "gbraid", "wbraid", "utm_source", "utm_medium", "utm_campaign"] as const;
const DAY = 86_400_000;

export type AttributionRunResult = {
  checked: number; changed: number; levels: Record<Level, number>;
  /** leads whose result was NOT stored for lack of time (they have no row yet / stay below level 3 → the next run takes them again) */
  pending?: number;
};

type LeadRow = { id: string; createdAt: Date; submittedAt: Date | null; source: string | null } & Record<(typeof TECH_KEYS)[number], string | null>;

/** `leadIds`: only these leads (the card opens a recent site lead) — the same rules, the rest of the CRM is only read */
export async function runLeadAttribution(tz: string, now = new Date(), opts: { budget?: Budget; leadIds?: string[] } = {}): Promise<AttributionRunResult> {
  await ensureContextSchema();
  await ensureSchema(); // Lead."submittedAt"
  const sources = SITE_LEAD_SOURCES.map((s) => s.toLowerCase());
  // site leads without a row, or below level 3 and recent (lead_date may differ from createdAt by a little — 1 day margin)
  const since = new Date(now.getTime() - (RECHECK_DAYS + 1) * DAY);
  const rows = await db.$queryRaw<LeadRow[]>`
    SELECT l."id", l."createdAt", l."submittedAt", l."source",
      l."customFields"->>'site_lead_id' AS "site_lead_id", l."customFields"->>'lead_date' AS "lead_date",
      l."customFields"->>'lead_time' AS "lead_time", l."customFields"->>'gclid' AS "gclid",
      l."customFields"->>'gbraid' AS "gbraid", l."customFields"->>'wbraid' AS "wbraid",
      l."customFields"->>'utm_source' AS "utm_source", l."customFields"->>'utm_medium' AS "utm_medium",
      l."customFields"->>'utm_campaign' AS "utm_campaign"
    FROM "Lead" l LEFT JOIN "LeadAttribution" a ON a."leadId" = l."id"
    WHERE (lower(trim(coalesce(l."source", ''))) = ANY(${sources}) OR coalesce(l."customFields"->>'site_lead_id', '') <> '')
      AND (a."leadId" IS NULL OR (a."level" < 3 AND l."createdAt" >= ${since}))
      AND (${!opts.leadIds} OR l."id" = ANY(${opts.leadIds ?? []}))`;
  const leadsAll: AttrLead[] = rows.map((r) => ({
    id: r.id, createdAt: r.createdAt, submittedAt: r.submittedAt, source: r.source,
    tech: Object.fromEntries(TECH_KEYS.map((k) => [k, r[k]])),
  })).filter(isSiteLead);

  const ids = leadsAll.map((l) => l.id);
  const stored = (await db.leadAttribution.findMany({
    where: { OR: [{ leadId: { in: ids } }, { ga4Key: { not: null } }] },
  })) as Attribution[];
  const storedBy = new Map(stored.map((s) => [s.leadId, s]));
  const leads = leadsAll.filter((l) => needsCheck(storedBy.get(l.id), leadMoment(l), now));
  const levels: Record<Level, number> = { 0: 0, 1: 0, 2: 0, 3: 0 };
  if (!leads.length) return { checked: 0, changed: 0, levels };

  // events around the leads (the stored UTC minute is only a ±1 day pre-filter — the matcher converts dhm with `tz`) + by site_lead_id
  const moments = leads.map((l) => leadMoment(l).getTime());
  const sids = leads.map((l) => l.tech.site_lead_id ?? "").filter(Boolean);
  const events = (await db.ga4LeadEvent.findMany({
    where: { OR: [
      { minuteAt: { gte: new Date(Math.min(...moments) - DAY), lte: new Date(Math.max(...moments) + DAY) } },
      ...(sids.length ? [{ siteLeadId: { in: sids } }] : []),
    ] },
    select: { key: true, dhm: true, siteLeadId: true, count: true, sourceMedium: true, campaign: true, adsCampaignType: true, landingPage: true, device: true, city: true },
  })) as AttrEvent[];

  const eventSids = [...new Set(events.map((e) => e.siteLeadId).filter(Boolean))];
  const owners = eventSids.length
    ? await db.$queryRaw<{ sid: string; id: string }[]>`
        SELECT "customFields"->>'site_lead_id' AS sid, "id" FROM "Lead" WHERE "customFields"->>'site_lead_id' = ANY(${eventSids})`
    : [];
  const siteLeadOwners = new Map(owners.map((o) => [o.sid, o.id]));

  const result = matchLeads({ leads, events, stored, siteLeadOwners, tz, now });
  const changed = result.filter((r) => {
    const o = storedBy.get(r.leadId);
    return !o || o.level !== r.level || o.ga4Key !== r.ga4Key || o.method !== r.method;
  }).length;
  for (const r of result) levels[r.level]++;
  // written in small chunks; stops between leads when less than 5 s is left (what is stored stays, the rest is taken again next run)
  const { pending } = await eachChunkWithinBudget(result, 10, opts.budget, MIN_LEAD_ROW_MS, (chunk) =>
    db.$transaction(chunk.map(({ leadId, ...data }) => db.leadAttribution.upsert({ where: { leadId }, create: { leadId, ...data }, update: data }))).then(() => undefined));
  return { checked: result.length, changed, levels, ...(pending ? { pending } : {}) };
}
