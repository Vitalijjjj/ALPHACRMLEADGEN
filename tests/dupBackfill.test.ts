// Old duplicates — the plan: groups by phone / e-mail inside one funnel, kinds by the stage of the earlier lead,
// existing relations respected, nothing planned twice.
import { test } from "node:test";
import assert from "node:assert/strict";
import { planDupBackfill, type BLead } from "@/lib/dupBackfill";

const L = (n: number, o: Partial<BLead>): BLead => ({
  id: `l${n}`, number: n, funnelId: null, phone: null, email: null, createdAt: new Date(`2026-09-${String(n).padStart(2, "0")}T10:00:00Z`),
  closedAt: null, kind: "active", stage: "Новий лід", ...o,
});

test("groups by phone (any format) or e-mail, one funnel; kinds by the earlier lead's stage: Виграш → repeat_sale, Програш → after_loss, else duplicate", () => {
  const leads = [
    L(1, { phone: "+380501112233", kind: "win", stage: "Виграш", closedAt: new Date("2026-09-01T12:00:00Z") }),
    L(2, { phone: "050 111 22 33", kind: "loss", stage: "Програш", closedAt: new Date("2026-09-02T12:00:00Z") }),
    L(3, { phone: "0501112233, +380671234567" }),
    L(4, { email: "A@Example.com", phone: "+380671234567" }), // joins through the second number of #3
    L(5, { email: "a@example.com" }),
    L(6, { phone: "+380501112233", funnelId: "other" }), // other funnel → not in the group
    L(7, { phone: "+380999999999" }), // alone
    L(8, { phone: "+380631111111", kind: "win", closedAt: new Date("2026-09-20T00:00:00Z") }), // won only AFTER #9 came — the stage decides: still repeat_sale
    L(9, { phone: "+380631111111" }),
  ];
  const p = planDupBackfill(leads, [], "main");
  assert.deepEqual(p.groups.map((g) => g.leads.map((l) => l.number)), [[1, 2, 3, 4, 5], [8, 9]]);
  assert.deepEqual(p.edges.map((e) => [e.leadId, e.mainId, e.kind]), [
    ["l2", "l1", "repeat_sale"], ["l3", "l2", "after_loss"], ["l4", "l3", "duplicate"], ["l5", "l4", "duplicate"], ["l9", "l8", "repeat_sale"],
  ]);
  // an earlier lead lost (any reason) → after_loss even if it was closed later; open → duplicate
  const k = planDupBackfill([
    L(1, { phone: "+380501112233", kind: "loss", stage: "Програш · Дубль", closedAt: new Date("2026-09-30T00:00:00Z") }),
    L(2, { phone: "+380501112233" }), L(3, { phone: "+380501112233" }),
  ], [], "main");
  assert.deepEqual(k.edges.map((e) => e.kind), ["after_loss", "duplicate"]);
  // the report carries numbers and stages only
  assert.deepEqual(Object.keys(p.groups[0].leads[0]).sort(), ["createdAt", "number", "stage"]);
});

test("existing relations: a lead already linked (either side) is skipped; a second run plans nothing new", () => {
  const leads = [L(1, { phone: "+380501112233" }), L(2, { phone: "+380501112233" }), L(3, { phone: "+380501112233" })];
  const first = planDupBackfill(leads, [], "main");
  assert.equal(first.edges.length, 2);
  const again = planDupBackfill(leads, first.edges, "main");
  assert.equal(again.edges.length, 0);
  assert.equal(again.groups[0].skipped, 2);
  const manual = planDupBackfill(leads, [{ leadId: "l3", mainId: "l1" }], "main");
  assert.deepEqual(manual.edges.map((e) => e.leadId), ["l2"]);
});

test("no contact → never grouped; same number in the first funnel given as null and as its id is one funnel", () => {
  assert.equal(planDupBackfill([L(1, {}), L(2, {})], [], "main").groups.length, 0);
  const p = planDupBackfill([L(1, { phone: "+380501112233", funnelId: "main" }), L(2, { phone: "+380501112233" })], [], "main");
  assert.equal(p.edges.length, 1);
});
