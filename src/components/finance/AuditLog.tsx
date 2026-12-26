"use client";

import { useState } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { History, Search } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { ACTION_LABEL, type AuditEntry } from "@/lib/auditLog";

// «Журнал змін»: who created / changed / deleted a payment and what happened to a project — with names and times.

const AUDIT_KEY = ["audit"];
const when = (iso: string) => new Date(iso).toLocaleString("uk-UA", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Kyiv" });
const ACTION_COLOR: Record<AuditEntry["action"], string> = { create: "#4ade80", update: "#60a5fa", delete: "#f87171", link: "#C98C0A", merge: "#a78bfa" };

async function load(params: Record<string, string>): Promise<AuditEntry[]> {
  const res = await fetch(`/api/finance/log?${new URLSearchParams(params)}`);
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
}

export function useAudit(params: Record<string, string>, enabled = true) {
  return useQuery({ queryKey: [...AUDIT_KEY, params], queryFn: () => load(params), enabled, staleTime: 0 });
}

export function AuditList({ entries, empty = "Записів ще немає" }: { entries: AuditEntry[]; empty?: string }) {
  if (!entries.length) return <div className="py-4 text-center text-xs text-[var(--text-dim)]">{empty}</div>;
  return (
    <ol className="space-y-1.5">
      {entries.map((e) => (
        <li key={e.id} className="px-2.5 py-2 rounded-lg bg-[var(--surface-2)] border border-white/[0.04]">
          <div className="flex flex-wrap items-baseline gap-x-1.5 text-xs">
            <span className="tabular-nums text-[var(--text-dim)]">{when(e.at)}</span>
            <span className="font-semibold text-[var(--text)]">{e.actor}</span>
            <span style={{ color: ACTION_COLOR[e.action] }}>{ACTION_LABEL[e.action]}</span>
            <span className="text-[var(--text-muted)] min-w-0 break-words">{e.summary}</span>
          </div>
          {e.changes.length > 0 && (
            <ul className="mt-1 space-y-0.5">
              {e.changes.map((c, i) => (
                <li key={i} className="text-[11px] text-[var(--text-dim)] break-words">
                  {c.label}: <span className="line-through decoration-white/25">{c.from}</span> → <span className="text-[var(--text-muted)]">{c.to}</span>
                </li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ol>
  );
}

/** in the operation form: «Створено … · хто» + its own history */
export function TxOrigin({ tx }: { tx: { id: string; createdAt: string; createdBy: string | null } }) {
  const [open, setOpen] = useState(false);
  const q = useAudit({ entityId: tx.id }, open);
  return (
    <div className="text-[11px] text-[var(--text-dim)]">
      <div className="flex flex-wrap items-center gap-x-2">
        <span>Створено {when(tx.createdAt)} · <span className="text-[var(--text-muted)]">{tx.createdBy || "невідомо"}</span></span>
        <button type="button" onClick={() => setOpen((v) => !v)} className="flex items-center gap-1 underline decoration-dotted underline-offset-2 hover:text-[var(--text)] cursor-pointer">
          <History size={11} /> {open ? "Сховати історію" : "Історія змін"}
        </button>
      </div>
      {open && <div className="mt-2">{q.isLoading ? "Завантаження…" : <AuditList entries={q.data ?? []} empty="Змін не було (журнал веде записи з 22.12.2026)" />}</div>}
    </div>
  );
}

/** «Журнал змін» of the cashflow: every created / changed / deleted operation, newest first */
export function FinanceLogModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [q, setQ] = useState("");
  const pages = useInfiniteQuery({
    queryKey: [...AUDIT_KEY, "finance"],
    enabled: open,
    initialPageParam: "",
    queryFn: ({ pageParam }) => load({ entity: "tx", limit: "200", ...(pageParam ? { before: pageParam } : {}) }),
    getNextPageParam: (last) => (last.length === 200 ? last[last.length - 1].at : undefined),
    staleTime: 0,
  });
  const all = (pages.data?.pages ?? []).flat();
  const needle = q.trim().toLowerCase();
  const list = needle ? all.filter((e) => [e.actor, e.summary, ...e.changes.flatMap((c) => [c.label, c.from, c.to])].join(" ").toLowerCase().includes(needle)) : all;
  return (
    <Modal open={open} onClose={onClose} title="Журнал змін" size="xl">
      <div className="space-y-3">
        <p className="text-xs text-[var(--text-dim)]">Хто й коли створив, змінив, прив’язав чи видалив операцію. Журнал веде записи з 22.12.2026; для старіших операцій видно, хто їх створив, — у самій операції.</p>
        <div className="relative">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-dim)]" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Хто, сума, проєкт, рахунок…"
            className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-[var(--surface-2)] border border-[var(--border)] text-sm text-[var(--text)] outline-none focus:border-[var(--accent)]" />
        </div>
        <div className="max-h-[60vh] overflow-y-auto -mx-1 px-1">
          {pages.isLoading ? <div className="py-8 text-center text-sm text-[var(--text-muted)]">Завантаження…</div> : <AuditList entries={list} empty={needle ? "Нічого не знайдено" : "Записів ще немає"} />}
          {pages.hasNextPage && (
            <button type="button" onClick={() => pages.fetchNextPage()} disabled={pages.isFetchingNextPage}
              className="mt-2 w-full py-2 rounded-lg text-xs text-[var(--text-muted)] border border-[var(--border)] hover:text-[var(--text)] cursor-pointer">
              {pages.isFetchingNextPage ? "Завантаження…" : "Показати старіші"}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}

/** «Журнал проєкту» in a deal: the deal itself, its payments and payment schedule */
export function ProjectLog({ leadId }: { leadId: string }) {
  const [open, setOpen] = useState(false);
  const q = useAudit({ leadId }, open);
  return (
    <div className="mt-4 pt-3 border-t border-white/[0.05]">
      <button type="button" onClick={() => setOpen((v) => !v)} className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-[var(--text-dim)] hover:text-[var(--text)] cursor-pointer">
        <History size={11} /> Журнал проєкту {open ? "▴" : "▾"}
      </button>
      {open && <div className="mt-2 max-h-[50vh] overflow-y-auto">{q.isLoading ? <div className="text-xs text-[var(--text-dim)]">Завантаження…</div> : <AuditList entries={q.data ?? []} empty="Записів ще немає (журнал веде записи з 22.12.2026)" />}</div>}
    </div>
  );
}
