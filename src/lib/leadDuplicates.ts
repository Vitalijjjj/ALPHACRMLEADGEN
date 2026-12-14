// Lead duplicates — pure rules (no DB, no network). Server part: src/lib/duplicatesServer.ts.
// One person = the same normalised phone (0XXXXXXXXX ≡ 380XXXXXXXXX) or the same e-mail, with NO day limit.
// Same site_lead_id / meta_lead_id = the same REQUEST (handled before this, never a new duplicate).
import { normEmail, normPhone } from "@/lib/adsExport";

export const DUP_SETTING_KEY = "leadDuplicates";
/** The switch lives in Setting «leadDuplicates» = { enabled: true }. Anything else — off (the webhook works exactly as before). */
export const normalizeDupSettings = (raw: unknown): { enabled: boolean } => ({ enabled: (raw as { enabled?: unknown } | null)?.enabled === true });

export type RelKind = "repeat_sale" | "after_loss" | "duplicate" | "group";
export const REL_KINDS: RelKind[] = ["repeat_sale", "after_loss", "duplicate", "group"];
export const REL_LABEL: Record<RelKind, string> = { repeat_sale: "Повторний продаж", after_loss: "Після програшу", duplicate: "Дубль", group: "Пов'язано" };
export const isRelKind = (v: unknown): v is RelKind => typeof v === "string" && (REL_KINDS as string[]).includes(v);

export type ContactKeys = { phones: string[]; email: string | null };
/** every number of a lead («+380…, 050…» may hold several) and its e-mail, normalised */
export function contactKeys(c: { phone?: string | null; email?: string | null }): ContactKeys {
  const phones = [...new Set(String(c.phone ?? "").split(/[,;/\n]/).map((p) => normPhone(p)).filter((p): p is string => !!p))];
  return { phones, email: normEmail(c.email) };
}
export const hasContact = (k: ContactKeys) => k.phones.length > 0 || !!k.email;
export function matchBy(a: ContactKeys, b: ContactKeys): "phone" | "email" | null {
  if (a.phones.some((p) => b.phones.includes(p))) return "phone";
  if (a.email && a.email === b.email) return "email";
  return null;
}

export type StageKind = "active" | "win" | "loss";
export interface DupLead {
  id: string; number: number; funnelId: string | null; phone: string | null; email: string | null;
  kind: StageKind; createdAt: Date; lastInquiryAt?: Date | null;
}
export type DupDecision =
  | { action: "new" }
  | { action: "repeat"; leadId: string; number: number; by: "phone" | "email" }
  | { action: "linked_new"; relatedId: string; number: number; kind: "repeat_sale" | "after_loss"; by: "phone" | "email" };

const sameFunnel = (a: string | null, b: string | null, first: string) => (a ?? first) === (b ?? first);
/** the last moment something CAME IN on the lead (the list is sorted by it) */
export const activityMs = (l: { createdAt: Date; lastInquiryAt?: Date | null }) => Math.max(l.createdAt.getTime(), l.lastInquiryAt?.getTime() ?? 0);

/**
 * What to do with a new request from `keys`:
 *  · a lead of the SAME funnel that is still in work (not «Виграш», not «Програш») → a repeat inquiry on it (the freshest one if several);
 *  · otherwise, if the person has only closed leads there → a NEW lead linked to the freshest of them
 *    («Виграш» → repeat_sale, «Програш» → after_loss; the old lead is never reopened);
 *  · nothing found → a new lead.
 * `funnelId` null = the first funnel. Leads of other funnels («Операційка» too) are never candidates.
 */
export function decideDuplicate(keys: ContactKeys, leads: DupLead[], ctx: { funnelId: string | null; firstFunnelId: string }): DupDecision {
  if (!hasContact(keys)) return { action: "new" };
  const hits = leads
    .filter((l) => sameFunnel(l.funnelId, ctx.funnelId, ctx.firstFunnelId))
    .map((l) => ({ l, by: matchBy(keys, contactKeys(l)) }))
    .filter((h): h is { l: DupLead; by: "phone" | "email" } => !!h.by);
  if (!hits.length) return { action: "new" };
  const fresh = (a: { l: DupLead }, b: { l: DupLead }) => activityMs(b.l) - activityMs(a.l) || b.l.number - a.l.number;
  const open = hits.filter((h) => h.l.kind === "active").sort(fresh)[0];
  if (open) return { action: "repeat", leadId: open.l.id, number: open.l.number, by: open.by };
  const last = [...hits].sort(fresh)[0];
  return { action: "linked_new", relatedId: last.l.id, number: last.l.number, kind: last.l.kind === "win" ? "repeat_sale" : "after_loss", by: last.by };
}

// ── texts ──

const answersText = (a: [string, string][]) => a.map(([k, v]) => `${k}: ${v}`).join("\n");
type InquiryParts = { name?: string; budget?: string; siteWhen?: string; answers: [string, string][] };
/** what the person wrote in one inquiry (kept in LeadInquiry.text and under the header of the history entry) */
export function inquiryText(o: InquiryParts): string {
  return [o.name && `Ім'я: ${o.name}`, o.budget && `Бюджет: ${o.budget}`, o.siteWhen && `Коли потрібен сайт: ${o.siteWhen}`, answersText(o.answers)].filter(Boolean).join("\n");
}
/** The history entry of a repeat inquiry — the same text the CRM has always written for «Повторна заявка» */
export function inquiryNote(o: InquiryParts & { date: string; time: string; source: string; detail?: string }): string {
  return [`Повторна заявка ${o.date.split("-").reverse().join(".")} ${o.time} (${o.source}${o.detail ? ` · ${o.detail}` : ""})`, inquiryText(o)].filter(Boolean).join("\n");
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
type Who = { name?: string; phone?: string; email?: string };
const body = (w: Who) => [w.name && esc(w.name), w.phone && esc(w.phone), w.email && esc(w.email)];
const where = (source: string, detail?: string) => `${esc(source)}${detail ? ` · ${esc(detail)}` : ""}`;
/** as the webhook has always sent it */
export const telegramNewLead = (n: number, source: string, detail: string | undefined, w: Who) =>
  [`<b>Новий лід #${n}</b> · ${where(source, detail)}`, ...body(w)].filter(Boolean).join("\n");
export const telegramRepeat = (n: number, source: string, detail: string | undefined, w: Who) =>
  [`<b>Повторна заявка до ліда #${n}</b> · ${where(source, detail)}`, ...body(w)].filter(Boolean).join("\n");
export const telegramLinkedNew = (n: number, relatedNumber: number, source: string, detail: string | undefined, w: Who) =>
  [`<b>Новий лід #${n}</b> · ${where(source, detail)}`, `Повторний клієнт — пов'язано з #${relatedNumber}`, ...body(w)].filter(Boolean).join("\n");

/** an error message for LeadDupLog: e-mails and long digit runs masked, short — never lead data */
export function maskForLog(msg: string): string {
  return msg
    .replace(/[^\s@'"]+@[^\s@'"]+/g, "•••@•••")
    .replace(/\+?\d[\d\s().-]{5,}\d/g, "•••")
    .replace(/\s+/g, " ").trim().slice(0, 300);
}
