"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { Link2, Search } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { toast, toastError } from "@/components/ui/toast";
import { accountShort, fmtMoney, stageStatus, type StageLike } from "@/lib/finance";
import { linkableIncomes } from "@/lib/paymentLink";
import { PROJECTS_KEY, TX_KEY, useFinance, useTransactions } from "@/components/finance/useFinance";

// «Знайти внесену оплату» in a deal's «Оплати»: an income already in the journal (bank statement, cashflow) without a deal
// is linked to this deal — and, if chosen, closes one of its unpaid stages — instead of entering the same money twice.
export default function LinkPayment({ open, onClose, leadId, stages, currency, onLinked, initialStageId }: {
  open: boolean; onClose: () => void; leadId: string; stages: StageLike[]; currency: string; onLinked: () => void; initialStageId?: string;
}) {
  const qc = useQueryClient();
  const { fin } = useFinance();
  const txQ = useTransactions(undefined, open);
  const unpaid = stages.filter((s) => stageStatus(s) !== "paid");
  const [q, setQ] = useState("");
  const [stageId, setStageId] = useState<string>(initialStageId ?? "");
  const [busy, setBusy] = useState<string | null>(null);
  const stage = unpaid.find((s) => s.id === stageId);
  const list = linkableIncomes(txQ.data ?? [], { q, amount: stage?.amount ?? null, currency: stage ? currency : null });
  const acc = (id: string) => { const a = fin.accounts.find((x) => x.id === id); return a ? accountShort(a) : ""; };

  async function link(id: string) {
    setBusy(id);
    try {
      const res = await fetch(`/api/finance/transactions/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ leadId, ...(stageId ? { stageId } : {}) }) });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || `Помилка ${res.status}`);
      qc.invalidateQueries({ queryKey: TX_KEY });
      qc.invalidateQueries({ queryKey: PROJECTS_KEY });
      toast({ kind: "success", title: "Оплату прив’язано до проєкту", text: stage ? `Закриває етап ${stage.idx + 1}` : undefined });
      onLinked();
      onClose();
    } catch (e) {
      toastError(e instanceof Error ? e.message : "Не вдалося прив’язати оплату");
    } finally {
      setBusy(null);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Знайти внесену оплату" size="lg">
      <div className="space-y-3">
        <p className="text-xs text-[var(--text-dim)]">Надходження з кешфлоу, ще не прив’язані до жодного проєкту (зокрема з виписки банку). Прив’яжи — і не вноси ці гроші вдруге.</p>
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-dim)]" />
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Платник, коментар, сума або дата (дд.мм.рррр)"
              className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-[var(--surface-2)] border border-[var(--border)] text-sm text-[var(--text)] outline-none focus:border-[var(--accent)]" />
          </div>
          {unpaid.length > 0 && (
            <select value={stageId} onChange={(e) => setStageId(e.target.value)} aria-label="Етап оплати"
              className="px-3 py-2.5 rounded-xl bg-[var(--surface-2)] border border-[var(--border)] text-sm text-[var(--text)] outline-none focus:border-[var(--accent)] cursor-pointer">
              <option value="">Без етапу</option>
              {unpaid.map((s) => <option key={s.id} value={s.id}>Етап {s.idx + 1} · {fmtMoney(s.amount, currency)}{s.title ? ` · ${s.title}` : ""}</option>)}
            </select>
          )}
        </div>
        <div className="max-h-[55vh] overflow-y-auto -mx-1 px-1 space-y-1">
          {txQ.isLoading && <div className="py-8 text-center text-sm text-[var(--text-muted)]">Завантаження…</div>}
          {!txQ.isLoading && !list.length && <div className="py-8 text-center text-sm text-[var(--text-muted)]">{q ? "Нічого не знайдено" : "Усі надходження вже прив’язані до проєктів"}</div>}
          {list.slice(0, 80).map((t) => {
            const same = !!stage && t.currency === currency && Math.abs(t.amount - stage.amount) < 1;
            return (
              <div key={t.id} className={`flex flex-wrap sm:flex-nowrap items-center gap-2.5 px-2.5 py-2 rounded-lg border ${same ? "border-emerald-500/40 bg-emerald-500/[0.06]" : "border-white/[0.04] bg-[var(--surface-2)]"}`}>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium text-[var(--text)] tabular-nums">{fmtMoney(t.amount, t.currency)} <span className="text-xs font-normal text-[var(--text-dim)]">· {format(new Date(t.date), "dd.MM.yyyy")} · {acc(t.accountId)}</span></div>
                  <div className="text-[11px] text-[var(--text-dim)] truncate">{[t.counterparty, t.project?.name, t.comment].filter(Boolean).join(" · ") || "без опису"}</div>
                </div>
                {same && <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md text-emerald-300 bg-emerald-500/15">сума етапу</span>}
                <button type="button" disabled={!!busy} onClick={() => link(t.id)}
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded-md text-[11px] font-semibold text-black bg-[#22c55e] hover:brightness-110 cursor-pointer disabled:opacity-60 max-sm:w-full max-sm:justify-center max-sm:h-9">
                  <Link2 size={11} /> {busy === t.id ? "Прив’язую…" : "Прив’язати"}
                </button>
              </div>
            );
          })}
          {list.length > 80 && <div className="text-[10px] text-[var(--text-dim)] pt-1">і ще {list.length - 80} — уточни пошук</div>}
        </div>
      </div>
    </Modal>
  );
}
