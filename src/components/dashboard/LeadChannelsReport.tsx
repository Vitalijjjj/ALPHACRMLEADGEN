"use client";

import { useEffect, useMemo, useState } from "react";
import { Compass, Download } from "lucide-react";
import type { ReportRow } from "@/lib/leadChannel";

const fmtPeriod = (p: string, by: "week" | "month") => {
  const [y, m, d] = p.split("-");
  return by === "month" ? `${m}.${y}` : `з ${d}.${m}`;
};

// «Ліди за каналами»: by week / month — leads and wins by channel and Google Ads campaign type;
// «Оцінка» (GA4 by time only) and «Невідомо» are shown apart, so the reader sees how sure the numbers are.
export default function LeadChannelsReport() {
  const [by, setBy] = useState<"week" | "month">("week");
  const [data, setData] = useState<{ rows: ReportRow[]; total: number } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    fetch(`/api/dashboard/lead-channels?by=${by}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j) => { if (live) { setData(j); setError(""); } })
      .catch((e) => { if (live) setError(String(e.message ?? e)); });
    return () => { live = false; };
  }, [by]);
  const periods = useMemo(() => [...new Set((data?.rows ?? []).map((r) => r.period))], [data]);
  const sum = (rows: ReportRow[], k: "leads" | "wins" | "estimate" | "unknown") => rows.reduce((a, r) => a + r[k], 0);

  return (
    <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3 sm:p-4" aria-label="Ліди за каналами">
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <Compass size={14} className="text-[#38bdf8]" />
        <h2 className="text-sm font-semibold text-[var(--text)] mr-auto">Ліди за каналами</h2>
        <div className="flex rounded-lg border border-[var(--border)] overflow-hidden text-xs">
          {(["week", "month"] as const).map((k) => (
            <button key={k} onClick={() => setBy(k)} className={`px-2.5 py-1 cursor-pointer ${by === k ? "bg-white/[0.08] text-[var(--text)]" : "text-[var(--text-muted)] hover:text-[var(--text)]"}`}>
              {k === "week" ? "Тиждень" : "Місяць"}
            </button>
          ))}
        </div>
        <a href={`/api/dashboard/lead-channels?by=${by}&format=csv`} className="flex items-center gap-1 px-2 py-1 rounded-lg border border-[var(--border)] text-xs text-[var(--text-muted)] hover:text-[var(--text)]" title="Звіт у CSV">
          <Download size={12} />CSV
        </a>
        <a href={`/api/dashboard/lead-channels?by=${by}&format=leads.csv`} className="flex items-center gap-1 px-2 py-1 rounded-lg border border-[var(--border)] text-xs text-[var(--text-muted)] hover:text-[var(--text)]" title="Кожен лід з каналом, без імен і телефонів">
          <Download size={12} />Ліди CSV
        </a>
      </div>
      {error ? <div className="py-6 text-center text-xs text-red-300">Не вдалося завантажити: {error}</div>
        : !data ? <div className="py-6 text-center text-xs text-[var(--text-dim)]">Завантаження…</div>
        : !data.rows.length ? <div className="py-6 text-center text-xs text-[var(--text-dim)]">Немає лідів</div>
        : (
          <div className="overflow-x-auto -mx-1">
            <table className="w-full text-xs tabular-nums">
              <thead>
                <tr className="text-[var(--text-muted)] text-[11px]">
                  <th className="text-left font-medium px-1.5 py-1.5">Період</th>
                  <th className="text-left font-medium px-1.5 py-1.5">Канал</th>
                  <th className="text-left font-medium px-1.5 py-1.5">Тип кампанії</th>
                  <th className="text-right font-medium px-1.5 py-1.5">Ліди</th>
                  <th className="text-right font-medium px-1.5 py-1.5">Виграші</th>
                  <th className="text-right font-medium px-1.5 py-1.5" title="Канал визначено лише за часом заявки (GA4 рівень 1)">Оцінка</th>
                  <th className="text-right font-medium px-1.5 py-1.5" title="Канал не визначено або ще чекаємо GA4">Невідомо</th>
                </tr>
              </thead>
              <tbody>
                {periods.map((p) => {
                  const rows = data.rows.filter((r) => r.period === p);
                  return [
                    ...rows.map((r, i) => (
                      <tr key={`${p}|${r.channel}|${r.campaignType}`} className={i === 0 ? "border-t border-white/[0.06]" : ""}>
                        <td className="px-1.5 py-1 text-[var(--text-muted)] whitespace-nowrap">{i === 0 ? fmtPeriod(p, by) : ""}</td>
                        <td className="px-1.5 py-1 text-[var(--text)] whitespace-nowrap">{r.channel}</td>
                        <td className="px-1.5 py-1 text-[var(--text-muted)] whitespace-nowrap">{r.campaignType || "—"}</td>
                        <td className="px-1.5 py-1 text-right text-[var(--text)]">{r.leads}</td>
                        <td className="px-1.5 py-1 text-right text-emerald-300">{r.wins || "—"}</td>
                        <td className="px-1.5 py-1 text-right text-amber-300/90">{r.estimate || "—"}</td>
                        <td className="px-1.5 py-1 text-right text-[var(--text-dim)]">{r.unknown || "—"}</td>
                      </tr>
                    )),
                    <tr key={`${p}|sum`} className="text-[var(--text-muted)]">
                      <td /><td className="px-1.5 pb-1.5 text-[11px]" colSpan={2}>Разом</td>
                      <td className="px-1.5 pb-1.5 text-right">{sum(rows, "leads")}</td>
                      <td className="px-1.5 pb-1.5 text-right">{sum(rows, "wins") || "—"}</td>
                      <td className="px-1.5 pb-1.5 text-right">{sum(rows, "estimate") || "—"}</td>
                      <td className="px-1.5 pb-1.5 text-right">{sum(rows, "unknown") || "—"}</td>
                    </tr>,
                  ];
                })}
              </tbody>
            </table>
          </div>
        )}
    </section>
  );
}
