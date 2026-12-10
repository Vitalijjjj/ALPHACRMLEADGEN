// Facts about one lead used by the advertising reports: targeted / not processed / invoiced / won / «не ЦА».
import { getFunnel, resolveStage, type CrmSettings, type Funnel } from "@/lib/crmSettings";
import { replayStages, type StageLog } from "@/lib/stageFlow";
import { statusHistorySet } from "@/lib/adStats";
import { statusMatchValues } from "@/lib/leadOptions";

/** stage values / labels from «Інвойс» on (a lead there was invoiced) */
const INVOICE_PLUS = [...statusMatchValues("INVOICE"), ...statusMatchValues("PREPAYMENT")];
const DAY_MS = 24 * 3_600_000;

/** Stages counted as «цільовий»: «Цільовий лід» and every later active (non-обхідна) stage + the win stages */
function targetStages(f: Funnel): Set<string> {
  const i = f.stages.findIndex((s) => s.id === "QUALIFIED" || s.label.trim().toLowerCase() === "цільовий лід");
  if (i < 0) return new Set(f.stages.filter((s) => s.kind === "win").map((s) => s.id));
  return new Set(f.stages.slice(i).filter((s) => (s.kind === "active" && !s.skip) || s.kind === "win").flatMap((s) => [s.id, s.label]));
}
/** «Новий лід» / «Кваліфікація» — not worked yet */
function rawStages(f: Funnel): Set<string> {
  const ids = f.stages.filter((s) => s.id === "NEW_LEAD" || s.id === "QUALIFICATION" || /^(новий лід|кваліфікація)$/i.test(s.label.trim())).map((s) => s.id);
  return new Set(ids.length ? ids : f.stages.filter((s) => s.kind === "active" && !s.skip).slice(0, 1).map((s) => s.id));
}

export interface FactLead {
  status: string; funnelId: string | null; closeReason: string | null; createdAt: Date;
  activities: (StageLog & { createdAt: Date })[];
}
export interface LeadFacts { won: boolean; notTarget: boolean; targeted: boolean; unprocessed: boolean; invoice: boolean }

/**
 * targeted   — reached «Цільовий лід» or any later working stage / win (Новий, Кваліфікація, НДЗ don't count), never «не ЦА»;
 * unprocessed — stands on «Новий лід» / «Кваліфікація» for over 24 h (lost leads never count);
 * invoice    — reached «Інвойс» or later (or won).
 */
export function leadFacts(crm: CrmSettings, l: FactLead, now = Date.now()): LeadFacts {
  const funnel = getFunnel(crm, l.funnelId);
  const won = resolveStage(crm, l).stage.kind === "win";
  const history = statusHistorySet(l.status, l.activities.map((a) => a.content));
  for (const st of replayStages(funnel, l.status, l.activities, l.createdAt).visited) history.add(st);
  const notTarget = l.status === "NOT_TARGET" || l.closeReason === "NOT_TARGET";
  const tStages = targetStages(funnel);
  const targeted = !notTarget && (won || [...history].some((h) => tStages.has(h)));
  const since = Math.max(l.createdAt.getTime(), ...l.activities.map((a) => a.createdAt.getTime()));
  const unprocessed = rawStages(funnel).has(l.status) && now - since > DAY_MS;
  const invoice = won || INVOICE_PLUS.some((v) => history.has(v));
  return { won, notTarget, targeted, unprocessed, invoice };
}
