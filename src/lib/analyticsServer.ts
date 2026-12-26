// «Аналітика»: loads the rows for src/lib/analytics.ts. Read-only — nothing is written (cashflow, leads, ads stay as they are).
// Lazy tables (LeadChannel, LeadCall, ChatMessage, KpPage, KpEvent) may not exist yet on a base: each is checked with to_regclass.
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { OWNER_ID } from "@/lib/auth";
import { visibleLeadsWhere } from "@/lib/accessServer";
import { milestones } from "@/lib/leadMilestones";
import { canPage, type Access } from "@/lib/access";
import type { CrmSettings } from "@/lib/crmSettings";
import { sourceGroup, type AKpEvent, type AKpPage, type ALead, type APayment, type ASpend } from "@/lib/analytics";

export interface AnalyticsData {
  leads: ALead[]; payments: APayment[]; spend: ASpend[]; kpPages: AKpPage[]; kpEvents: AKpEvent[];
  names: Record<string, string>;
  money: boolean; // the user may see money (any finance page)
}

const has = async (table: string) => !!(await db.$queryRawUnsafe<{ t: string | null }[]>(`SELECT to_regclass('"${table}"')::text AS t`))[0]?.t;
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const ymd = (d: Date) => d.toISOString().slice(0, 10);

/** from / to: yyyy-mm-dd (inclusive, UTC days) */
export async function loadAnalytics(access: Access, crm: CrmSettings, from: string, to: string): Promise<AnalyticsData> {
  const start = new Date(`${from}T00:00:00Z`), end = new Date(new Date(`${to}T00:00:00Z`).getTime() + 86_400_000);
  const payFunnels = crm.funnels.filter((f) => f.payments).map((f) => f.id);
  const notProjects: Prisma.LeadWhereInput = payFunnels.length ? { OR: [{ funnelId: null }, { funnelId: { notIn: payFunnels } }] } : {};
  const visible = visibleLeadsWhere(access, crm);
  const money = canPage(access, "pnl");

  // income of the period (cash) → the leads it belongs to may have come earlier
  const incomeRows = money ? await db.transaction.findMany({
    where: { kind: "income", leadId: { not: null }, date: { gte: start, lt: end } }, select: { leadId: true, date: true, amountUah: true },
  }) : [];
  const leadRows = await db.lead.findMany({
    where: { AND: [notProjects, ...(visible ? [visible] : []), { OR: [{ createdAt: { gte: start, lt: end } }, { id: { in: [...new Set(incomeRows.map((t) => t.leadId!))] } }] }] },
    select: {
      id: true, status: true, funnelId: true, closeReason: true, createdAt: true, closedAt: true, source: true,
      activities: { where: { type: "STATUS_CHANGE" }, select: { content: true, createdAt: true } },
    },
  });
  const ids = leadRows.map((l) => l.id);
  const [hasChannel, hasCall, hasChat, hasKp] = await Promise.all([has("LeadChannel"), has("LeadCall"), has("ChatMessage"), has("KpPage")]);

  const channel = new Map<string, string>();
  if (hasChannel && ids.length) for (const r of await db.$queryRaw<{ leadId: string; channel: string }[]>`SELECT "leadId", "channel" FROM "LeadChannel" WHERE "leadId" = ANY(${ids})`) channel.set(r.leadId, r.channel);

  // paid: the first income of the lead (any time) or a paid stage of its payment schedule
  const paid = new Map<string, Date>();
  const note = (id: string | null, d: Date | null) => { if (id && d && (!paid.has(id) || d < paid.get(id)!)) paid.set(id, d); };
  if (ids.length) {
    for (const r of await db.transaction.groupBy({ by: ["leadId"], where: { kind: "income", leadId: { in: ids } }, _min: { date: true } })) note(r.leadId, r._min.date);
    for (const r of await db.paymentStage.groupBy({ by: ["leadId"], where: { leadId: { in: ids }, paidAt: { not: null } }, _min: { paidAt: true } })) note(r.leadId, r._min.paidAt);
  }

  // first contact from the CRM: a call (recorded / uploaded) or a message sent with an author
  type C = { leadId: string; at: Date; by: string | null; via: "call" | "message" };
  const contact = new Map<string, C>();
  const keep = (c: C) => { const o = contact.get(c.leadId); if (!o || c.at < o.at) contact.set(c.leadId, c); };
  if (ids.length && hasCall) for (const r of await db.$queryRaw<{ leadId: string; at: Date; by: string | null }[]>`
    SELECT DISTINCT ON ("leadId") "leadId", "createdAt" AS at, "userId" AS by FROM "LeadCall" WHERE "leadId" = ANY(${ids}) ORDER BY "leadId", "createdAt"`) keep({ ...r, via: "call" });
  if (ids.length && hasChat) for (const r of await db.$queryRaw<{ leadId: string; at: Date; by: string | null }[]>`
    SELECT DISTINCT ON ("dealId") "dealId" AS "leadId", "createdAt" AS at, "authorId" AS by FROM "ChatMessage"
    WHERE "dealId" = ANY(${ids}) AND "direction" = 'out' AND "authorId" IS NOT NULL ORDER BY "dealId", "createdAt"`) keep({ ...r, via: "message" });

  const leads: ALead[] = leadRows.map((l) => {
    const m = milestones(crm, l);
    const c = contact.get(l.id);
    const paidAt = paid.get(l.id) ?? (m.kind === "win" ? m.wAt : null);
    return {
      id: l.id, createdAt: l.createdAt.toISOString(), src: sourceGroup(channel.get(l.id), l.source),
      qAt: iso(m.qAt), pAt: iso(m.pAt), aAt: iso(m.aAt), iAt: iso(m.iAt), paidAt: iso(paidAt),
      contactAt: iso(c?.at), contactBy: c ? c.by ?? OWNER_ID : null, contactVia: c?.via ?? null,
    };
  });

  const spend: ASpend[] = money ? (await db.gAdsDaily.groupBy({ by: ["date"], where: { date: { gte: start, lt: end } }, _sum: { spendUah: true } }))
    .map((r) => ({ date: ymd(r.date), uah: r._sum.spendUah ?? 0 })) : [];
  const payments: APayment[] = incomeRows.map((t) => ({ leadId: t.leadId!, date: ymd(t.date), uah: t.amountUah }));

  let kpPages: AKpPage[] = [], kpEvents: AKpEvent[] = [];
  if (hasKp && ids.length) {
    kpPages = (await db.$queryRaw<{ leadId: string; publishedAt: Date | null; slides: unknown }[]>`
      SELECT "leadId", "publishedAt", "slides" FROM "KpPage" WHERE "leadId" = ANY(${ids})`)
      .map((r) => ({ leadId: r.leadId, publishedAt: iso(r.publishedAt), slides: Array.isArray(r.slides) ? r.slides.map((x) => (typeof x === "string" ? x : String((x as { key?: string })?.key ?? ""))) : [] }));
    kpEvents = (await db.$queryRaw<{ leadId: string; sid: string | null; kind: string; slide: number | null; key: string | null; at: Date }[]>`
      SELECT "leadId", "sid", "kind", "slide", "key", "at" FROM "KpEvent" WHERE "leadId" = ANY(${ids})`)
      .map((r) => ({ ...r, at: r.at.toISOString() }));
  }

  const names: Record<string, string> = { [OWNER_ID]: "Власник" };
  for (const u of await db.user.findMany({ select: { id: true, name: true } })) names[u.id] = u.name;
  return { leads, payments, spend, kpPages, kpEvents, names, money };
}
