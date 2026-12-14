"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CopyCheck } from "lucide-react";
import { ask } from "@/components/ui/dialogs";
import { toast, toastError } from "@/components/ui/toast";

const KEY = ["setting-lead-duplicates"];

// Settings (owner): the «Автоматичні дублі» switch — Setting «leadDuplicates». Off by default: the webhook then works exactly as before.
export default function DuplicatesToggle() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: KEY,
    queryFn: async (): Promise<{ enabled: boolean }> => {
      const res = await fetch("/api/settings/lead-duplicates");
      if (!res.ok) throw new Error(String(res.status));
      return res.json();
    },
  });
  const [busy, setBusy] = useState(false);
  const on = q.data?.enabled === true;

  async function set(enabled: boolean) {
    if (enabled && !(await ask(
      "Нові заявки з тим самим телефоном або email потраплятимуть у наявного ліда (повторне звернення) або створюватимуть пов'язаний лід. Увімкнути?",
      { title: "Автоматичні дублі", confirmLabel: "Увімкнути" },
    ))) return;
    setBusy(true);
    qc.setQueryData(KEY, { enabled }); // optimistic
    try {
      const res = await fetch("/api/settings/lead-duplicates", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? String(res.status));
      toast({ kind: "success", title: "Автоматичні дублі", text: enabled ? "Увімкнено" : "Вимкнено" });
      qc.invalidateQueries({ queryKey: ["lead-groups"] });
    } catch (e) {
      qc.setQueryData(KEY, { enabled: !enabled });
      toastError(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
      qc.invalidateQueries({ queryKey: KEY });
    }
  }

  return (
    <section className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-4 flex flex-wrap items-start gap-3">
      <CopyCheck size={14} className="text-[var(--text-dim)] mt-0.5" />
      <div className="flex-1 min-w-[240px]">
        <div className="text-[13px] font-medium text-[var(--text)]">Автоматичні дублі</div>
        <p className="text-xs text-[var(--text-muted)] mt-1 max-w-2xl">
          Увімкнено: заявка з телефоном (0XXX = 380XXX) або email, які вже є в цій воронці, додається до відкритого ліда як повторне
          звернення; якщо попередній лід закритий, створюється новий, пов&apos;язаний із ним. Список лідів показує пов&apos;язаних разом.
          Воронку «Операційка» не чіпає. Вимкнено: вебхук працює як раніше (дубль лише за телефоном за 30 днів).
        </p>
      </div>
      <button
        type="button" role="switch" aria-checked={on} disabled={busy || q.isLoading}
        onClick={() => set(!on)}
        className="flex items-center gap-2 cursor-pointer group disabled:opacity-50 disabled:cursor-not-allowed"
      >
        <span className="w-8 h-[18px] rounded-full relative transition-colors"
          style={{ background: on ? "var(--accent)" : "var(--surface-2)", border: "1px solid var(--border)" }}>
          <span className="absolute top-[1px] w-[14px] h-[14px] rounded-full bg-white transition-all" style={{ left: on ? 15 : 1 }} />
        </span>
        <span className="text-xs text-[var(--text-muted)] group-hover:text-[var(--text)]">{q.isLoading ? "…" : on ? "Увімкнено" : "Вимкнено"}</span>
      </button>
    </section>
  );
}
