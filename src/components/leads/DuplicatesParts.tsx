"use client";

// Lead card, duplicates (switch «leadDuplicates» on): the chronology of inquiries, the «Дубль» / related banner, the kind of a link.
import { ArrowRight, CopyCheck, Link2, MessageSquarePlus, UserRound } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { REL_KINDS, REL_LABEL, type RelKind } from "@/lib/leadRelations";

export interface DupInquiry {
  id: string; kind: "initial" | "repeat"; at: string; source: string | null; sourceDetail: string | null;
  siteLeadId: string; tech: Record<string, string>; text: string; via: string; synthesized?: boolean;
}
export interface DupRelation { otherId: string; number: number; kind: RelKind | string; by: string; role: "related" | "main"; label: string }
export interface DupData { inquiries: DupInquiry[]; relations: DupRelation[] }

/** null while loading or when the switch is off — then nothing new is shown */
export function useLeadDuplicates(leadId: string) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["lead-dup", leadId],
    staleTime: 15_000,
    refetchOnWindowFocus: false,
    queryFn: async (): Promise<(DupData & { enabled: true }) | { enabled: false }> => {
      const res = await fetch(`/api/leads/${leadId}/duplicates`);
      if (!res.ok) return { enabled: false };
      return res.json();
    },
  });
  const data: DupData | null = q.data && q.data.enabled ? q.data : null;
  return { data, reload: () => qc.invalidateQueries({ queryKey: ["lead-dup", leadId] }), relOf: (otherId: string) => data?.relations.find((r) => r.otherId === otherId) ?? null };
}

const field = "px-2 py-1.5 rounded-lg bg-[var(--surface-2)] border border-[var(--border)] text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]";
/** «Тип зв'язку» for a new link */
export function KindSelect({ value, onChange }: { value: RelKind; onChange: (k: RelKind) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value as RelKind)} aria-label="Тип зв'язку" title="Тип зв'язку" className={`${field} cursor-pointer`}>
      {REL_KINDS.map((k) => <option key={k} value={k}>{REL_LABEL[k]}</option>)}
    </select>
  );
}

/** «Дубль · основна угода #N» at the top of the card (and the other way round for the main lead) */
export function DuplicateBanner({ data, onOpen }: { data: DupData; onOpen: (id: string) => void }) {
  const dupOf = data.relations.filter((r) => r.kind === "duplicate" && r.role === "related");
  const dups = data.relations.filter((r) => r.kind === "duplicate" && r.role === "main");
  const prev = data.relations.filter((r) => (r.kind === "repeat_sale" || r.kind === "after_loss") && r.role === "related");
  if (!dupOf.length && !dups.length && !prev.length) return null;
  const open = (r: DupRelation) => (
    <button key={r.otherId} onClick={() => onOpen(r.otherId)} className="inline-flex items-center gap-1 font-semibold text-[var(--accent)] hover:underline cursor-pointer">#{r.number}<ArrowRight size={11} /></button>
  );
  return (
    <div className="space-y-1.5">
      {dupOf.map((r) => (
        <div key={r.otherId} className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border border-[#f59e0b]/30 bg-[#f59e0b]/[0.06] text-sm text-[var(--text)]">
          <CopyCheck size={15} className="text-[#f59e0b] shrink-0" />
          <span className="font-semibold">Дубль</span><span className="text-[var(--text-muted)]">· основна угода</span>{open(r)}
        </div>
      ))}
      {prev.map((r) => (
        <div key={r.otherId} className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border border-[var(--accent)]/30 bg-[var(--accent)]/[0.06] text-sm text-[var(--text)]">
          <UserRound size={15} className="text-[var(--accent)] shrink-0" />
          <span className="font-semibold">{REL_LABEL[r.kind as RelKind]}</span><span className="text-[var(--text-muted)]">· попередня угода клієнта</span>{open(r)}
        </div>
      ))}
      {dups.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3.5 py-2.5 rounded-xl border border-white/[0.08] bg-white/[0.02] text-sm text-[var(--text)]">
          <Link2 size={15} className="text-[var(--text-muted)] shrink-0" />
          <span className="text-[var(--text-muted)]">Дублі цієї угоди:</span>{dups.map(open)}
        </div>
      )}
    </div>
  );
}

const kyiv = (iso: string) => new Date(iso).toLocaleString("uk-UA", { timeZone: "Europe/Kyiv", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
const MARKS = ["gclid", "gbraid", "wbraid"] as const;

/** «Звернення»: every request of this person on this lead, oldest first — source, campaign, marks (gclid / UTM / site_lead_id), what was written */
export function InquiryTimeline({ inquiries }: { inquiries: DupInquiry[] }) {
  if (!inquiries.length) return null;
  const repeats = inquiries.filter((i) => i.kind === "repeat").length;
  return (
    <section className="rounded-xl border border-white/[0.06] bg-white/[0.02] px-4 pt-3 pb-3">
      <div className="flex items-center justify-between pb-2 mb-2 border-b border-white/[0.05]">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">Звернення</h3>
        <span className="text-[11px] text-[var(--text-dim)]">{inquiries.length} · повторних {repeats}</span>
      </div>
      <ol className="relative space-y-3">
        <span className="absolute left-[5px] top-1.5 bottom-1.5 w-px bg-white/[0.1]" />
        {inquiries.map((i) => {
          const marks = [...MARKS.filter((k) => i.tech[k]).map((k) => k), ...(i.tech.utm_source ? [`utm: ${i.tech.utm_source}${i.tech.utm_medium ? ` / ${i.tech.utm_medium}` : ""}`] : []), ...(i.tech.utm_campaign ? [`кампанія: ${i.tech.utm_campaign}`] : [])];
          return (
            <li key={i.id} className="relative pl-5">
              <span className={`absolute left-0 top-1.5 w-[11px] h-[11px] rounded-full border-2 ${i.kind === "repeat" ? "bg-[var(--accent)] border-[var(--accent)]" : "bg-[var(--surface)] border-white/30"}`} />
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                <span className="font-medium text-[var(--text)] tabular-nums">{kyiv(i.at)}</span>
                <span className={`px-1.5 py-0.5 rounded text-[10px] ${i.kind === "repeat" ? "bg-[var(--accent-subtle)] text-[var(--accent)]" : "bg-white/[0.06] text-[var(--text-muted)]"}`}>
                  {i.kind === "repeat" ? <><MessageSquarePlus size={10} className="inline mr-1 -mt-0.5" />Повторне звернення</> : "Перше звернення"}
                </span>
                <span data-private="source" className="text-[var(--text-muted)]">{[i.source, i.sourceDetail].filter(Boolean).join(" · ") || "—"}</span>
              </div>
              {(marks.length > 0 || i.siteLeadId) && (
                <div className="mt-1 flex flex-wrap gap-1">
                  {marks.map((m) => <span key={m} className="px-1.5 py-0.5 rounded bg-white/[0.05] text-[10px] text-[var(--text-muted)]">{m}</span>)}
                  {i.siteLeadId && <span className="px-1.5 py-0.5 rounded bg-white/[0.05] text-[10px] text-[var(--text-dim)] tabular-nums">заявка {i.siteLeadId}</span>}
                </div>
              )}
              {i.text && <div data-private="contacts" className="mt-1 text-xs text-[var(--text-muted)] whitespace-pre-wrap break-words">{i.text}</div>}
              {i.synthesized && <div className="mt-0.5 text-[10px] text-[var(--text-dim)]">зібрано з картки (лід створено до ввімкнення)</div>}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
