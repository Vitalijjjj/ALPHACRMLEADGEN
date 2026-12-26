// «Аналітика»: воронка, гроші, КП, швидкість, CSV — чисті функції на вигаданих даних.
import { test } from "node:test";
import assert from "node:assert/strict";
import { conversions, filterLeads, funnel, kpStats, money, sourceGroup, speed, toCsv, type ALead } from "@/lib/analytics";

const L = (id: string, createdAt: string, src: ALead["src"], o: Partial<ALead> = {}): ALead => ({
  id, createdAt, src, qAt: null, pAt: null, aAt: null, iAt: null, paidAt: null, contactAt: null, contactBy: null, contactVia: null, ...o,
});

const leads: ALead[] = [
  L("a", "2026-11-03T10:00:00Z", "Контекст", { qAt: "2026-11-03T12:00:00Z", pAt: "2026-11-05T10:00:00Z", paidAt: "2026-11-20T10:00:00Z", contactAt: "2026-11-03T10:10:00Z", contactBy: "u1", contactVia: "call" }),
  L("b", "2026-11-10T10:00:00Z", "Контекст", { qAt: "2026-11-10T12:00:00Z", contactAt: "2026-11-10T11:30:00Z", contactBy: "u2", contactVia: "message" }),
  L("c", "2026-11-12T10:00:00Z", "Таргет", { iAt: "2026-11-15T10:00:00Z", contactAt: "2026-11-12T10:05:00Z", contactBy: "u1", contactVia: "call" }), // jumped to «Інвойс»
  L("d", "2026-12-01T10:00:00Z", "Контекст"),
  L("e", "2026-12-02T10:00:00Z", "Органіка", { aAt: "2026-12-03T10:00:00Z" }),
  L("old", "2026-10-01T10:00:00Z", "Таргет", { paidAt: "2026-11-05T10:00:00Z" }),
];
const F = { from: "2026-11-01", to: "2026-12-31" };

test("sourceGroup: канал → джерело звіту, далі «Джерело», інакше «Прямий» / «Інше»", () => {
  assert.equal(sourceGroup("Google Ads", null), "Контекст");
  assert.equal(sourceGroup("Meta (Таргет)", "Контекст"), "Таргет", "computed channel wins");
  assert.equal(sourceGroup("Органіка / реферал", null), "Органіка");
  assert.equal(sourceGroup("Прямий / невідомо", null), "Прямий");
  assert.equal(sourceGroup(null, "Сайт"), "Контекст");
  assert.equal(sourceGroup(null, "Таргет"), "Таргет");
  assert.equal(sourceGroup(null, null), "Прямий");
  assert.equal(sourceGroup("Партнерка", "Партнерка"), "Інше");
});

test("воронка: когорта місяця, стрибок через стадії рахує проміжні кроки, конверсії від попереднього кроку", () => {
  const ls = filterLeads(leads, F);
  assert.equal(ls.length, 5, "the October lead is not in the period");
  const rows = funnel(ls);
  const get = (m: string, s: string) => rows.find((r) => r.month === m && r.src === s)!.c;
  assert.deepEqual(get("2026-11", "Усі"), { leads: 3, qualified: 3, kp: 2, agreed: 2, invoice: 2, paid: 1 });
  assert.deepEqual(get("2026-11", "Таргет"), { leads: 1, qualified: 1, kp: 1, agreed: 1, invoice: 1, paid: 0 }, "a jump to «Інвойс» passes КП / погоджено");
  assert.deepEqual(get("Разом", "Усі"), { leads: 5, qualified: 4, kp: 3, agreed: 3, invoice: 2, paid: 1 });
  assert.equal(rows[rows.length - 1].month, "Разом", "the total row comes last");
  assert.deepEqual(rows.filter((r) => r.month === "2026-11").map((r) => r.src), ["Контекст", "Таргет", "Усі"]);
  const conv = conversions(get("2026-11", "Контекст"));
  assert.deepEqual(conv.map((c) => c.v), [1, 0.5, 1, 1, 1]);
  assert.equal(conversions({ leads: 0, qualified: 0, kp: 0, agreed: 0, invoice: 0, paid: 0 })[0].v, null, "no division by zero");
});

test("фільтри: джерело і менеджер («—» — ще не звʼязались)", () => {
  assert.deepEqual(filterLeads(leads, { ...F, source: "Контекст" }).map((l) => l.id), ["a", "b", "d"]);
  assert.deepEqual(filterLeads(leads, { ...F, manager: "u1" }).map((l) => l.id), ["a", "c"]);
  assert.deepEqual(filterLeads(leads, { ...F, manager: "—" }).map((l) => l.id), ["d", "e"]);
  assert.deepEqual(filterLeads(leads, { from: "2026-12-01", to: "2026-12-01" }).map((l) => l.id), ["d"], "to is inclusive");
});

