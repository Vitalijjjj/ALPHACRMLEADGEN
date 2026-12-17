// Block 11 (night 17.12): the owner bot — pure parts: owner time zone, what is due at a tick, quiet hours, the call queue, texts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { zoned, zonedToUtc, addWorkdays, inQuiet, timeBoth } from "@/lib/ownerTime";
import { callQueue, queueStageIndex, stalePrepayments, type QueueLead } from "@/lib/callQueue";
import { normalizeOwnerBot, dueAt, newLeadMsg, meetingMsg, clientMsg, planMsg, parseCallback, clientLang, gcalLink, icsText, type Meeting } from "@/lib/ownerBot";

const S = normalizeOwnerBot({});
const on = { ...S, enabled: true };

test("defaults: owner chat 717526393, Europe/Warsaw, day starts 12:00, bot off, quiet 21–09", () => {
  assert.deepEqual([S.chatId, S.tz, S.workdayStart, S.enabled, S.quietFrom, S.quietTo, S.prepaymentDays], ["717526393", "Europe/Warsaw", "12:00", false, "21:00", "09:00", 3]);
  assert.equal(normalizeOwnerBot({ tz: "Mars/Base" }).tz, "Europe/Warsaw");
  assert.deepEqual(S.push.days, { PROPOSAL: 2, PRE_AGREED: 2, INVOICE: 2, MEETING_DONE: 2 });
});

test("owner time: UTC ↔ Warsaw wall time (winter / summer), Kyiv shown next to it, working days", () => {
  assert.equal(zonedToUtc("2026-12-18", "12:00", "Europe/Warsaw").toISOString(), "2026-12-18T11:00:00.000Z");
  assert.equal(zonedToUtc("2026-07-01", "12:00", "Europe/Warsaw").toISOString(), "2026-07-01T10:00:00.000Z");
  assert.equal(zoned(new Date("2026-12-18T11:00:00Z"), "Europe/Warsaw").time, "12:00");
  assert.equal(timeBoth(new Date("2026-12-18T11:00:00Z"), "Europe/Warsaw"), "12:00 (Київ 13:00)");
  assert.equal(addWorkdays("2026-12-18", 2), "2026-12-22"); // Fri + 2 working days = Tue
  assert.ok(inQuiet(new Date("2026-12-18T21:30:00Z"), "Europe/Warsaw")); // 22:30 Warsaw
  assert.ok(!inQuiet(new Date("2026-12-18T10:00:00Z"), "Europe/Warsaw"));
});

const meet = (at: string, phone: string | null = "+380990000001"): Meeting => ({ leadId: "L1", number: 7, name: "Тест", phone, at: new Date(at), lang: "uk" });

test("meeting reminders: 2 h, 1 h, 30, 10 min, at start; a late tick within 15 min still sends; «Закинь клієнту» 3–2 h before", () => {
  const m = meet("2026-12-18T14:00:00Z"); // 15:00 Warsaw
  const at = (iso: string) => dueAt(new Date(iso), on, [m], []).filter((d) => d.kind !== "plan").map((d) => d.kind === "meeting" ? `m${d.offset}` : d.kind);
  assert.deepEqual(at("2026-12-18T12:00:00Z"), ["m120"]);
  assert.deepEqual(at("2026-12-18T12:05:00Z"), ["m120"]); // late tick
  assert.deepEqual(at("2026-12-18T12:20:00Z"), []); // between windows
  assert.deepEqual(at("2026-12-18T13:00:00Z"), ["m60"]);
  assert.deepEqual(at("2026-12-18T13:30:00Z"), ["m30"]);
  assert.deepEqual(at("2026-12-18T13:50:00Z"), ["m10"]);
  assert.deepEqual(at("2026-12-18T14:00:00Z"), ["m0"]);
  assert.deepEqual(at("2026-12-18T11:30:00Z"), ["client"]);
  assert.deepEqual(dueAt(new Date("2026-12-18T11:30:00Z"), on, [meet("2026-12-18T14:00:00Z", null)], []).filter((d) => d.kind === "client"), []); // no phone → no nudge
});

test("quiet hours 21–09: nothing, except reminders of meetings that start in the quiet hours", () => {
  const early = meet("2026-12-18T08:30:00Z"); // 09:30 Warsaw: its 2 h reminder (07:30) is quiet → skipped
  assert.deepEqual(dueAt(new Date("2026-12-18T06:30:00Z"), on, [early], []), []);
  const late = meet("2026-12-18T20:30:00Z"); // 21:30 Warsaw: starts in quiet hours → its reminders go
  assert.deepEqual(dueAt(new Date("2026-12-18T20:20:00Z"), on, [late], []).map((d) => d.kind), ["meeting"]);
  const task = { id: "T", title: "Звіт", deadline: new Date("2026-12-18T21:00:00Z"), leadId: null, leadNumber: null, leadName: null };
  assert.deepEqual(dueAt(new Date("2026-12-18T20:35:00Z"), on, [], [task]), []); // 21:35 Warsaw: a task reminder waits
});

test("tasks: on the day at the workday start, and 30 min before a timed one; morning plan Mon–Fri 30 min before the day", () => {
  const t = { id: "T", title: "Подзвонити", deadline: new Date("2026-12-18T15:00:00Z"), leadId: "L", leadNumber: 7, leadName: "Тест" };
  const k = (iso: string) => dueAt(new Date(iso), on, [], [t]).map((d) => d.kind);
  assert.deepEqual(k("2026-12-18T10:30:00Z"), ["plan"]); // 11:30 Warsaw, Friday
  assert.deepEqual(k("2026-12-18T11:00:00Z"), ["task-am", "plan"]);
  assert.deepEqual(k("2026-12-18T14:30:00Z"), ["task-30"]);
  assert.deepEqual(dueAt(new Date("2026-12-19T10:30:00Z"), on, [], []).map((d) => d.kind), []); // Saturday: no plan
});

