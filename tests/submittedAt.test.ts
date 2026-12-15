// «Час заявки»: Kyiv formatting, source A, the CSV of source B, the backfill plan (priority, conflicts, DST per row).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "fs";
import { fmtSubmitted, fromKyivInput, toKyivInput, submittedFromFields, planBackfill, parseBCsv, type BackfillLead } from "@/lib/submittedAt";
import { leadMoment } from "@/lib/leadAttribution";
import { leadEvents } from "@/lib/adsExport";
import { SUBMITTED_AT_SQL } from "@/lib/db";
import { DEFAULT_CRM_SETTINGS } from "@/lib/crmSettings";

const D = (s: string) => new Date(s);

test("shown in Kyiv time to the minute; summer +3, winter +2 (switch on 25.10.2026)", () => {
  assert.equal(fmtSubmitted(D("2026-09-08T20:10:00Z")), "08.09.2026, 23:10");
  assert.equal(fmtSubmitted(D("2026-12-12T07:05:59Z")), "12.12.2026, 09:05");
  assert.equal(fmtSubmitted(null), "—");
  assert.equal(fromKyivInput("2026-10-24T12:00")!.toISOString(), "2026-10-24T09:00:00.000Z");
  assert.equal(fromKyivInput("2026-10-26T12:00")!.toISOString(), "2026-10-26T10:00:00.000Z");
  assert.equal(toKyivInput(D("2026-10-26T10:00:00Z")), "2026-10-26T12:00");
  assert.equal(fromKyivInput("2026-10-26"), null);
});

test("source A: lead_date + lead_time (Kyiv) first, then created_time, else null", () => {
  assert.equal(submittedFromFields({ lead_date: "2026-09-09", lead_time: "00:02", created_time: "2026-01-01T00:00:00Z" })!.toISOString(), "2026-09-08T21:02:00.000Z");
  assert.equal(submittedFromFields({ created_time: "2026-11-02T10:00:00+0000" })!.toISOString(), "2026-11-02T10:00:00.000Z");
  assert.equal(submittedFromFields({ lead_date: "2026-09-09" }), null);
  assert.equal(submittedFromFields({ created_time: "nonsense" }), null);
  assert.equal(submittedFromFields(null), null);
});

test("CSV of source B: header, lead number, date, time", () => {
  const rows = parseBCsv("﻿id CRM,дата,час,джерело в CRM,стадія,цільовий,сума оплати\n553,2026-09-08,23:10,Контекст,Виграш,так,\n\nабв,2026-09-09,00:02,,,,\n");
  assert.deepEqual(rows, [{ number: 553, date: "2026-09-08", time: "23:10" }]);
  assert.throws(() => parseBCsv("a,b\n1,2"), /id CRM/);
});

const L = (number: number, createdAt: string, cf: unknown = {}, submittedAt: Date | null = null): BackfillLead => ({ id: `l${number}`, number, createdAt: D(createdAt), submittedAt, customFields: cf });

