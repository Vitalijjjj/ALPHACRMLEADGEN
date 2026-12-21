// Linking money and projects both ways (owner, 21.12):
//   cashflow → «Створити проєкт» when the payment's project doesn't exist yet (a deal in the funnel with payments);
//   project («Оплати» of a deal) → «Знайти внесену оплату»: an income already in the journal (e.g. from a bank statement)
//   is linked to the deal instead of being entered a second time (the double counting found on 19.12 / 21.12).
import type { CrmSettings } from "@/lib/crmSettings";

/** where a project created from the cashflow goes: the first funnel with payments, on its first active stage */
export function newProjectPlace(settings: Pick<CrmSettings, "funnels">): { funnelId: string; status: string; funnelName: string } | null {
  const f = settings.funnels.find((x) => x.payments);
  if (!f) return null;
  const st = f.stages.find((s) => s.kind === "active") ?? f.stages[0];
  return st ? { funnelId: f.id, status: st.id, funnelName: f.name } : null;
}

export interface LinkableTx {
  id: string; date: string; kind: string; amount: number; currency: string; leadId: string | null; parentId?: string | null;
  counterparty: string | null; comment: string | null; project?: { name: string } | null;
}

const ddmmyyyy = (iso: string) => { const d = iso.slice(0, 10).split("-"); return d.length === 3 ? `${d[2]}.${d[1]}.${d[0]}` : iso; };

/**
 * Incomes not linked to any deal yet, for «Знайти внесену оплату». Search by payer, comment, sheet project, amount or date (дд.мм.рррр).
 * With `amount` (the stage being paid) operations of that amount come first; then the newest.
 */
export function linkableIncomes<T extends LinkableTx>(txs: T[], o: { q?: string; amount?: number | null; currency?: string | null } = {}): T[] {
  const needle = (o.q ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  const digits = needle.replace(/\s/g, "").replace(",", "."); // «7 031,08» → «7031.08»
  const list = txs.filter((t) => t.kind === "income" && !t.leadId && !t.parentId).filter((t) => {
    if (!needle) return true;
    const hay = [t.counterparty, t.comment, t.project?.name, ddmmyyyy(t.date)].filter(Boolean).join(" ").toLowerCase();
    if (hay.includes(needle)) return true;
    const n = Number(digits);
    return /^\d+(\.\d+)?$/.test(digits) && Number.isFinite(n) && (Math.abs(t.amount - n) < 1 || String(Math.round(t.amount * 100) / 100).startsWith(digits));
  });
  const same = (t: T) => o.amount != null && o.amount > 0 && (!o.currency || t.currency === o.currency) && Math.abs(t.amount - o.amount) < 1;
  return list.sort((a, b) => Number(same(b)) - Number(same(a)) || (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}
