import { test } from "node:test";
import assert from "node:assert/strict";
import {
  contactKeys, decideDuplicate, inquiryNote, isRelKind, maskForLog, matchBy, normalizeDupSettings, telegramLinkedNew, telegramNewLead, telegramRepeat,
  type DupLead, type StageKind,
} from "@/lib/leadDuplicates";
import { buildGroups, expandIds, groupLabels, lastActivity, type GEdge } from "@/lib/leadGroups";

const FIRST = "main";
const d = (s: string) => new Date(s);
let seq = 100;
const lead = (o: Partial<DupLead> & { kind?: StageKind } = {}): DupLead => ({
  id: o.id ?? `L${++seq}`, number: o.number ?? seq, funnelId: null, phone: "0990000001", email: null, kind: "active", createdAt: d("2026-08-20T10:00:00Z"), lastInquiryAt: null, ...o,
});
const decide = (c: { phone?: string; email?: string }, leads: DupLead[], funnelId: string | null = null) => decideDuplicate(contactKeys(c), leads, { funnelId, firstFunnelId: FIRST });

// ── the switch ──
test("switch: only an explicit enabled:true turns it on; everything else is off", () => {
  assert.deepEqual(normalizeDupSettings(undefined), { enabled: false });
  assert.deepEqual(normalizeDupSettings(null), { enabled: false });
  assert.deepEqual(normalizeDupSettings({}), { enabled: false });
  assert.deepEqual(normalizeDupSettings({ enabled: "true" }), { enabled: false });
  assert.deepEqual(normalizeDupSettings({ enabled: 1 }), { enabled: false });
  assert.deepEqual(normalizeDupSettings({ enabled: true }), { enabled: true });
});

// ── recognising the same person ──
test("phone: 0XXXXXXXXX, 380XXXXXXXXX, +38 (0XX) XXX-XX-XX, with spaces — all one number", () => {
  const forms = ["0990000001", "380990000001", "+380990000001", "+38 (099) 000-00-01", "099 000 00 01", "38 099 000 00 01", "00380990000001"];
  const keys = forms.map((f) => contactKeys({ phone: f }));
  for (const k of keys) assert.deepEqual(k.phones, ["380990000001"], JSON.stringify(k));
  for (const a of keys) for (const b of keys) assert.equal(matchBy(a, b), "phone");
});

test("several numbers in one field are all kept; any of them matches", () => {
  const k = contactKeys({ phone: "099 000 00 01, +380501112233" });
  assert.deepEqual(k.phones.sort(), ["380501112233", "380990000001"]);
  assert.equal(matchBy(contactKeys({ phone: "0501112233" }), k), "phone");
});

test("e-mail: case-insensitive; junk and empty are no keys", () => {
  assert.equal(matchBy(contactKeys({ email: "Test1@Example.COM " }), contactKeys({ email: "test1@example.com" })), "email");
  assert.equal(matchBy(contactKeys({ email: "test5@example.com" }), contactKeys({ email: "test6@example.com" })), null);
  assert.deepEqual(contactKeys({ phone: "abc", email: "not-an-email" }), { phones: [], email: null });
  assert.equal(matchBy(contactKeys({}), contactKeys({})), null);
  assert.equal(matchBy(contactKeys({ phone: "0990000001" }), contactKeys({ phone: "0990000002" })), null);
});

// ── what to do ──
test("no day limit: the same phone 400 days later is still a repeat on the open lead", () => {
  const old = lead({ createdAt: d("2025-11-01T10:00:00Z") });
  assert.deepEqual(decide({ phone: "+380990000001" }, [old]), { action: "repeat", leadId: old.id, number: old.number, by: "phone" });
});

test("an open lead (any stage that is not «Виграш» / «Програш») takes the repeat; the stage is not part of the decision", () => {
  const a = lead();
  assert.equal(decide({ phone: "0990000001" }, [a]).action, "repeat");
});

test("«Виграш» → a NEW lead linked as repeat_sale; «Програш» → a new linked lead too (after_loss), the old lead is never reopened", () => {
  const won = lead({ kind: "win" });
  assert.deepEqual(decide({ phone: "0990000001" }, [won]), { action: "linked_new", relatedId: won.id, number: won.number, kind: "repeat_sale", by: "phone" });
  const lost = lead({ kind: "loss" });
  assert.deepEqual(decide({ phone: "0990000001" }, [lost]), { action: "linked_new", relatedId: lost.id, number: lost.number, kind: "after_loss", by: "phone" });
});

