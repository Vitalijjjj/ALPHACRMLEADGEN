// «Звідки» in the card — server: GA4 match on opening a recent site lead, and the facts for originView().
import { db } from "@/lib/db";
import { ensureContextSchema } from "@/lib/contextSchema";
import { RECHECK_DAYS, isSiteLead, leadMoment } from "@/lib/leadAttribution";
import { runLeadAttribution } from "@/lib/leadAttributionServer";
import { refreshChannelsFor } from "@/lib/leadChannelServer";
import { ga4TimeZone } from "@/lib/ga4LeadsServer";
import type { OriginAttr } from "@/lib/leadOrigin";

type CardLead = { id: string; createdAt: Date; source: string | null; customFields: unknown; submittedAt?: Date | null };
const techOf = (cf: unknown) => Object.fromEntries(Object.entries((cf && typeof cf === "object" ? cf : {}) as Record<string, unknown>)
  .map(([k, v]) => [k, typeof v === "string" ? v : v == null ? null : String(v)]));

/** a site lead (Контекст / Сайт / Органіка / Прямий or site_lead_id) younger than RECHECK_DAYS, not yet «Точно» */
export function wantsRecheck(l: CardLead, level: number | null, now = new Date()): boolean {
  const a = { id: l.id, createdAt: l.createdAt, source: l.source, tech: techOf(l.customFields), submittedAt: l.submittedAt ?? null };
  if (!isSiteLead(a)) return false;
  if (level != null && level >= 3) return false;
  return now.getTime() - leadMoment(a).getTime() < RECHECK_DAYS * 86_400_000;
}

/** matches this one lead against the stored GA4 events (no GA4 API call) and refreshes its channel */
export async function recheckLead(l: CardLead, now = new Date()): Promise<boolean> {
  await ensureContextSchema();
  const cur = await db.leadAttribution.findUnique({ where: { leadId: l.id }, select: { level: true } });
  if (!wantsRecheck(l, cur?.level ?? null, now)) return false;
  await runLeadAttribution(ga4TimeZone(), now, { leadIds: [l.id] });
  await refreshChannelsFor([l.id], now);
  return true;
}

/** the stored GA4 match + the page of its event */
export async function originFacts(leadId: string): Promise<{ attr: OriginAttr; eventPage: string | null }> {
  await ensureContextSchema();
  const a = await db.leadAttribution.findUnique({ where: { leadId } });
  if (!a) return { attr: null, eventPage: null };
  const ev = a.ga4Key ? await db.ga4LeadEvent.findUnique({ where: { key: a.ga4Key }, select: { pagePath: true } }) : null;
  return {
    attr: { level: a.level, method: a.method, deltaSec: a.deltaSec, landingPage: a.landingPage, device: a.device, city: a.city, sourceMedium: a.sourceMedium, campaign: a.campaign },
    eventPage: ev?.pagePath || null,
  };
}
