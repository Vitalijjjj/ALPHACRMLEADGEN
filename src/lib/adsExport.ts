// «CRM → Facebook»: lead events → rows of the Google Sheet the owner uploads to Facebook (offline conversions).
// Pure helpers (no DB): sheet layout, hashing, phone normalisation, which events a lead has. See docs/ads-feed.md.
import { createHash } from "node:crypto";
import { milestones } from "@/lib/leadMilestones";
import { resolveStage, type CrmSettings } from "@/lib/crmSettings";
import { leadAdKeys } from "@/lib/adsFeed";
import type { StageLog } from "@/lib/stageFlow";

export const EXPORT_SHEET = "CRM → Facebook";
export const EXPORT_COLUMNS = [
  "event_time", "event", "lead_number", "source", "campaign", "ad_id",
  "phone_sha256", "email_sha256", "value", "currency", "status",
] as const;
export const EXPORT_EVENTS = ["lead", "qualified", "sale", "lost_not_target"] as const;
export type ExportEvent = (typeof EXPORT_EVENTS)[number];
export const EXPORT_DAYS = 90; // events older than this are never exported

export interface ExportState {
  at: string;            // ISO, when the export ran
  ok: boolean;
  appended: number;      // rows appended by that run
  byEvent: Partial<Record<ExportEvent, number>>;
  total: number;         // events exported so far (all runs)
  error?: string;
}

export const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

/**
 * Phone → digits with the country code (Facebook format), or null.
 * «+38 (067) 123-45-67» → 380671234567; Ukrainian numbers without the code get it: 0671234567 → 380671234567,
 * 671234567 → 380671234567, 80671234567 → 380671234567. Other numbers — digits as written (they carry their code).
 * Several numbers in one field — the first one.
 */
export function normPhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const first = raw.split(/[,;/\n]|\s{2,}/).map((s) => s.trim()).find((s) => /\d/.test(s)) ?? "";
  let d = first.replace(/^\s*00/, "").replace(/\D/g, "");
  if (d.length === 10 && d.startsWith("0")) d = `38${d}`;
  else if (d.length === 9 && !d.startsWith("0")) d = `380${d}`;
  else if (d.length === 11 && d.startsWith("80")) d = `3${d}`;
  return d.length >= 8 && d.length <= 15 ? d : null;
}

export function normEmail(raw: string | null | undefined): string | null {
  const e = (raw ?? "").trim().toLowerCase();
  return e.includes("@") ? e : null;
}

export const phoneHash = (raw: string | null | undefined) => { const p = normPhone(raw); return p ? sha256(p) : ""; };
export const emailHash = (raw: string | null | undefined) => { const e = normEmail(raw); return e ? sha256(e) : ""; };

export interface ExportLead {
  id: string;
  number: number;
  status: string;
  funnelId: string | null;
  closeReason: string | null;
  closedAt: Date | null;
  createdAt: Date;
  /** «Час заявки» — the moment of the request; the «lead» event uses it when set */
  submittedAt?: Date | null;
  updatedAt: Date;
  source: string | null;
  sourceDetail: string | null;
  phone: string | null;
  email: string | null;
  amount: number | null;
  currency: string;
  customFields: unknown;
  activities: StageLog[];
}

export interface LeadEvent { leadId: string; event: ExportEvent; time: Date }

export const isNotTarget = (l: { status: string; closeReason: string | null }) => l.status === "NOT_TARGET" || l.closeReason === "NOT_TARGET";

/**
 * Events a lead of the «Продажі» funnel has had so far (each at most once):
 *  lead            — the request («Час заявки» submittedAt, else createdAt);
 *  qualified       — first reached a working stage after «Новий лід» (Кваліфікація … Передоплата, or Виграш; НДЗ doesn't count),
 *                    i.e. became «цільовий» as on the dashboard; not for leads that are now lost as «не ЦА»;
 *  sale            — won (closedAt), only with an amount;
 *  lost_not_target — lost with the reason «не ЦА» (closedAt).
 */
export function leadEvents(crm: CrmSettings, l: ExportLead): LeadEvent[] {
  const out: LeadEvent[] = [{ leadId: l.id, event: "lead", time: l.submittedAt ?? l.createdAt }];
  const at = (d: Date) => (d < l.createdAt ? l.createdAt : d); // never before the lead itself
  const m = milestones(crm, l);
  const notTarget = m.kind === "loss" && isNotTarget(l);
  if (m.tAt && !notTarget) out.push({ leadId: l.id, event: "qualified", time: at(m.tAt) });
  // no amount → no sale yet (Facebook wants value for Purchase); exported once the amount is filled in
  if (m.kind === "win" && m.wAt && l.amount != null && l.amount > 0) out.push({ leadId: l.id, event: "sale", time: at(m.wAt) });
  if (notTarget) out.push({ leadId: l.id, event: "lost_not_target", time: at(l.closedAt ?? l.updatedAt) });
  return out;
}

const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");

/** One sheet row (order = EXPORT_COLUMNS). No open phone / email / name ever goes into it. */
export function eventRow(crm: CrmSettings, l: ExportLead, e: LeadEvent): (string | number)[] {
  const sale = e.event === "sale";
  const value = sale && l.amount != null && l.amount > 0 ? Math.round(l.amount * 100) / 100 : "";
  return [
    iso(e.time), e.event, l.number, l.source ?? "", l.sourceDetail?.trim() ?? "", leadAdKeys(l.customFields).adId ?? "",
    phoneHash(l.phone), emailHash(l.email), value, value === "" ? "" : l.currency || "EUR", resolveStage(crm, l).stage.label,
  ];
}
