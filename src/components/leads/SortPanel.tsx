"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ArrowDownUp } from "lucide-react";
import { ACTION_DAYS, LIST_SORTS, activeSortCount, type ActionDays, type ListSort } from "@/lib/leadActions";

// «Фільтри / сортування» next to the search: the list sort and «Дії за N днів» moved out of the top row.
// Collapsed by default; the counter shows how many differ from the default. Esc / a click outside closes it.
export default function SortPanel({ sort, onSort, days, onDays }: { sort: ListSort; onSort: (s: ListSort) => void; days: ActionDays; onDays: (d: ActionDays) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const id = useId();
  const n = activeSortCount(sort, days);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); btn.current?.focus(); } };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);

  const opt = (on: boolean) => `w-full text-left px-2.5 py-1.5 rounded-md text-xs transition-colors cursor-pointer ${on ? "bg-[var(--accent)] text-black font-medium" : "text-[var(--text-muted)] hover:bg-white/[0.05] hover:text-[var(--text)]"}`;

  return (
    <div ref={ref} className="relative shrink-0">
      <button ref={btn} type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-controls={id}
        className={`min-h-9 flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[var(--surface)] border text-xs transition-colors cursor-pointer ${n ? "border-[var(--accent)] text-[var(--text)]" : "border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)]"}`}>
        <ArrowDownUp size={13} />
        <span className="hidden sm:inline">Фільтри / сортування</span>
        <span className="sm:hidden">Сортування</span>
        {n > 0 && <span className="min-w-4 h-4 px-1 rounded-full bg-[var(--accent)] text-black text-[10px] font-semibold flex items-center justify-center" aria-label={`активних: ${n}`}>{n}</span>}
      </button>
      {open && (
        <div id={id} role="dialog" aria-label="Фільтри / сортування"
          className="absolute z-40 mt-1.5 right-0 sm:left-0 sm:right-auto w-64 rounded-xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl p-3 space-y-3">
          <fieldset>
            <legend className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-dim)] mb-1.5">Сортування</legend>
            <div className="space-y-0.5" role="radiogroup" aria-label="Сортування">
              {LIST_SORTS.map((o) => (
                <button key={o.value} type="button" role="radio" aria-checked={sort === o.value} className={opt(sort === o.value)} onClick={() => onSort(o.value)}>
                  {o.label}{o.value === "inquiry" ? " (за замовчуванням)" : ""}
                </button>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-dim)] mb-1.5"
              title="Лише ліди, з якими була ручна дія в CRM (стадія, коментар, крок, касання, задача, сума)">Дії в CRM</legend>
            <div className="grid grid-cols-4 gap-1" role="radiogroup" aria-label="Дії за період">
              {([0, ...ACTION_DAYS] as ActionDays[]).map((d) => (
                <button key={d} type="button" role="radio" aria-checked={days === d} className={`${opt(days === d)} text-center`} onClick={() => onDays(d)}>
                  {d ? `${d} дн.` : "усі"}
                </button>
              ))}
            </div>
          </fieldset>
          {n > 0 && (
            <button type="button" onClick={() => { onSort("inquiry"); onDays(0); }} className="w-full text-xs text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer">Скинути</button>
          )}
        </div>
      )}
    </div>
  );
}
