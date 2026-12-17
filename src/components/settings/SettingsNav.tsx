"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Search, X } from "lucide-react";
import { GROUPS, ITEMS, searchSettings, type GroupKey, type SettingsTab } from "@/lib/settingsIndex";

// Settings: theme chips + a search over every setting (titles, hints, words). «/» focuses the search, Esc clears it.
export default function SettingsNav({ group, owner, onGo }: { group: GroupKey; owner: boolean; onGo: (g: GroupKey, t?: SettingsTab) => void }) {
  const [q, setQ] = useState("");
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key === "/" && !(t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable))) { e.preventDefault(); ref.current?.focus(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const hits = searchSettings(q, owner);
  const groups = GROUPS.filter((g) => owner || !g.ownerOnly);
  const cur = GROUPS.find((g) => g.key === group);

  return (
    <div className="space-y-2">
      <div className="relative max-w-md">
        <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-dim)]" />
        <input ref={ref} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") setQ(""); if (e.key === "Enter" && hits[0]) { onGo(hits[0].group, hits[0].tab); setQ(""); } }}
          placeholder="Пошук налаштувань…  /" aria-label="Пошук налаштувань"
          className="w-full h-[36px] pl-9 pr-8 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-sm text-[var(--text)] outline-none focus:border-[var(--accent)]" />
        {q && <button onClick={() => setQ("")} aria-label="Очистити пошук" className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[var(--text-dim)] hover:text-[var(--text)] cursor-pointer"><X size={13} /></button>}
        {q.trim() && (
          <div className="absolute z-30 mt-1 w-full rounded-xl border border-[var(--border)] bg-[rgba(14,14,14,0.98)] shadow-2xl overflow-hidden" role="listbox">
            {!hits.length && <div className="px-3 py-2.5 text-xs text-[var(--text-dim)]">Нічого не знайдено</div>}
            {hits.map((it) => {
              const body = (
                <>
                  <span className="block text-sm text-[var(--text)]">{it.title}{it.href && <ArrowUpRight size={12} className="inline ml-1 text-[var(--text-dim)]" />}</span>
                  <span className="block text-[11px] text-[var(--text-dim)] truncate">{GROUPS.find((g) => g.key === it.group)!.label} · {it.hint}</span>
                </>
              );
              return it.href
                ? <Link key={it.id} href={it.href} role="option" aria-selected={false} className="block px-3 py-2 hover:bg-white/[0.05]">{body}</Link>
                : <button key={it.id} role="option" aria-selected={false} onClick={() => { onGo(it.group, it.tab); setQ(""); }} className="w-full text-left px-3 py-2 hover:bg-white/[0.05] cursor-pointer">{body}</button>;
            })}
          </div>
        )}
      </div>
      <nav aria-label="Розділи налаштувань" className="flex flex-wrap gap-1.5">
        {groups.map((g) => (
          <button key={g.key} onClick={() => onGo(g.key)} aria-current={g.key === group ? "page" : undefined} title={g.hint}
            className={`px-3 py-1.5 rounded-lg text-[13px] border transition-colors cursor-pointer ${g.key === group ? "border-[var(--accent)] bg-[var(--accent)]/10 text-[var(--accent)]" : "border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)]"}`}>
            {g.label}
          </button>
        ))}
      </nav>
      {cur && <p className="text-xs text-[var(--text-dim)]">{cur.hint}</p>}
    </div>
  );
}

// settings that live on other pages: a card with a hint and a link
export function LinkCards({ group, owner }: { group: GroupKey; owner: boolean }) {
  const list = ITEMS.filter((i) => i.group === group && i.href && (owner || !i.ownerOnly));
  if (!list.length) return null;
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
      {list.map((i) => (
        <Link key={i.id} href={i.href!} className="group rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-3 hover:border-white/15 transition-colors">
          <span className="flex items-center gap-1 text-sm font-medium text-[var(--text)]">{i.title}<ArrowUpRight size={13} className="text-[var(--text-dim)] group-hover:text-[var(--accent)]" /></span>
          <span className="block mt-0.5 text-xs text-[var(--text-muted)]">{i.hint}</span>
        </Link>
      ))}
    </div>
  );
}
