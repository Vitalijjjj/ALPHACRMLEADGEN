"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ArrowRight, ArrowDownLeft, ArrowUpRight, Mic, MessageCircle, Presentation, MousePointerClick, GitCommitHorizontal, StickyNote, Rows3 } from "lucide-react";
import { FEED_KINDS, FEED_LABEL, type FeedItem, type FeedKind } from "@/lib/leadFeed";

const ICON: Record<FeedKind, typeof Mic> = { call: Mic, message: MessageCircle, kp: Presentation, contact: MousePointerClick, stage: GitCommitHorizontal, note: StickyNote };
const COLOR: Record<FeedKind, string> = { call: "#a78bfa", message: "#26A5E4", kp: "#2B54FF", contact: "#22c55e", stage: "#f59e0b", note: "#94a3b8" };
const day = (iso: string) => new Date(iso).toLocaleDateString("uk-UA", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Kyiv" });
const hm = (iso: string) => new Date(iso).toLocaleTimeString("uk-UA", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Kyiv" });

// Card → «Стрічка»: one chronology of the client — recordings, messages, КП views, contact clicks, stages, notes — with a type filter.
export default function LeadFeed({ leadId, stageName, onOpen }: {
  leadId: string;
  stageName: (id: string) => { label: string; color: string };
  onOpen: (tab: "calls" | "chat" | "kp") => void;
}) {
  const [kinds, setKinds] = useState<FeedKind[]>([]);
  // сторінками по 50: старіші — кнопкою «Показати ще» (before = час найстаршої показаної події)
  const q = useInfiniteQuery({
    queryKey: ["lead-feed", leadId],
    initialPageParam: "",
    queryFn: async ({ pageParam }): Promise<{ items: FeedItem[]; hasMore: boolean }> => {
      const r = await fetch(`/api/leads/${leadId}/feed${pageParam ? `?before=${encodeURIComponent(pageParam)}` : ""}`);
      if (!r.ok) throw new Error(String(r.status));
      return r.json();
    },
    // межа включна (події з однаковою секундою не губляться); якщо сторінка не зрушила курсор — далі не йдемо
    getNextPageParam: (last, _all, prev) => { const at = last.hasMore && last.items.length ? last.items[last.items.length - 1].at : undefined; return at && at !== prev ? at : undefined; },
    refetchInterval: 30_000,
  });
  const all = (q.data?.pages ?? []).flatMap((p) => p.items).filter((x, i, a) => a.findIndex((y) => y.id === x.id) === i);
  const count = (k: FeedKind) => all.filter((i) => i.kind === k).length;
  const items = kinds.length ? all.filter((i) => kinds.includes(i.kind)) : all;
  const toggle = (k: FeedKind) => setKinds((v) => (v.includes(k) ? v.filter((x) => x !== k) : [...v, k]));
  const groups: { day: string; items: FeedItem[] }[] = [];
  for (const i of items) { const d = day(i.at); const g = groups.at(-1); if (g?.day === d) g.items.push(i); else groups.push({ day: d, items: [i] }); }
  const chip = (on: boolean) => `flex items-center gap-1.5 px-2.5 py-1.5 sm:py-1 rounded-full text-xs border transition-colors cursor-pointer ${on ? "border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--text)]" : "border-white/[0.1] text-[var(--text-muted)] hover:bg-white/[0.05]"}`;

  return (
    <div className="p-4 sm:p-6 max-w-3xl space-y-4">
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Фільтр за типом">
        <button type="button" className={chip(!kinds.length)} aria-pressed={!kinds.length} onClick={() => setKinds([])}><Rows3 size={12} /> Усе <span className="text-[var(--text-dim)]">{all.length}</span></button>
        {FEED_KINDS.map((k) => { const Icon = ICON[k]; const n = count(k); return (
          <button key={k} type="button" className={chip(kinds.includes(k))} aria-pressed={kinds.includes(k)} onClick={() => toggle(k)} disabled={!n && !kinds.includes(k)} style={!n && !kinds.includes(k) ? { opacity: 0.4 } : undefined}>
            <Icon size={12} style={{ color: COLOR[k] }} /> {FEED_LABEL[k]} <span className="text-[var(--text-dim)]">{n}</span>
          </button>
        ); })}
      </div>
      {q.isLoading && <p className="text-sm text-[var(--text-muted)]">Завантаження…</p>}
      {q.isError && <p className="text-sm text-red-400">Стрічку не завантажено</p>}
      {!q.isLoading && !items.length && <p className="text-sm text-[var(--text-muted)]">Подій цього типу ще немає.</p>}
      <div className="relative pl-10">
        <div className="absolute left-[13px] top-2 bottom-2 w-px bg-white/[0.07]" />
        {groups.map((g) => (
          <div key={g.day} className="mb-4">
            <div className="relative -ml-10 mb-2.5 flex items-center gap-2">
              <span className="w-7 flex justify-center"><span className="w-1.5 h-1.5 rounded-full bg-white/25" /></span>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">{g.day}</span>
              <span className="flex-1 h-px bg-white/[0.05]" />
            </div>
            <div className="space-y-2">
              {g.items.map((i) => {
                const Icon = ICON[i.kind];
                const open = i.kind === "call" ? "calls" : i.kind === "message" ? "chat" : i.kind === "kp" ? "kp" : null;
                const from = i.meta?.from ? stageName(i.meta.from) : null, to = i.meta?.to ? stageName(i.meta.to) : null;
                const body = from && to ? (
                  <span className="flex flex-wrap items-center gap-1.5">
                    <span className="px-2 py-0.5 rounded-md text-[11px] font-medium" style={{ color: from.color, background: `${from.color}1f` }}>{from.label}</span>
                    <ArrowRight size={11} className="text-[var(--text-dim)]" />
                    <span className="px-2 py-0.5 rounded-md text-[11px] font-medium" style={{ color: to.color, background: `${to.color}1f` }}>{to.label}</span>
                  </span>
                ) : <span className="text-sm text-[var(--text)] whitespace-pre-wrap break-words">{i.text || "—"}</span>;
                const Dir = i.meta?.direction === "in" ? ArrowDownLeft : i.meta?.direction === "out" ? ArrowUpRight : null;
                return (
                  <div key={i.id} className="relative">
                    <span className="absolute -left-10 top-1.5 w-7 h-7 rounded-lg flex items-center justify-center ring-4 ring-[var(--surface)]" style={{ color: COLOR[i.kind], background: `color-mix(in srgb, ${COLOR[i.kind]} 16%, #121214)` }}><Icon size={14} /></span>
                    <div role={open ? "button" : undefined} tabIndex={open ? 0 : undefined} onClick={open ? () => onOpen(open) : undefined} onKeyDown={open ? (e) => { if (e.key === "Enter") onOpen(open); } : undefined}
                      className={`rounded-xl px-3 py-2 border ${i.meta?.direction === "in" ? "border-[#26A5E4]/25 bg-[#26A5E4]/[0.05]" : "border-white/[0.05] bg-white/[0.015]"} ${open ? "cursor-pointer hover:border-white/15" : ""}`}>
                      <div className="flex items-center gap-2 mb-0.5">
                        {Dir && <Dir size={11} style={{ color: COLOR[i.kind] }} />}
                        <span className="text-[11px] font-semibold" style={{ color: COLOR[i.kind] }}>{i.title}</span>
                        <span className="text-[11px] tabular-nums text-[var(--text-dim)]">{hm(i.at)}</span>
                      </div>
                      {body}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      {q.hasNextPage && (
        <button type="button" onClick={() => void q.fetchNextPage()} disabled={q.isFetchingNextPage}
          className="ml-10 rounded-full border border-white/[0.08] px-3 py-1 text-xs text-[var(--text-muted)] hover:text-[var(--text)] hover:border-[var(--accent)] transition-colors duration-150 cursor-pointer disabled:opacity-50">
          {q.isFetchingNextPage ? "Завантажую…" : "Показати ще"}
        </button>
      )}
    </div>
  );
}
