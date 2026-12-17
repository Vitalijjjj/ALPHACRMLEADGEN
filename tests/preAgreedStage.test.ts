// Block 6 (night 17.12): stage «Попередньо погоджено» (PRE_AGREED) after «КП», before «Інвойс» — defaults for new installs,
// a one-click add for a live base (nothing changes by itself), and the funnel reports / milestones / facts / auto tasks / touches with it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultFunnel, normalizeCrmSettings, missingStandardStages, withStandardStage, DEFAULT_CRM_SETTINGS, type CrmSettings } from "@/lib/crmSettings";
import { replayStages } from "@/lib/stageFlow";
import { milestones } from "@/lib/leadMilestones";
import { leadFacts } from "@/lib/leadFactsServer";
import { rulesForStage } from "@/lib/taskAutomation";
import { isTouchStage } from "@/lib/touches";

const ids = (f: { stages: { id: string }[] }) => f.stages.map((s) => s.id);

test("defaults: PRE_AGREED right before INVOICE, active (not win / loss), a deal, with its three steps", () => {
  const f = defaultFunnel();
  const i = ids(f).indexOf("PRE_AGREED");
  assert.ok(i > ids(f).indexOf("PROPOSAL") && ids(f)[i + 1] === "INVOICE");
  const st = f.stages[i];
  assert.deepEqual([st.label, st.kind, st.isDeal, st.skip], ["Попередньо погоджено", "active", true, false]);
  assert.deepEqual(st.steps?.map((x) => x.label), ["Погоджено усно", "Реквізити отримано", "Готуємо інвойс"]);
});

// a live base: the stored main funnel as it is today (no PRE_AGREED)
const stored = (() => {
  const f = defaultFunnel();
  return JSON.parse(JSON.stringify({ ...DEFAULT_CRM_SETTINGS, funnels: [{ ...f, stages: f.stages.filter((s) => s.id !== "PRE_AGREED") }] }));
})();

test("a live base is not changed: its stored stages stay; the settings page offers the stage with one click", () => {
  const crm = normalizeCrmSettings(stored);
  assert.ok(!ids(crm.funnels[0]).includes("PRE_AGREED"));
  const miss = missingStandardStages(crm.funnels[0]);
  assert.deepEqual(miss.map((s) => s.id), ["PRE_AGREED"]);
  const added = withStandardStage(crm.funnels[0], miss[0]);
  assert.equal(ids(added)[ids(added).indexOf("PRE_AGREED") + 1], "INVOICE");
  assert.deepEqual(missingStandardStages(added), []);
  // other funnels are never offered it
  assert.deepEqual(missingStandardStages({ ...crm.funnels[0], id: "upsell" }), []);
  // saved and read back: kept, with its steps
  const back = normalizeCrmSettings(JSON.parse(JSON.stringify({ ...crm, funnels: [added] })));
  assert.equal(back.funnels[0].stages.find((s) => s.id === "PRE_AGREED")?.steps?.length, 3);
});

const crmWith: CrmSettings = normalizeCrmSettings(JSON.parse(JSON.stringify(DEFAULT_CRM_SETTINGS)));
const log = (from: string, to: string, at: string) => ({ content: `Статус змінено: ${from} → ${to}`, createdAt: new Date(at) });

test("funnel replay: a jump КП → Інвойс passes PRE_AGREED; a lead on PRE_AGREED passed КП and the stages before", () => {
  const f = crmWith.funnels[0];
  const r = replayStages(f, "INVOICE", [log("NEW_LEAD", "PROPOSAL", "2026-12-01"), log("PROPOSAL", "INVOICE", "2026-12-05")], "2026-11-30");
  assert.ok(r.visited.has("PRE_AGREED") && r.visited.has("MEETING_DONE"));
  const r2 = replayStages(f, "PRE_AGREED", [log("NEW_LEAD", "PRE_AGREED", "2026-12-02")], "2026-12-01");
  for (const s of ["QUALIFIED", "PROPOSAL", "MEETING_DONE", "PRE_AGREED"]) assert.ok(r2.visited.has(s), s);
  assert.ok(!r2.visited.has("INVOICE"));
});

test("milestones & facts: PRE_AGREED is targeted and after the КП, not invoiced; INVOICE still marks «invoice»", () => {
  const lead = (status: string, logs: ReturnType<typeof log>[]) => ({ status, funnelId: null, closeReason: null, createdAt: new Date("2026-12-01"), closedAt: null, activities: logs });
  const m = milestones(crmWith, lead("PRE_AGREED", [log("NEW_LEAD", "PROPOSAL", "2026-12-02"), log("PROPOSAL", "PRE_AGREED", "2026-12-04")]));
  assert.ok(m.tAt && m.pAt);
  assert.equal(m.kind, "active");
  const facts = leadFacts(crmWith, lead("PRE_AGREED", [log("NEW_LEAD", "PROPOSAL", "2026-12-02"), log("PROPOSAL", "PRE_AGREED", "2026-12-04")]));
  assert.deepEqual([facts.targeted, facts.invoice, facts.won], [true, false, false]);
  const inv = leadFacts(crmWith, lead("INVOICE", [log("PROPOSAL", "PRE_AGREED", "2026-12-04"), log("PRE_AGREED", "INVOICE", "2026-12-06")]));
  assert.equal(inv.invoice, true);
});

test("reports on a live base without the stage: the same as before (the stage changes nothing until it is added)", () => {
  const live = normalizeCrmSettings(stored);
  const lead = { status: "INVOICE", funnelId: null, closeReason: null, createdAt: new Date("2026-12-01"), closedAt: null, activities: [log("NEW_LEAD", "PROPOSAL", "2026-12-02"), log("PROPOSAL", "INVOICE", "2026-12-06")] };
  const a = milestones(live, lead), b = milestones(crmWith, lead);
  assert.deepEqual([a.tAt, a.qAt, a.pAt, a.wAt], [b.tAt, b.qAt, b.pAt, b.wAt]); // the inserted stage does not move any step's day
  assert.deepEqual(leadFacts(live, lead), leadFacts(crmWith, lead));
});

test("auto tasks and «Касання»: no rule fires on PRE_AGREED, the КП / meeting rules are as before; not a touch stage", () => {
  const f = crmWith.funnels[0];
  assert.deepEqual(rulesForStage(crmWith.tasks, crmWith.funnels, f, "PRE_AGREED"), []);
  assert.ok(rulesForStage(crmWith.tasks, crmWith.funnels, f, "PROPOSAL").length > 0);
  assert.equal(isTouchStage("PRE_AGREED"), false);
  assert.equal(isTouchStage("MEETING_DONE"), true);
});
