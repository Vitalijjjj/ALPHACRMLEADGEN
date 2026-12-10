"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { RefreshCw, Check, X, Loader2 } from "lucide-react";
import { toast, toastError } from "@/components/ui/toast";

// Settings (owner): one button that runs every report sync at once — the same endpoints the daily crons hit.
const JOBS = [
  { key: "seo", label: "Search Console", url: "/api/seo/sync" },
  { key: "ga4", label: "GA4", url: "/api/site/sync" },
  { key: "clarity", label: "Clarity", url: "/api/site/clarity/sync" },
  { key: "fb", label: "Facebook витрати", url: "/api/ads/facebook/sync" },
  { key: "export", label: "CRM → Facebook", url: "/api/ads/facebook/export" },
] as const;

type State = { status: "run" | "ok" | "err"; note?: string };

export default function SyncAll() {
  const qc = useQueryClient();
  const [st, setSt] = useState<Record<string, State>>({});
  const busy = Object.values(st).some((s) => s.status === "run");

  async function runAll() {
    setSt(Object.fromEntries(JOBS.map((j) => [j.key, { status: "run" }])));
    const results = await Promise.all(
      JOBS.map(async (j) => {
        let s: State;
        try {
          const res = await fetch(j.url, { method: "POST" });
          const data = await res.json().catch(() => ({}));
          s = res.ok && data.ok !== false ? { status: "ok" } : { status: "err", note: data.error ?? `HTTP ${res.status}` };
        } catch (e) {
          s = { status: "err", note: e instanceof Error ? e.message : "Мережа" };
        }
        setSt((p) => ({ ...p, [j.key]: s }));
        return s;
      }),
    );
    qc.invalidateQueries();
    const bad = results.filter((r) => r.status === "err").length;
    if (bad) toastError(`Не оновилось звітів: ${bad} з ${JOBS.length}`);
    else toast({ kind: "success", title: "Усі звіти оновлено" });
  }

  return (
    <div className="flex flex-col items-end gap-1.5">
      <button
        onClick={runAll}
        disabled={busy}
        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[var(--accent)] text-white hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-60 disabled:cursor-default whitespace-nowrap"
      >
        <RefreshCw size={13} className={busy ? "animate-spin" : ""} /> {busy ? "Оновлюю…" : "Оновити всі звіти"}
      </button>
      {Object.keys(st).length > 0 && (
        <div className="flex flex-wrap justify-end gap-1 max-w-md">
          {JOBS.map((j) => {
            const s = st[j.key];
            if (!s) return null;
            const tone =
              s.status === "ok" ? "text-emerald-400 border-emerald-500/30" : s.status === "err" ? "text-red-400 border-red-500/30" : "text-[var(--text-muted)] border-[var(--border)]";
            return (
              <span key={j.key} title={s.note} className={`flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[11px] ${tone}`}>
                {s.status === "run" ? <Loader2 size={11} className="animate-spin" /> : s.status === "ok" ? <Check size={11} /> : <X size={11} />}
                {j.label}
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}
