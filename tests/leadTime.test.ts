// Block 5 (night 17.12): «Час заявки» is the lead's main time — submittedAt, else createdAt (marked); the list «нові зверху» goes by it;
// the reports' day grouping is NOT changed (countOf still uses the created day) — the would-be difference is only shown.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fmtShort, leadTime, leadTimeLabel } from "@/lib/submittedAt";
import { buildGroups } from "@/lib/leadGroups";
import { countOf, type ReportLead } from "@/lib/leadsReport";
import { kyivDateTime } from "@/lib/leadIntake";

const now = new Date("2026-12-17T10:00:00Z");

test("submittedAt wins; without it — createdAt, marked «створено»; Kyiv «19.11 16:01», the year only when not this year", () => {
  const a = leadTimeLabel({ submittedAt: "2026-11-19T14:01:00Z", createdAt: "2026-11-20T08:00:00Z" }, now);
  assert.deepEqual([a.text, a.mark], ["19.11 16:01", ""]);
  const b = leadTimeLabel({ submittedAt: null, createdAt: "2026-11-20T08:00:00Z" }, now);
  assert.deepEqual([b.text, b.mark], ["20.11 10:00", "створено"]);
  assert.match(b.title, /невідомий/);
  assert.equal(fmtShort(new Date("2025-11-19T14:01:00Z"), now), "19.11.2025 16:01");
  assert.equal(leadTime({ submittedAt: "junk", createdAt: "2026-11-20T08:00:00Z" }).fromCreated, true);
  assert.equal(fmtShort(new Date("2026-07-01T21:30:00Z"), now), "02.07 00:30"); // summer time: UTC+3
});

test("«нові зверху»: by the request time — a lead made today for an old request goes below a fresher request", () => {
  const leads = [
    { id: "old-req", number: 1, createdAt: "2026-12-17T09:00:00Z", submittedAt: "2026-12-01T09:00:00Z" }, // imported today, request of 01.12
    { id: "fresh", number: 2, createdAt: "2026-12-16T12:00:00Z", submittedAt: "2026-12-16T11:58:00Z" },
    { id: "no-sub", number: 3, createdAt: "2026-12-10T12:00:00Z" },
  ];
  assert.deepEqual(buildGroups(leads, []).map((g) => g.head.id), ["fresh", "no-sub", "old-req"]);
  // a repeat inquiry still lifts a lead, as before
  assert.equal(buildGroups([...leads.slice(1), { ...leads[0], lastInquiryAt: "2026-12-17T09:30:00Z" }], [])[0].head.id, "old-req");
});

test("reports: day grouping unchanged (created day); the difference by request day is only shown", () => {
  const day = (iso: string) => kyivDateTime(new Date(iso)).date;
  const fx = [
    { created: "2026-12-10T08:00:00Z", sub: "2026-12-10T07:58:00Z" },
    { created: "2026-12-11T06:00:00Z", sub: "2026-12-10T21:30:00Z" }, // entered next morning: the request day is the 10th
    { created: "2026-12-12T10:00:00Z", sub: null },
  ];
  const rl = (created: string, i: number): ReportLead => ({ id: `l${i}`, n: i, name: "", eur: 0, d: day(created), c: null, inR: true, src: "Контекст", ad: true, camp: null, hf: null, st: "NEW_LEAD", k: "a", r: null, tD: null, qD: null, pD: null, wD: null });
  const before = ["2026-12-10", "2026-12-11", "2026-12-12"].map((d) => countOf(fx.map((f, i) => rl(f.created, i)).filter((l) => l.d === d), { from: d, to: d }).leads);
  assert.deepEqual(before, [1, 1, 1]); // what the reports show — not changed by this block
  const bySub = ["2026-12-10", "2026-12-11", "2026-12-12"].map((d) => fx.filter((f) => day(f.sub ?? f.created) === d).length);
  console.log("leads per day — reports (created):", before.join(" / "), "· by «Час заявки» would be:", bySub.join(" / "));
  assert.deepEqual(bySub, [2, 0, 1]);
});
