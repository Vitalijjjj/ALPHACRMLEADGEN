import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_STAGE_STEPS, STEPS_KEY, STEPS_MAX, STEP_NOTE_PREFIX, defaultSteps, doneSteps, normSteps, stepNote, toggleStep } from "@/lib/stageSteps";
import { normalizeCrmSettings, activeStages } from "@/lib/crmSettings";

test("normSteps: missing key → fallback; [] stays empty; junk, duplicates, empty labels dropped; at most 6", () => {
  const fb = defaultSteps("PROPOSAL");
  assert.deepEqual(normSteps(undefined, fb), fb);
  assert.deepEqual(normSteps([], fb), []);
  assert.deepEqual(normSteps([{ id: "a", label: " Раз " }, { id: "a", label: "дубль" }, { id: "b", label: "  " }, null, { label: "без id" }, { id: "c", label: "Три" }], fb),
    [{ id: "a", label: "Раз" }, { id: "c", label: "Три" }]);
  const many = Array.from({ length: 9 }, (_, i) => ({ id: `s${i}`, label: `Крок ${i}` }));
  assert.equal(normSteps(many, []).length, STEPS_MAX);
});

test("settings: main funnel stages get the first set until the owner changes it; other funnels — none; closed stages — none", () => {
  const s = normalizeCrmSettings({ funnels: [
    { id: "main", name: "Основна", stages: [{ id: "NEW_LEAD", label: "Новий лід" }, { id: "QUALIFICATION", label: "Кваліфікація" }, { id: "PROPOSAL", label: "КП", steps: [] }, { id: "INVOICE", label: "Інвойс", steps: [{ id: "x", label: "Свій" }] }] },
    { id: "ops", name: "Операційка", stages: [{ id: "NEW_LEAD", label: "Новий" }] },
  ] });
  const main = activeStages(s.funnels[0]);
  assert.deepEqual(main.find((x) => x.id === "NEW_LEAD")!.steps!.map((x) => x.label), DEFAULT_STAGE_STEPS.NEW_LEAD);
  assert.deepEqual(main.find((x) => x.id === "QUALIFICATION")!.steps, []); // «Касання» only
  assert.deepEqual(main.find((x) => x.id === "PROPOSAL")!.steps, []);    // removed by the owner
  assert.deepEqual(main.find((x) => x.id === "INVOICE")!.steps, [{ id: "x", label: "Свій" }]);
  assert.deepEqual(activeStages(s.funnels[1])[0].steps, []);
  for (const f of s.funnels) for (const st of f.stages.filter((x) => x.kind !== "active")) assert.equal(st.steps, undefined);
  // round trip: what is saved reads back the same
  assert.deepEqual(normalizeCrmSettings(JSON.parse(JSON.stringify(s))), s);
});

test("the first set covers the 8 stages the owner named + «Попередньо погоджено» (17.12), 2–4 steps each", () => {
  assert.deepEqual(Object.keys(DEFAULT_STAGE_STEPS).sort(), ["INVOICE", "MEETING_DONE", "MISSED_CALL", "NEW_LEAD", "PREPAYMENT", "PRE_AGREED", "PROPOSAL", "QUALIFIED", "SCHEDULED_PROPOSAL"]);
  for (const v of Object.values(DEFAULT_STAGE_STEPS)) assert.ok(v.length >= 2 && v.length <= 4);
});

test("toggleStep: tick → untick; other customFields keys and other stages untouched; empty map removed", () => {
  const now = new Date("2026-12-15T10:00:00Z");
  const cf = { site_lead_id: "S-1", touches: { stage: "QUALIFICATION", at: ["x"] }, [STEPS_KEY]: { NEW_LEAD: { "new_lead-1": "old" } } };
  const a = toggleStep(cf, "PROPOSAL", "p1", now);
  assert.equal(a.done, true);
  assert.equal(a.fields.site_lead_id, "S-1");
  assert.deepEqual(a.fields.touches, cf.touches);
  assert.deepEqual(a.fields[STEPS_KEY], { NEW_LEAD: { "new_lead-1": "old" }, PROPOSAL: { p1: now.toISOString() } });
  const b = toggleStep(a.fields, "PROPOSAL", "p1", now);
  assert.equal(b.done, false);
  assert.deepEqual(b.fields[STEPS_KEY], { NEW_LEAD: { "new_lead-1": "old" } });
  const c = toggleStep(b.fields, "NEW_LEAD", "new_lead-1", now);
  assert.equal(STEPS_KEY in c.fields, false);
  assert.equal(cf[STEPS_KEY].NEW_LEAD["new_lead-1"], "old"); // input not mutated
});

test("doneSteps: only steps that still exist on the stage", () => {
  const lead = { customFields: { [STEPS_KEY]: { PROPOSAL: { a: "t1", gone: "t2" } } } };
  assert.deepEqual(doneSteps(lead, "PROPOSAL", [{ id: "a", label: "A" }, { id: "b", label: "B" }]), { a: "t1" });
  assert.deepEqual(doneSteps(lead, "INVOICE", [{ id: "a", label: "A" }]), {});
  assert.deepEqual(doneSteps({ customFields: null }, "PROPOSAL", [{ id: "a", label: "A" }]), {});
});

test("stepNote starts with the prefix the card uses to show it as a step, not a comment", () => {
  assert.ok(stepNote("Надіслано", "КП", true).startsWith(STEP_NOTE_PREFIX));
  assert.equal(stepNote("Надіслано", "КП", true), "Крок «Надіслано» виконано («КП»)");
  assert.equal(stepNote("Надіслано", "КП", false), "Крок «Надіслано» знято («КП»)");
});
