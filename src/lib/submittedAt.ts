// «Час заявки» (Lead.submittedAt): the moment of the person's FIRST request. Stored in UTC; shown in Kyiv time to the minute.
// createdAt is never touched (it is when the row was made). Repeat inquiries (LeadInquiry) never change it.
import { KYIV_TZ, parseZoned } from "@/lib/tz";
import { LEAD_DATE, LEAD_TIME, kyivDateTime } from "@/lib/leadIntake";

const KYIV_FMT = new Intl.DateTimeFormat("uk-UA", { timeZone: KYIV_TZ, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
/** «14.12.2026, 21:05» in Kyiv time; «—» when empty */
export const fmtSubmitted = (d: string | Date | null | undefined) => (d ? KYIV_FMT.format(new Date(d)) : "—");

/** <input type="datetime-local"> value («YYYY-MM-DDTHH:mm», Kyiv) ↔ Date */
export const toKyivInput = (d: Date) => { const k = kyivDateTime(d); return `${k.date}T${k.time}`; };
export const fromKyivInput = (v: string): Date | null => { const [date, time] = v.split("T"); return date && time ? parseZoned(date, time, KYIV_TZ) : null; };

const cfOf = (customFields: unknown) => (customFields && typeof customFields === "object" ? customFields : {}) as Record<string, unknown>;

/** Source A: what the lead itself holds — lead_date + lead_time (Kyiv), else created_time (ISO, Meta). null when nothing usable. */
export function submittedFromFields(customFields: unknown): Date | null {
  const cf = cfOf(customFields);
  const d = typeof cf[LEAD_DATE] === "string" ? (cf[LEAD_DATE] as string) : "", t = typeof cf[LEAD_TIME] === "string" ? (cf[LEAD_TIME] as string) : "";
  const byKyiv = d && t ? parseZoned(d, t, KYIV_TZ) : null;
  if (byKyiv) return byKyiv;
  const ct = typeof cf.created_time === "string" ? new Date(cf.created_time) : null;
  return ct && !Number.isNaN(ct.getTime()) ? ct : null;
}

// ── backfill (scripts/backfill-submitted-at.ts) ──

export type BRow = { number: number; date: string; time: string };
export type BackfillLead = { id: string; number: number; createdAt: Date; submittedAt: Date | null; customFields: unknown };
export type Conflict =
  | { kind: "not_found"; number: number }
  | { kind: "a_vs_b"; number: number; a: string; b: string; diffMin: number }
  | { kind: "after_created"; number: number; at: string; created: string }
  | { kind: "long_before_created"; number: number; at: string; created: string };
export type Plan = { set: { id: string; number: number; at: Date; from: "A" | "B" }[]; skipFilled: number; noSource: number; conflicts: Conflict[] };

const MIN = 60_000, DAY = 86_400_000;
/**
 * Only leads whose submittedAt is empty; source A first, then B (Kyiv wall time, DST per row).
 * Conflicts: a B row whose lead is not found; A and B differ by more than 5 min; the moment is more than 1 day AFTER createdAt
 * or more than 30 days BEFORE it — such leads are NOT set (left for a human).
 */
export function planBackfill(leads: BackfillLead[], b: BRow[]): Plan {
  const byNumber = new Map(leads.map((l) => [l.number, l]));
  const bBy = new Map<number, Date>();
  const plan: Plan = { set: [], skipFilled: 0, noSource: 0, conflicts: [] };
  for (const r of b) {
    const at = parseZoned(r.date, r.time, KYIV_TZ);
    if (!byNumber.has(r.number)) { plan.conflicts.push({ kind: "not_found", number: r.number }); continue; }
    if (at) bBy.set(r.number, at);
  }
  const iso = (d: Date) => d.toISOString();
  for (const l of leads) {
    if (l.submittedAt) { plan.skipFilled++; continue; }
    const a = submittedFromFields(l.customFields), bb = bBy.get(l.number) ?? null;
    if (a && bb && Math.abs(a.getTime() - bb.getTime()) > 5 * MIN) {
      plan.conflicts.push({ kind: "a_vs_b", number: l.number, a: iso(a), b: iso(bb), diffMin: Math.round(Math.abs(a.getTime() - bb.getTime()) / MIN) });
      continue;
    }
    const at = a ?? bb;
    if (!at) { plan.noSource++; continue; }
    const created = new Date(l.createdAt);
    if (at.getTime() - created.getTime() > DAY) { plan.conflicts.push({ kind: "after_created", number: l.number, at: iso(at), created: iso(created) }); continue; }
    if (created.getTime() - at.getTime() > 30 * DAY) { plan.conflicts.push({ kind: "long_before_created", number: l.number, at: iso(at), created: iso(created) }); continue; }
    plan.set.push({ id: l.id, number: l.number, at, from: a ? "A" : "B" });
  }
  return plan;
}

/** CSV of source B («id CRM,дата,час,…»): only the lead number, date and time are taken. */
export function parseBCsv(text: string): BRow[] {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim());
  const head = lines.shift()?.split(",").map((h) => h.trim().toLowerCase()) ?? [];
  const iId = head.indexOf("id crm"), iD = head.indexOf("дата"), iT = head.indexOf("час");
  if (iId < 0 || iD < 0 || iT < 0) throw new Error("expected columns: id CRM, дата, час");
  return lines.map((l) => l.split(",")).filter((c) => /^\d+$/.test(c[iId]?.trim() ?? ""))
    .map((c) => ({ number: Number(c[iId].trim()), date: c[iD].trim(), time: c[iT].trim() }));
}

// ── «Час заявки» as THE time of a lead (list, kanban, card, bell, export): submittedAt; without it — createdAt, marked ──
const SHORT_FMT = new Intl.DateTimeFormat("uk-UA", { timeZone: KYIV_TZ, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
const YEAR_FMT = new Intl.DateTimeFormat("uk-UA", { timeZone: KYIV_TZ, year: "numeric" });
export type LeadTime = { at: Date; fromCreated: boolean };
/** the lead's request moment: submittedAt, else createdAt (fromCreated = true — shown with a mark) */
export function leadTime(l: { submittedAt?: string | Date | null; createdAt: string | Date }): LeadTime {
  const s = l.submittedAt ? new Date(l.submittedAt) : null;
  return s && !Number.isNaN(s.getTime()) ? { at: s, fromCreated: false } : { at: new Date(l.createdAt), fromCreated: true };
}
/** «19.11 16:01» in Kyiv; the year is added when it is not the current one («19.11.2025 16:01») */
export function fmtShort(d: Date, now = new Date()): string {
  const base = SHORT_FMT.format(d).replace(",", "");
  if (YEAR_FMT.format(d) === YEAR_FMT.format(now)) return base;
  const [dm, hm] = base.split(" ");
  return `${dm}.${YEAR_FMT.format(d)} ${hm}`;
}
/** what the leads list / kanban / bell show; `mark` — «створено» when the request time is unknown */
export function leadTimeLabel(l: { submittedAt?: string | Date | null; createdAt: string | Date }, now = new Date()): { text: string; mark: string; title: string } {
  const t = leadTime(l);
  return t.fromCreated
    ? { text: fmtShort(t.at, now), mark: "створено", title: `Час заявки невідомий — показано, коли лід створено в CRM (${fmtSubmitted(t.at)}, Київ)` }
    : { text: fmtShort(t.at, now), mark: "", title: `Час заявки ${fmtSubmitted(t.at)} (Київ)` };
}