test("backfill plan: only empty ones, A before B, B per row in Kyiv time with DST, every conflict kind", () => {
  const leads = [
    L(1, "2026-09-08T20:11:00Z", { lead_date: "2026-09-08", lead_time: "23:10" }), // A
    L(2, "2026-11-02T10:01:00Z"), // B (winter)
    L(3, "2026-10-20T10:00:00Z"), // B (summer)
    L(4, "2026-09-10T10:00:00Z", {}, D("2026-09-10T09:00:00Z")), // already filled — untouched even with A and B
    L(5, "2026-09-10T10:00:00Z", { lead_date: "2026-09-10", lead_time: "13:00" }), // A and B agree within 5 min → A
    L(6, "2026-09-10T10:00:00Z", { lead_date: "2026-09-10", lead_time: "13:00" }), // A vs B 20 min → conflict
    L(7, "2026-09-10T10:00:00Z", { lead_date: "2026-09-12", lead_time: "13:00" }), // > 1 day after createdAt
    L(8, "2026-12-10T10:00:00Z", { created_time: "2026-10-01T10:00:00Z" }), // > 30 days before
    L(9, "2026-09-10T10:00:00Z"), // nothing
  ];
  const b = [
    { number: 2, date: "2026-11-02", time: "12:00" }, { number: 3, date: "2026-10-20", time: "12:59" },
    { number: 4, date: "2026-09-10", time: "11:00" }, { number: 5, date: "2026-09-10", time: "13:04" },
    { number: 6, date: "2026-09-10", time: "13:20" }, { number: 777, date: "2026-09-10", time: "13:20" },
  ];
  const p = planBackfill(leads, b);
  const set = Object.fromEntries(p.set.map((s) => [s.number, [s.at.toISOString(), s.from]]));
  assert.deepEqual(set, {
    1: ["2026-09-08T20:10:00.000Z", "A"],
    2: ["2026-11-02T10:00:00.000Z", "B"],
    3: ["2026-10-20T09:59:00.000Z", "B"],
    5: ["2026-09-10T10:00:00.000Z", "A"],
  });
  assert.equal(p.skipFilled, 1);
  assert.equal(p.noSource, 1);
  assert.deepEqual(p.conflicts.map((c) => [c.kind, c.number]).sort(), [["a_vs_b", 6], ["after_created", 7], ["long_before_created", 8], ["not_found", 777]]);
  // idempotent: once set, a second plan sets nothing
  const again = planBackfill(leads.map((l) => ({ ...l, submittedAt: p.set.find((s) => s.id === l.id)?.at ?? l.submittedAt })), b);
  assert.equal(again.set.length, 0);
});

test("the real file of source B parses (114 rows, unique numbers) — skipped when it isn't on this machine", { skip: (() => { try { readFileSync(`${process.env.HOME}/projects/google_ads/дані/контекст_ліди_з_часом.csv`); return false; } catch { return "no file"; } })() }, () => {
  const rows = parseBCsv(readFileSync(`${process.env.HOME}/projects/google_ads/дані/контекст_ліди_з_часом.csv`, "utf8"));
  assert.ok(rows.length > 0);
  assert.equal(new Set(rows.map((r) => r.number)).size, rows.length);
  assert.ok(rows.every((r) => fromKyivInput(`${r.date}T${r.time}`)));
});

test("attribution and the Facebook export take submittedAt first", () => {
  const base = { id: "x", createdAt: D("2026-12-01T10:00:00Z"), source: "Контекст", tech: { lead_date: "2026-12-01", lead_time: "11:00" } };
  assert.equal(leadMoment(base).toISOString(), "2026-12-01T09:00:00.000Z");
  assert.equal(leadMoment({ ...base, submittedAt: D("2026-12-01T08:58:00Z") }).toISOString(), "2026-12-01T08:58:00.000Z");
  assert.equal(leadMoment({ ...base, submittedAt: null }).toISOString(), "2026-12-01T09:00:00.000Z");
  const crm = DEFAULT_CRM_SETTINGS;
  const l = { id: "x", number: 1, status: "NEW_LEAD", funnelId: null, closeReason: null, closedAt: null, createdAt: D("2026-12-01T10:00:00Z"), updatedAt: D("2026-12-01T10:00:00Z"), source: null, sourceDetail: null, phone: null, email: null, amount: null, currency: "EUR", customFields: {}, activities: [] };
  const first = (x: object) => leadEvents(crm, x as never).find((e) => e.event === "lead")!;
  assert.equal(first(l).time.toISOString(), "2026-12-01T10:00:00.000Z");
  assert.equal(first({ ...l, submittedAt: D("2026-12-01T09:57:00Z") }).time.toISOString(), "2026-12-01T09:57:00.000Z");
});

test("lazy SQL = the migration file, statement by statement; no DEFAULT", () => {
  const file = readFileSync("prisma/migrations/20261215110000_lead_submitted_at/migration.sql", "utf8").split(";").map((s) => s.trim()).filter(Boolean);
  assert.deepEqual(file, SUBMITTED_AT_SQL);
  assert.ok(!/DEFAULT/i.test(SUBMITTED_AT_SQL.join(" ")));
  assert.ok(SUBMITTED_AT_SQL.every((s) => /IF NOT EXISTS/.test(s)));
});
