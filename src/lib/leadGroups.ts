// Groups of related leads in the list (pure). A group = leads connected by LeadRelation rows; the head is the one with the freshest
// «last inquiry» (the list is sorted by it); the group stands in the list by the freshest activity of ANY of its leads.
import type { RelKind } from "@/lib/leadRelations";

export interface GLead { id: string; number?: number; createdAt: string | Date; submittedAt?: string | Date | null; lastInquiryAt?: string | Date | null }
export interface GEdge { leadId: string; mainId: string; kind: RelKind }
export interface LeadGroup<T extends GLead> { head: T; rest: T[]; edges: GEdge[]; activity: number }

const ms = (d: string | Date | null | undefined) => (d ? new Date(d).getTime() : 0);
// the lead's own moment is «Час заявки» (submittedAt), else createdAt — the list «нові зверху» goes by the request, not by the row
export const lastActivity = (l: GLead) => Math.max(ms(l.submittedAt) || ms(l.createdAt), ms(l.lastInquiryAt));

/**
 * Groups of `leads` joined by `edges` (an edge counts only when both its leads are in `leads`). Newest group first.
 * `matched` (optional): the ids that passed the filter / search — a group is shown when ANY of its leads is in it (and then all of it).
 */
export function buildGroups<T extends GLead>(leads: T[], edges: GEdge[], matched?: Set<string>): LeadGroup<T>[] {
  const byId = new Map(leads.map((l) => [l.id, l]));
  const parent = new Map(leads.map((l) => [l.id, l.id]));
  const find = (x: string): string => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x)!)!); x = parent.get(x)!; } return x; };
  const used = edges.filter((e) => byId.has(e.leadId) && byId.has(e.mainId));
  for (const e of used) parent.set(find(e.leadId), find(e.mainId));
  const members = new Map<string, T[]>();
  for (const l of leads) members.set(find(l.id), [...(members.get(find(l.id)) ?? []), l]);
  const fresh = (a: T, b: T) => lastActivity(b) - lastActivity(a) || (b.number ?? 0) - (a.number ?? 0);
  const groups: LeadGroup<T>[] = [];
  for (const [root, list] of members) {
    if (matched && !list.some((l) => matched.has(l.id))) continue;
    const sorted = [...list].sort(fresh);
    groups.push({ head: sorted[0], rest: sorted.slice(1), edges: used.filter((e) => find(e.leadId) === root), activity: lastActivity(sorted[0]) });
  }
  return groups.sort((a, b) => b.activity - a.activity || (b.head.number ?? 0) - (a.head.number ?? 0));
}

const plural = (n: number, one: string, few: string, many: string) => { const a = n % 100, b = n % 10; return a > 10 && a < 20 ? many : b === 1 ? one : b >= 2 && b <= 4 ? few : many; };
/** «+1 пов'язана», «+3 пов'язані», «2 повторні звернення» */
export function groupLabels(related: number, repeats: number): string[] {
  return [
    ...(related > 0 ? [`+${related} ${plural(related, "пов'язана", "пов'язані", "пов'язаних")}`] : []),
    ...(repeats > 0 ? [`${repeats} ${plural(repeats, "повторне звернення", "повторні звернення", "повторних звернень")}`] : []),
  ];
}

/** the ids connected to `ids` through relation edges (the ids themselves included) */
export function expandIds(ids: string[], edges: GEdge[]): Set<string> {
  const seen = new Set(ids);
  let grew = true;
  while (grew) {
    grew = false;
    for (const e of edges) {
      if (seen.has(e.leadId) !== seen.has(e.mainId)) { seen.add(e.leadId); seen.add(e.mainId); grew = true; }
    }
  }
  return seen;
}