test("гроші: витрати Google періоду / ліди, кваліфіковані, продажі Контексту; виручка за датою оплати, ліди з будь-якого місяця", () => {
  const ls = filterLeads(leads, F);
  const spend = [{ date: "2026-11-01", uah: 3000 }, { date: "2026-12-15", uah: 3000 }, { date: "2026-10-31", uah: 9999 }];
  const pays = [{ leadId: "a", date: "2026-11-20", uah: 10000 }, { leadId: "old", date: "2026-11-05", uah: 5000 }, { leadId: "a", date: "2027-01-02", uah: 777 }];
  const m = money(ls, leads, spend, pays, F);
  assert.equal(m.spendUah, 6000, "October spend is outside");
  assert.deepEqual(m.ctx, { leads: 3, qualified: 2, paid: 1, perLead: 2000, perQualified: 3000, perSale: 6000 });
  assert.deepEqual(m.revenue, [{ src: "Контекст", uah: 10000, payments: 1 }, { src: "Таргет", uah: 5000, payments: 1 }], "an older lead's payment of the period counts; next year's does not");
  assert.equal(m.revenueTotal, 15000);
  assert.equal(money(ls, leads, spend, pays, { ...F, source: "Контекст" }).revenueTotal, 10000, "source filter applies to revenue");
  assert.equal(money([], [], [], [], F).ctx.perLead, null, "no spend → no price");
});

test("КП: відкриття, глибина, ціна, КП → оплата, де зупиняються", () => {
  const ls = filterLeads(leads, F);
  const deck = ["cover", "idea", "structure", "cases", "price", "payment", "start"];
  const pages = [{ leadId: "a", publishedAt: "2026-11-05T10:00:00Z", slides: deck }, { leadId: "b", publishedAt: "2026-11-11T10:00:00Z", slides: deck }, { leadId: "c", publishedAt: null, slides: [] }];
  const ev = (leadId: string, sid: string, kind: string, slide: number | null, key: string | null, at: string) => ({ leadId, sid, kind, slide, key, at });
  const events = [
    ev("a", "s1", "open", null, null, "2026-11-05T11:00:00Z"),
    ...deck.map((k, i) => ev("a", "s1", "slide", i + 1, k, `2026-11-05T11:0${i + 1}:00Z`)), // whole deck
    ev("b", "s2", "open", null, null, "2026-11-12T11:00:00Z"),
    ev("b", "s2", "slide", 1, "cover", "2026-11-12T11:01:00Z"), ev("b", "s2", "slide", 2, "idea", "2026-11-12T11:02:00Z"), ev("b", "s2", "slide", 3, "structure", "2026-11-12T11:03:00Z"),
    ev("b", "s3", "open", null, null, "2026-11-13T11:00:00Z"),
    ev("b", "s3", "slide", 4, "cases", "2026-11-13T11:01:00Z"), ev("b", "s3", "slide", 5, "price", "2026-11-13T11:02:00Z"),
  ];
  const k = kpStats(ls, pages, events);
  assert.equal(k.published, 2, "an unpublished КП does not count");
  assert.equal(k.opened, 2);
  assert.equal(k.sessions, 3);
  assert.ok(Math.abs(k.avgDepth! - (1 + 3 / 7 + 5 / 7) / 3) < 1e-9);
  assert.ok(Math.abs(k.priceShare! - 2 / 3) < 1e-9);
  assert.equal(k.paid, 1); assert.equal(k.kpToPaid, 0.5);
  assert.deepEqual(k.stops, [{ key: "price", n: 1 }, { key: "structure", n: 1 }]);
  assert.equal(kpStats([], pages, events).published, 0, "КП of leads outside the filter do not count");
});

test("швидкість реакції: медіана, частка ≤15 хв / ≤1 год від усіх лідів, за менеджером і джерелом", () => {
  const ls = filterLeads(leads, F);
  const rows = speed(ls, { u1: "Аліна", u2: "Віталій" });
  const r = (by: string) => rows.find((x) => x.by === by)!;
  assert.deepEqual(r("Аліна"), { by: "Аліна", kind: "manager", leads: 2, contacted: 2, medianMin: 7.5, in15: 1, in60: 1 });
  assert.deepEqual(r("Віталій"), { by: "Віталій", kind: "manager", leads: 1, contacted: 1, medianMin: 90, in15: 0, in60: 0 });
  assert.equal(r("Ще не звʼязались").contacted, 0);
  assert.equal(r("Ще не звʼязались").medianMin, null);
  const ctx = rows.find((x) => x.kind === "source" && x.by === "Контекст")!;
  assert.deepEqual([ctx.leads, ctx.contacted, ctx.medianMin], [3, 2, 50]);
  assert.ok(Math.abs(ctx.in15! - 1 / 3) < 1e-9, "share of ALL leads of the source");
  const neg = speed([L("x", "2026-11-01T10:00:00Z", "Прямий", { contactAt: "2026-11-01T09:00:00Z", contactBy: "u1" })]);
  assert.equal(neg[0].medianMin, 0, "a contact before the lead was created counts as 0");
});

test("CSV: BOM, «;», відсотки, без формул Excel", () => {
  const ls = filterLeads(leads, F);
  const csv = toCsv(funnel(ls), money(ls, leads, [], [], F), kpStats(ls, [], []), speed(ls, { u1: "=HYPERLINK(\"x\")" }));
  assert.ok(csv.startsWith("\uFEFFВоронка"));
  assert.match(csv, /\r\n2026-11;Контекст;2;2;1;1;1;1;100;50;100;100;100;50\r\n/);
  assert.match(csv, /\r\n"'=HYPERLINK\(""x""\)";менеджер;/, "a formula-looking name is neutralised and quoted");
  assert.doesNotMatch(csv, /\r\n=/);
});