const L = (o: Partial<QueueLead> & { id: string; status: string }): QueueLead => ({ number: Number(o.id.replace(/\D/g, "")) || 1, name: o.id, phone: null, stageLabel: o.status, stageKind: "active", calendarAt: null, pushAt: null, lastActionAt: null, createdAt: new Date("2026-12-10T10:00:00Z"), ...o });

test("call queue order (owner 17.12): agreed time → Новий → Кваліфікація → Інвойс → Попередньо погоджено → Зустріч проведена → КП → Зустріч призначена → Цільовий лід → rest", () => {
  const now = new Date("2026-12-18T11:00:00Z");
  const leads = [
    L({ id: "r1", status: "MISSED_CALL" }), L({ id: "q9", status: "QUALIFIED" }), L({ id: "s8", status: "SCHEDULED_PROPOSAL" }), L({ id: "p7", status: "PROPOSAL" }),
    L({ id: "md6", status: "MEETING_DONE" }), L({ id: "pa5", status: "PRE_AGREED" }), L({ id: "i4", status: "INVOICE" }), L({ id: "k3", status: "QUALIFICATION" }), L({ id: "n2", status: "NEW_LEAD" }),
    L({ id: "a1", status: "PROPOSAL", calendarAt: new Date("2026-12-18T15:00:00Z") }), L({ id: "pp", status: "PREPAYMENT", lastActionAt: new Date("2026-12-10T10:00:00Z") }),
    L({ id: "w", status: "WON", stageKind: "win" }),
  ];
  assert.deepEqual(callQueue(leads, now, "Europe/Warsaw").map((e) => e.id), ["a1", "n2", "k3", "i4", "pa5", "md6", "p7", "s8", "q9", "r1"]);
  assert.deepEqual(stalePrepayments(leads, now, 3).map((e) => e.id), ["pp"]);
  assert.deepEqual(callQueue(leads, now, "Europe/Warsaw", new Set(["a1", "n2"])).map((e) => e.id).slice(0, 2), ["k3", "i4"]);
  // «Цільовий лід» and «Кваліфікація» are different stages; a custom funnel is matched by the exact stage name
  assert.equal(queueStageIndex("QUALIFIED"), 7);
  assert.equal(queueStageIndex("QUALIFICATION"), 1);
  assert.equal(queueStageIndex("stg_custom_1", "Цільовий лід"), 7);
  assert.equal(queueStageIndex("stg_custom_2", "Щось інше"), -1);
});

test("texts: new lead with a copyable phone and a link; repeat request; meeting start buttons; «Закинь клієнту» in Kyiv time", () => {
  const n = newLeadMsg("https://crm.example.com", { number: 12, name: "Іра <b>", phone: "+380990000001", from: "Контекст · Search" });
  assert.match(n.text, /Новий лід #12/); assert.match(n.text, /<code>\+380990000001<\/code>/); assert.match(n.text, /Іра &lt;b&gt;/);
  assert.equal(n.buttons[0][0].url, "https://crm.example.com/leads/12");
  assert.match(newLeadMsg("", { number: 13, name: "", phone: null, from: "Сайт" }, 12).text, /Повторна заявка до ліда #12/);
  const m = meet("2026-12-18T14:00:00Z");
  const start = meetingMsg("", on, { key: "k", kind: "meeting", offset: 0, m }, "");
  assert.deepEqual(start.buttons.flat().map((b) => b.text), ["Я на зустрічі", "Провів", "Перенести", "Не відбулась"]);
  const two = meetingMsg("", on, { key: "k", kind: "meeting", offset: 120, m }, "https://x/ics");
  assert.deepEqual(two.buttons.flat().map((b) => b.text), ["Памʼятаю", "Додати в календар", ".ics"]);
  assert.match(clientMsg("", on, m).text, /нашу зустріч сьогодні о 16:00/); // 14:00Z = 16:00 Kyiv
  assert.equal(clientLang({ lang: "ru" }, on), "ru");
  assert.equal(clientLang({}, on), "uk");
  assert.match(gcalLink("Зустріч", new Date("2026-12-18T14:00:00Z")), /dates=20261218T140000Z\/20261218T150000Z/);
  assert.match(icsText("u", "Зустріч, #7", new Date("2026-12-18T14:00:00Z")), /DTSTART:20261218T140000Z[\s\S]*SUMMARY:Зустріч\\, #7/);
});

test("plan text: meetings, tasks, queue with templates, stale prepayment line; callbacks parse", () => {
  const p = planMsg("", on, "2026-12-18", { meetings: [meet("2026-12-18T14:00:00Z")], tasks: [], queue: callQueue([L({ id: "n2", status: "NEW_LEAD", phone: "+380990000002" })], new Date("2026-12-18T11:00:00Z"), on.tz), prepay: [{ number: 5, name: "x", idleDays: 6 }] });
  assert.match(p.text, /План на 18\.12/); assert.match(p.text, /15:00 \(Київ 16:00\) — #7/); assert.match(p.text, /<code>\+380990000002<\/code>/);
  assert.match(p.text, /Познайомитись/); assert.match(p.text, /понад 3 дн: #5 \(6 дн\)/);
  assert.deepEqual(parseCallback("md:clx123abc"), { op: "md", id: "clx123abc" });
  assert.equal(parseCallback("md:../x"), null);
  assert.equal(parseCallback(undefined), null);
});