test("several leads: an open one beats a NEWER closed one; two open ones → the freshest by last inquiry; two closed → the freshest", () => {
  const open = lead({ createdAt: d("2026-01-01T00:00:00Z") });
  const newerWon = lead({ kind: "win", createdAt: d("2026-06-01T00:00:00Z") });
  assert.equal((decide({ phone: "0990000001" }, [newerWon, open]) as { leadId: string }).leadId, open.id);
  const o1 = lead({ createdAt: d("2026-01-01T00:00:00Z"), lastInquiryAt: d("2026-09-01T00:00:00Z") });
  const o2 = lead({ createdAt: d("2026-05-01T00:00:00Z") });
  assert.equal((decide({ phone: "0990000001" }, [o2, o1]) as { leadId: string }).leadId, o1.id); // o1's repeat inquiry is the fresher activity
  const c1 = lead({ kind: "win", createdAt: d("2026-01-01T00:00:00Z") });
  const c2 = lead({ kind: "loss", createdAt: d("2026-03-01T00:00:00Z") });
  assert.equal((decide({ phone: "0990000001" }, [c1, c2]) as { relatedId: string }).relatedId, c2.id);
});

test("e-mail alone (no phone on either side) is a duplicate; phone wins as the reason when both match", () => {
  const a = lead({ phone: null, email: "Test1@example.com" });
  assert.deepEqual(decide({ email: "test1@example.com" }, [a]), { action: "repeat", leadId: a.id, number: a.number, by: "email" });
  const b = lead({ phone: "0990000001", email: "test8@example.com" });
  assert.equal((decide({ phone: "099 000 00 01", email: "test8@example.com" }, [b]) as { by: string }).by, "phone");
});

test("only the SAME funnel: other funnels — «Операційка» included — are never touched; null funnel = the first funnel", () => {
  const ops = lead({ funnelId: "f_ufr8aajmd" });
  assert.deepEqual(decide({ phone: "0990000001" }, [ops]), { action: "new" });
  const inFirst = lead({ funnelId: "main" });
  assert.equal(decide({ phone: "0990000001" }, [inFirst], null).action, "repeat"); // explicit first funnel id ≡ null
  const inFirstNull = lead({ funnelId: null });
  assert.equal(decide({ phone: "0990000001" }, [inFirstNull], "main").action, "repeat");
  assert.deepEqual(decide({ phone: "0990000001" }, [lead({ funnelId: null })], "f_sub_k7m2p9"), { action: "new" });
});

test("no contact data at all, or nobody matches → a new lead", () => {
  assert.deepEqual(decide({}, [lead()]), { action: "new" });
  assert.deepEqual(decide({ phone: "0501112233" }, [lead()]), { action: "new" });
  assert.deepEqual(decide({ phone: "0990000001" }, []), { action: "new" });
});

// ── texts ──
test("the history entry is exactly the text the CRM has always written for a repeat request", () => {
  const legacy = ["Повторна заявка 26.11.2026 14:05 (Таргет · Експати)", "Ім'я: Нікіта", "Бюджет: 350€", "Коли потрібен сайт: Зараз", "Тип: лендінг"].join("\n");
  assert.equal(inquiryNote({ date: "2026-11-26", time: "14:05", source: "Таргет", detail: "Експати", name: "Нікіта", budget: "350€", siteWhen: "Зараз", answers: [["Тип", "лендінг"]] }), legacy);
  assert.equal(inquiryNote({ date: "2026-11-26", time: "14:05", source: "Контекст", answers: [] }), "Повторна заявка 26.11.2026 14:05 (Контекст)");
});

