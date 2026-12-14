// Old duplicates (leads made before the «Автоматичні дублі» switch) — pure planning, no DB.
// Server / script: src/lib/dupBackfillServer.ts, scripts/dup-backfill.ts.
// One person = the same normalised phone or e-mail (contactKeys / matchBy of leadDuplicates.ts), within ONE funnel (null = the first).
// Each group in time order: the oldest lead is the main one; every later lead is linked to the lead just before it:
//   that lead was closed as «Виграш» before the later one came → repeat_sale; closed as «Програш» → after_loss; else → duplicate.
// Only relations are added (by = 'backfill'); no lead is changed, merged or deleted. A lead that already has a relation (any side) is
// left as it is, and an existing pair is never added twice → running it again adds nothing.
import { contactKeys, type StageKind } from "@/lib/leadDuplicates";

export type BLead = { id: string; number: number; funnelId: string | null; phone: string | null; email: string | null; createdAt: Date; closedAt: Date | null; kind: StageKind; stage: string };
export type BEdge = { leadId: string; mainId: string; kind: "repeat_sale" | "after_loss" | "duplicate" };
export type BGroup = { funnelId: string; leads: { number: number; stage: string; createdAt: string }[]; edges: { from: number; to: number; kind: BEdge["kind"] }[]; skipped: number };

/** groups of 2+ leads of the same person in the same funnel, and the relations to add */
export function planDupBackfill(leads: BLead[], existing: { leadId: string; mainId: string }[], firstFunnelId: string): { groups: BGroup[]; edges: BEdge[] } {
  const linked = new Set(existing.flatMap((e) => [e.leadId, e.mainId]));
  const pairs = new Set(existing.map((e) => `${e.leadId}|${e.mainId}`));
  // union-find over leads that share a phone or an e-mail inside one funnel
  const parent = new Map<string, string>();
  const find = (x: string): string => { const p = parent.get(x) ?? x; if (p === x) return x; const r = find(p); parent.set(x, r); return r; };
  const union = (a: string, b: string) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(ra, rb); };
  const owner = new Map<string, string>(); // funnel|key → first lead id
  for (const l of leads) {
    const f = l.funnelId ?? firstFunnelId;
    const k = contactKeys(l);
    for (const key of [...k.phones.map((p) => `p:${p}`), ...(k.email ? [`e:${k.email}`] : [])]) {
      const o = owner.get(`${f}|${key}`);
      if (o) union(o, l.id); else owner.set(`${f}|${key}`, l.id);
    }
  }
  const by = new Map<string, BLead[]>();
  for (const l of leads) { const r = find(l.id); by.set(r, [...(by.get(r) ?? []), l]); }

  const groups: BGroup[] = [];
  const edges: BEdge[] = [];
  for (const g of by.values()) {
    if (g.length < 2) continue;
    g.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.number - b.number);
    const group: BGroup = { funnelId: g[0].funnelId ?? firstFunnelId, leads: g.map((l) => ({ number: l.number, stage: l.stage, createdAt: l.createdAt.toISOString() })), edges: [], skipped: 0 };
    for (let i = 1; i < g.length; i++) {
      const cur = g[i], prev = g[i - 1];
      if (linked.has(cur.id) || pairs.has(`${cur.id}|${prev.id}`)) { group.skipped++; continue; }
      const closedBefore = prev.closedAt && prev.closedAt.getTime() <= cur.createdAt.getTime();
      const kind: BEdge["kind"] = closedBefore && prev.kind === "win" ? "repeat_sale" : closedBefore && prev.kind === "loss" ? "after_loss" : "duplicate";
      edges.push({ leadId: cur.id, mainId: prev.id, kind });
      group.edges.push({ from: cur.number, to: prev.number, kind });
    }
    groups.push(group);
  }
  groups.sort((a, b) => a.leads[0].number - b.leads[0].number);
  return { groups, edges };
}
