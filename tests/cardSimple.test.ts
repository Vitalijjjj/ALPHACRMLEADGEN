// Block 7 (night 17.12): simpler card — defaults without «Де побачили» / «Місто / гео» / «Коментар» / «Джерело»,
// a live base keeps its stored fields, channel → «Джерело» only for new leads, «Коментар» → feed plan (idempotent).
import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultFunnelFields, normalizeCrmSettings, DEFAULT_CRM_SETTINGS, BUILTIN_FIELDS } from "@/lib/crmSettings";
import { sourceFromChannel, sourceFromManual, planCommentMoves, movedNote, isSrcAuto, HIDDEN_BY_DEFAULT } from "@/lib/cardSimple";

test("a new card has no «Де побачили», «Місто / гео», «Коментар», «Джерело»; they stay known (not re-added)", () => {
  const f = defaultFunnelFields();
  for (const k of HIDDEN_BY_DEFAULT) assert.ok(!f.items.some((i) => i.id === k), k);
  assert.equal(f.items.length, BUILTIN_FIELDS.length - 4);
  assert.deepEqual(f.seen, BUILTIN_FIELDS.map((b) => b.key));
});

test("a live base keeps its stored card fields (the owner removes them in Settings → Поля картки)", () => {
  const raw = JSON.parse(JSON.stringify(DEFAULT_CRM_SETTINGS));
  raw.funnels[0].fields = { sections: raw.funnels[0].fields.sections, seen: BUILTIN_FIELDS.map((b) => b.key),
    items: BUILTIN_FIELDS.map((b) => ({ id: b.key, builtin: true, label: b.label, section: b.section, type: "text", options: [] })) };
  const crm = normalizeCrmSettings(raw);
  for (const k of ["heardFrom", "geo", "comment", "source"]) assert.ok(crm.funnels[0].fields.items.some((i) => i.id === k), k);
});

test("channel → «Джерело»: Google Ads→Контекст, Meta→Таргет, органіка→Органіка, прямий→Прямий; no answer → keep", () => {
  assert.equal(sourceFromChannel({ channel: "Google Ads", certainty: "labels" }), "Контекст");
  assert.equal(sourceFromChannel({ channel: "Meta (Таргет)", certainty: "labels" }), "Таргет");
  assert.equal(sourceFromChannel({ channel: "Органіка / реферал", certainty: "estimate" }), "Органіка");
  assert.equal(sourceFromChannel({ channel: "Прямий / невідомо", certainty: "exact" }), "Прямий");
  assert.equal(sourceFromChannel({ channel: "Прямий / невідомо", certainty: "unknown" }), null); // no marks at all: keep the intake's guess
  assert.equal(sourceFromChannel({ channel: "Google Ads", certainty: "pending" }), null);
  assert.equal(sourceFromManual("Прямий / невідомо"), "Прямий");
  assert.equal(isSrcAuto({ src_auto: "1" }), true);
  assert.equal(isSrcAuto({}), false);
});

test("«Коментар» → feed plan: dated with Час заявки (else created), blank skipped, a second run moves nothing", () => {
  const c = new Date("2026-11-19T10:00:00Z"), s = new Date("2026-11-19T14:01:00Z");
  const leads = [
    { id: "a", number: 1, comment: "Послуга: сайт", createdAt: c, submittedAt: s, notes: [] },
    { id: "b", number: 2, comment: "  ", createdAt: c, submittedAt: null, notes: [] },
    { id: "c", number: 3, comment: "вже є", createdAt: c, submittedAt: null, notes: ["вже є"] },
    { id: "d", number: 4, comment: "старий", createdAt: c, submittedAt: null, notes: [] },
  ];
  const p = planCommentMoves(leads);
  assert.deepEqual(p.moves.map((m) => [m.number, m.at.toISOString()]), [[1, s.toISOString()], [4, c.toISOString()]]);
  assert.deepEqual([p.already, p.empty], [1, 1]);
  const again = planCommentMoves(leads.map((l) => ({ ...l, notes: [...l.notes, ...p.moves.filter((m) => m.leadId === l.id).map((m) => m.content)] })));
  assert.equal(again.moves.length, 0);
  assert.equal(movedNote(" x "), "З поля «Коментар»:\nx");
});
