// Server side of block 7: moving «Коментар» texts into the feed (with a rollback file) and the channel → «Джерело» sync for new leads.
import { db } from "@/lib/db";
import { planCommentMoves, isSrcAuto, sourceFromChannel, type CommentLead } from "@/lib/cardSimple";
import type { ChannelInfo } from "@/lib/leadChannel";

export async function runCommentMove(opts: { apply: boolean }) {
  const leads = await db.lead.findMany({
    where: { comment: { not: null } },
    select: { id: true, number: true, comment: true, createdAt: true, activities: { where: { type: "NOTE" }, select: { content: true } } },
    orderBy: { number: "asc" },
  });
  const sub = new Map<string, Date | null>();
  if (leads.length) {
    const ids = leads.map((l) => l.id);
    for (const r of await db.$queryRaw<{ id: string; submittedAt: Date | null }[]>`SELECT "id", "submittedAt" FROM "Lead" WHERE "id" = ANY(${ids})`.catch(() => [])) sub.set(r.id, r.submittedAt);
  }
  const rows: CommentLead[] = leads.map((l) => ({ id: l.id, number: l.number, comment: l.comment, createdAt: l.createdAt, submittedAt: sub.get(l.id) ?? null, notes: l.activities.map((a) => a.content) }));
  const plan = planCommentMoves(rows);
  const created: { activityId: string; leadId: string; number: number }[] = [];
  if (opts.apply) {
    for (const m of plan.moves) {
      const a = await db.activity.create({ data: { leadId: m.leadId, type: "NOTE", content: m.content, createdAt: m.at } });
      created.push({ activityId: a.id, leadId: m.leadId, number: m.number });
    }
  }
  return { ...plan, total: leads.length, created };
}

/** rollback: removes exactly the notes the apply created (by id) */
export async function rollbackCommentMove(activityIds: string[]) {
  if (!activityIds.length) return 0;
  const r = await db.activity.deleteMany({ where: { id: { in: activityIds }, type: "NOTE" } });
  return r.count;
}

/** new leads (src_auto) take «Джерело» from the computed channel; a manual «Звідки» is handled by setManualChannel */
export async function syncSourceFromChannels(rows: { id: string; source: string | null; customFields: unknown }[], channels: Map<string, ChannelInfo>) {
  let changed = 0;
  for (const r of rows) {
    if (!isSrcAuto(r.customFields)) continue;
    const c = channels.get(r.id);
    const src = c && !c.fromInquiry ? sourceFromChannel(c) : null; // a repeat inquiry's channel never changes «Джерело» (reports / CPL)
    if (!src || src === r.source) continue;
    await db.lead.update({ where: { id: r.id }, data: { source: src } });
    changed++;
  }
  return changed;
}
