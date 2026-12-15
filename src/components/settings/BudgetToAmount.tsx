"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Coins } from "lucide-react";
import { ask } from "@/components/ui/dialogs";
import { toast, toastError } from "@/components/ui/toast";
import type { BudgetPreview } from "@/lib/budgetAmount";

const KEY = ["budget-to-amount"];

const Row = ({ n, label, ex, tone }: { n: number; label: string; ex?: string[]; tone?: string }) => (
  <li className="flex flex-wrap items-baseline gap-x-2 text-xs">
    <span className="w-10 text-right tabular-nums font-semibold" style={{ color: tone ?? "var(--text)" }}>{n}</span>
    <span className="text-[var(--text-muted)]">{label}</span>
    {!!ex?.length && <span className="text-[11px] text-[var(--text-dim)] truncate max-w-full">напр.: {ex.join(" · ")}</span>}
  </li>
);

// Settings (owner): «Перенести бюджет у суму» for the leads already in the CRM — preview first, apply after confirming.
export default function BudgetToAmount() {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const q = useQuery({
    queryKey: KEY,
    enabled: open,
    queryFn: async (): Promise<BudgetPreview> => {
      const res = await fetch("/api/settings/budget-to-amount");
      if (!res.ok) throw new Error(String(res.status));
      return res.json();
    },
  });
  const p = q.data;
  const work = p ? p.move + p.noCurrency + p.range + p.text : 0;

  async function apply() {
    if (!p || !work) return;
    if (!(await ask(
      `«Сума» з'явиться в ${p.move} лідів. Ще ${p.noCurrency + p.range + p.text} отримають лише запис в історії. «Бюджет» ніде не видаляється. Продовжити?`,
      { title: "Перенести бюджет у суму", confirmLabel: "Перенести" },
    ))) return;
    setBusy(true);
    try {
      const res = await fetch("/api/settings/budget-to-amount", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirm: true }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? String(res.status));
      toast({ kind: "success", title: "Готово", text: `Сума заповнена: ${data.move}; записів в історії: ${data.move + data.noCurrency + data.range + data.text}` });
      qc.invalidateQueries({ queryKey: KEY });
      qc.invalidateQueries({ queryKey: ["leads"] });
    } catch (e) {
      toastError(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-4">
      <div className="flex flex-wrap items-start gap-3">
        <Coins size={14} className="text-[var(--text-dim)] mt-0.5" />
        <div className="flex-1 min-w-[240px]">
          <div className="text-[13px] font-medium text-[var(--text)]">Перенести бюджет у суму</div>
          <p className="text-xs text-[var(--text-muted)] mt-1 max-w-2xl">
            Для лідів без «Суми»: бюджет з одним числом і валютою («200€») стає Сумою. Число без валюти, діапазон чи текст не переносяться,
            а лише записуються в історію. «Бюджет» не видаляється; повторний запуск нічого не змінює.
          </p>
        </div>
        {!open && (
          <button type="button" onClick={() => setOpen(true)}
            className="px-3 py-1.5 rounded-lg text-xs font-medium border border-[var(--border)] text-[var(--text)] hover:border-[var(--accent)] transition-colors cursor-pointer">
            Переглянути
          </button>
        )}
      </div>
      {open && (
        <div className="mt-3 ml-0 sm:ml-6">
          {q.isLoading && <p className="text-xs text-[var(--text-muted)]">Рахую…</p>}
          {q.isError && <p className="text-xs text-red-400">Не вдалося порахувати</p>}
          {p && (
            <>
              <ul className="space-y-1">
                <Row n={p.move} label="перенесеться в «Суму»" ex={p.examples.move} tone="var(--accent)" />
                <Row n={p.noCurrency} label="без валюти — лише в історію" ex={p.examples.noCurrency} />
                <Row n={p.range} label="діапазон — лише в історію" ex={p.examples.range} />
                <Row n={p.text} label="текст — лише в історію" ex={p.examples.text} />
                <Row n={p.hasAmount} label="«Сума» вже є — не чіпаємо" tone="var(--text-dim)" />
                <Row n={p.done} label="вже оброблені раніше" tone="var(--text-dim)" />
              </ul>
              <button type="button" onClick={apply} disabled={busy || !work}
                className="mt-3 px-3 py-1.5 rounded-lg text-xs font-medium bg-[var(--accent)] text-black hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed">
                {busy ? "Переношу…" : work ? `Перенести (${p.move} у суму, ${work - p.move} в історію)` : "Нічого переносити"}
              </button>
            </>
          )}
        </div>
      )}
    </section>
  );
}