test("Telegram: «Повторна заявка до ліда #N» for a repeat, the usual «Новий лід» otherwise, HTML escaped", () => {
  const w = { name: "A <b>", phone: "+380 63", email: "test5@example.com" };
  assert.equal(telegramNewLead(5, "Таргет", "Кампанія", w), "<b>Новий лід #5</b> · Таргет · Кампанія\nA &lt;b&gt;\n+380 63\ntest5@example.com");
  assert.equal(telegramRepeat(5, "Таргет", undefined, { phone: "0990000001" }), "<b>Повторна заявка до ліда #5</b> · Таргет\n0990000001");
  assert.match(telegramLinkedNew(9, 5, "Контекст", undefined, {}), /^<b>Новий лід #9<\/b> · Контекст\nПовторний клієнт — пов'язано з #5$/);
});

test("the failure journal never holds e-mails or phone numbers", () => {
  const m = maskForLog("Unique constraint failed on (email = test1@example.com) phone +380 (99) 000-00-01 and 380990000001 id=42");
  assert.ok(!/@example|test1|990000001|000-00-01/.test(m), m);
  assert.ok(m.length <= 300);
  assert.equal(maskForLog("x".repeat(1000)).length, 300);
});

test("relation kinds are a closed list", () => {
  for (const k of ["repeat_sale", "after_loss", "duplicate", "group"]) assert.equal(isRelKind(k), true);
  for (const k of ["", "merge", null, 1]) assert.equal(isRelKind(k), false);
});

// ── groups in the list ──
const gl = (id: string, created: string, last?: string, number = 0) => ({ id, number, createdAt: created, lastInquiryAt: last ?? null });
test("a group is the connected leads; the head is the one with the freshest last inquiry; the group stands by the freshest activity of any of its leads", () => {
  const leads = [gl("a", "2026-08-20T00:00:00Z"), gl("b", "2026-11-26T00:00:00Z"), gl("c", "2026-12-01T00:00:00Z"), gl("x", "2026-12-05T00:00:00Z")];
  const edges: GEdge[] = [{ leadId: "b", mainId: "a", kind: "repeat_sale" }];
  const g = buildGroups(leads, edges);
  assert.deepEqual(g.map((x) => [x.head.id, x.rest.map((r) => r.id)]), [["x", []], ["c", []], ["b", ["a"]]]);
  // a repeat inquiry on the OLD lead lifts the whole group above the newer singles
  const lifted = buildGroups([gl("a", "2026-08-20T00:00:00Z", "2026-12-10T00:00:00Z"), ...leads.slice(1)], edges);
  assert.deepEqual(lifted.map((x) => x.head.id), ["a", "x", "c"]);
  assert.deepEqual(lifted[0].rest.map((r) => r.id), ["b"]);
  assert.equal(lastActivity(lifted[0].head), Date.parse("2026-12-10T00:00:00Z"));
});

test("an edge counts only when both its leads are in the list; chains join into one group", () => {
  const leads = [gl("a", "2026-01-01T00:00:00Z"), gl("b", "2026-02-01T00:00:00Z"), gl("c", "2026-03-01T00:00:00Z")];
  const chain: GEdge[] = [{ leadId: "b", mainId: "a", kind: "group" }, { leadId: "c", mainId: "b", kind: "duplicate" }];
  assert.equal(buildGroups(leads, chain).length, 1);
  assert.equal(buildGroups(leads.slice(0, 1), chain).length, 1); // the other leads are not in the list: no group, a plain row
  assert.equal(buildGroups([leads[0], leads[2]], chain).length, 2); // b is missing → a and c stay apart
});

test("filter / search by the group: when ANY lead of a group matches, the whole group is shown; otherwise it is hidden", () => {
  const leads = [gl("a", "2026-01-01T00:00:00Z"), gl("b", "2026-02-01T00:00:00Z"), gl("z", "2026-03-01T00:00:00Z")];
  const edges: GEdge[] = [{ leadId: "b", mainId: "a", kind: "repeat_sale" }];
  const g = buildGroups(leads, edges, new Set(["a"])); // only the OLD lead matched the filter
  assert.deepEqual(g.map((x) => [x.head.id, x.rest.map((r) => r.id)]), [["b", ["a"]]]);
  assert.equal(buildGroups(leads, edges, new Set()).length, 0);
});

test("counters: «+1 пов'язана», «2 повторні звернення», Ukrainian plurals", () => {
  assert.deepEqual(groupLabels(1, 0), ["+1 пов'язана"]);
  assert.deepEqual(groupLabels(2, 1), ["+2 пов'язані", "1 повторне звернення"]);
  assert.deepEqual(groupLabels(5, 2), ["+5 пов'язаних", "2 повторні звернення"]);
  assert.deepEqual(groupLabels(21, 5), ["+21 пов'язана", "5 повторних звернень"]);
  assert.deepEqual(groupLabels(0, 0), []);
});

test("the whole group of a lead is found through chains of relations (for «show the whole group» in the list)", () => {
  const edges: GEdge[] = [
    { leadId: "b", mainId: "a", kind: "repeat_sale" }, { leadId: "c", mainId: "b", kind: "duplicate" }, { leadId: "y", mainId: "x", kind: "group" },
  ];
  assert.deepEqual([...expandIds(["c"], edges)].sort(), ["a", "b", "c"]);
  assert.deepEqual([...expandIds(["x"], edges)].sort(), ["x", "y"]);
  assert.deepEqual([...expandIds(["z"], edges)], ["z"]);
  assert.deepEqual([...expandIds(["a", "y"], edges)].sort(), ["a", "b", "c", "x", "y"]);
});

test("a lead in a relation is named from its own side: the newer one «Повторний продаж» / «Дубль», the older one «Попередня угода» / «Основна угода»", async () => {
  const { relLabel } = await import("@/lib/leadRelations");
  assert.equal(relLabel("repeat_sale", "related"), "Повторний продаж");
  assert.equal(relLabel("repeat_sale", "main"), "Попередня угода");
  assert.equal(relLabel("after_loss", "main"), "Попередня угода");
  assert.equal(relLabel("duplicate", "related"), "Дубль");
  assert.equal(relLabel("duplicate", "main"), "Основна угода");
  assert.equal(relLabel("group", "main"), "Пов'язано");
});
