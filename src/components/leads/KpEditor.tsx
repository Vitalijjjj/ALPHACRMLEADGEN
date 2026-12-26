"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Copy, Download, Eye, EyeOff, Plus, RotateCcw, Sparkles, Trash2, X } from "lucide-react";
import { toastError } from "@/components/ui/toast";

type EdSlide = { id: string; type: string; label: string; on: boolean; edited: boolean; aiNew: boolean; hasAi: boolean; copy: boolean; empty: boolean; items: string[] | null };
type Editor = { theme: { kind: "alpha" | "brand"; accent: string; font: string }; lang: string; slides: EdSlide[] };
const LIST_TYPES = ["idea", "structure", "pages", "feature", "cases", "leads", "why", "timeline", "price", "payment", "hosting", "later"];
const ib = "p-1.5 rounded-md text-[var(--text-dim)] hover:text-[var(--text)] hover:bg-white/[0.06] transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-default";
const btn = "flex items-center gap-1.5 px-3 py-2 sm:py-1.5 rounded-lg border border-white/[0.1] text-xs text-[var(--text)] hover:bg-white/[0.06] transition-colors cursor-pointer disabled:opacity-40";

// «КП» tab → the deck editor: slides on the left (on / off, order, copy, «Скинути до AI-версії», «є новіша AI-версія»),
// the chosen slide on the right — click a text to edit it in place (Enter saves, Esc cancels). The owner's edits are never
// overwritten by a new AI analysis: a changed AI version only asks «Оновити з нової розмови?» for that slide.
export default function KpEditor({ leadId, canEdit, children }: { leadId: string; canEdit: boolean; children?: React.ReactNode }) {
  const qc = useQueryClient();
  const key = ["lead-kp-doc", leadId];
  const q = useQuery({ queryKey: key, queryFn: async (): Promise<Editor> => { const r = await fetch(`/api/leads/${leadId}/kp/doc`); if (!r.ok) throw new Error(String(r.status)); return r.json(); } });
  const [sel, setSel] = useState<string | null>(null);
  const [html, setHtml] = useState("");
  const [busy, setBusy] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const loaded = !!q.data;
  const [scale, setScale] = useState(0.5);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setScale(e.contentRect.width / 1280));
    ro.observe(el);
    return () => ro.disconnect();
  }, [loaded]); // the box exists once the editor has loaded
  const slides = q.data?.slides ?? [];
  const cur = slides.find((s) => s.id === sel) ?? slides[0] ?? null;
  const curId = cur?.id ?? null;

  const loadSlide = useCallback(async (id: string | null) => {
    if (!id) return;
    const r = await fetch(`/api/leads/${leadId}/kp/preview?mode=${canEdit ? "edit" : "preview"}&slide=${encodeURIComponent(id)}`);
    setHtml(await r.text());
  }, [leadId, canEdit]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- the slide HTML follows the selection
  useEffect(() => { void loadSlide(curId); }, [curId, q.dataUpdatedAt, loadSlide]);

  const op = useCallback(async (body: Record<string, unknown>) => {
    setBusy(true);
    try {
      const r = await fetch(`/api/leads/${leadId}/kp/doc`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error ?? String(r.status));
      qc.setQueryData(key, j);
      void qc.invalidateQueries({ queryKey: ["lead-kp", leadId] });
    } catch (e) { toastError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leadId, qc]);

  // edits from the slide (sandboxed iframe → postMessage); only messages of OUR frame are taken
  useEffect(() => {
    function onMsg(e: MessageEvent) {
      if (!frame.current || e.source !== frame.current.contentWindow) return;
      const d = e.data as { kp?: string; s?: string; f?: string; v?: string };
      if (d?.kp === "edit" && typeof d.s === "string" && typeof d.f === "string") void op({ op: "set", id: d.s, f: d.f, v: String(d.v ?? "") });
    }
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, [op]);

  if (!q.data) return <p className="text-xs text-[var(--text-dim)]">Завантаження КП…</p>;
  const th = q.data.theme;
  const idx = cur ? slides.findIndex((s) => s.id === cur.id) : -1;
  const shown = slides.filter((s) => s.on && !s.empty);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <a className={btn} href={`/api/leads/${leadId}/kp/preview`} target="_blank" rel="noopener noreferrer"><Eye size={13} /> Прев&apos;ю</a>
        <a className={btn} href={`/api/leads/${leadId}/kp/preview?mode=print`} target="_blank" rel="noopener noreferrer" title="Відкриється друк: «Зберегти як PDF», 16:9"><Download size={13} /> Скачати PDF</a>
        {children}
        <span className="ml-auto text-[11px] text-[var(--text-dim)]">У КП потрапить слайдів: {shown.length}</span>
      </div>
      {canEdit && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
          <span>Тема</span>
          <div role="radiogroup" aria-label="Тема КП" className="flex gap-1">
            {([["alpha", "AlphaDigital"], ["brand", "Під бренд клієнта"]] as const).map(([k, l]) => (
              <button key={k} type="button" role="radio" aria-checked={th.kind === k} disabled={busy} onClick={() => th.kind !== k && op({ op: "theme", theme: { kind: k } })}
                className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${th.kind === k ? "bg-[var(--accent)] text-white" : "border border-white/[0.1] hover:bg-white/[0.06]"}`}>{l}</button>
            ))}
          </div>
          {th.kind === "brand" && (
            <>
              <label className="flex items-center gap-1.5">Акцент <input type="color" defaultValue={th.accent} key={th.accent} onBlur={(e) => e.target.value.toLowerCase() !== th.accent.toLowerCase() && op({ op: "theme", theme: { accent: e.target.value } })} className="h-7 w-9 rounded border border-white/[0.1] bg-transparent cursor-pointer" /></label>
              <label className="flex items-center gap-1.5">Шрифт заголовків <input defaultValue={th.font} key={th.font} placeholder="напр. Cormorant Garamond" onBlur={(e) => e.target.value.trim() !== th.font && op({ op: "theme", theme: { font: e.target.value.trim() } })} className="w-48 px-2 py-1 rounded-md bg-[var(--surface-2)] border border-[var(--border)] text-[12px] text-[var(--text)] outline-none focus:border-[var(--accent)]" /></label>
            </>
          )}
        </div>
      )}
      <div className="grid gap-3 lg:grid-cols-[230px_1fr]">
        <ol className="space-y-0.5 max-h-[560px] overflow-y-auto pr-1" aria-label="Слайди КП"
          onKeyDown={(e) => { if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); const j = Math.max(0, Math.min(slides.length - 1, idx + (e.key === "ArrowDown" ? 1 : -1))); setSel(slides[j].id); } }}>
          {slides.map((s) => {
            const n = shown.findIndex((x) => x.id === s.id) + 1;
            return (
              <li key={s.id}>
                <button type="button" onClick={() => setSel(s.id)} aria-current={cur?.id === s.id}
                  className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-left text-xs transition-colors cursor-pointer ${cur?.id === s.id ? "bg-[var(--accent)]/15 text-[var(--text)]" : "text-[var(--text-muted)] hover:bg-white/[0.04]"} ${!s.on || s.empty ? "opacity-55" : ""}`}>
                  <span className="w-5 shrink-0 text-[10px] tabular-nums text-[var(--text-dim)]">{n ? String(n).padStart(2, "0") : "—"}</span>
                  <span className="min-w-0 flex-1 truncate">{s.label}{s.copy ? " (копія)" : ""}</span>
                  {s.aiNew && <Sparkles size={12} className="shrink-0 text-amber-300" aria-label="є новіша AI-версія" />}
                  {s.edited && !s.copy && <span className="shrink-0 text-[9px] uppercase tracking-wide text-[var(--accent)]">ред.</span>}
                  {s.empty && <span className="shrink-0 text-[9px] text-[var(--text-dim)]">порожній</span>}
                  {!s.on && <EyeOff size={11} className="shrink-0" aria-label="вимкнено" />}
                </button>
              </li>
            );
          })}
        </ol>
        <div className="min-w-0 space-y-2">
          {cur && canEdit && (
            <div className="flex flex-wrap items-center gap-1">
              <button type="button" className={ib} disabled={busy} title={cur.on ? "Вимкнути слайд" : "Увімкнути слайд"} onClick={() => op({ op: "toggle", id: cur.id, on: !cur.on })}>{cur.on ? <EyeOff size={14} /> : <Eye size={14} />}</button>
              <button type="button" className={ib} disabled={busy || idx <= 0} title="Вище" onClick={() => op({ op: "move", id: cur.id, dir: -1 })}><ArrowUp size={14} /></button>
              <button type="button" className={ib} disabled={busy || idx >= slides.length - 1} title="Нижче" onClick={() => op({ op: "move", id: cur.id, dir: 1 })}><ArrowDown size={14} /></button>
              <button type="button" className={ib} disabled={busy} title="Дублювати слайд" onClick={() => op({ op: "dup", id: cur.id })}><Copy size={14} /></button>
              {cur.edited && cur.hasAi && <button type="button" className={`${ib} flex items-center gap-1 text-[11px]`} disabled={busy} title="Скинути до AI-версії" onClick={() => confirm("Повернути AI-версію цього слайда? Ваші правки на ньому зникнуть.") && op({ op: "reset", id: cur.id })}><RotateCcw size={13} /> Скинути до AI-версії</button>}
              {cur.copy && <button type="button" className={`${ib} hover:!text-red-400`} disabled={busy} title="Видалити копію" onClick={() => op({ op: "remove", id: cur.id })}><Trash2 size={14} /></button>}
              <span className="ml-auto text-[11px] text-[var(--text-dim)]">{cur.empty ? "Слайд без даних — у КП не потрапить" : !cur.on ? "Вимкнено — у КП не потрапить" : "Клік по тексту — редагувати · Enter — зберегти · Esc — скасувати"}</span>
            </div>
          )}
          {cur?.aiNew && canEdit && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-500/25 bg-amber-500/[0.06] p-2 text-xs text-amber-200">
              <Sparkles size={13} /> Є новіша AI-версія з розмови. Оновити з нової розмови?
              <button type="button" className={btn} disabled={busy} onClick={() => op({ op: "acceptAi", id: cur.id })}>Оновити</button>
              <button type="button" className={btn} disabled={busy} onClick={() => op({ op: "keepMine", id: cur.id })}>Залишити мою</button>
            </div>
          )}
          <div ref={box} className="relative w-full overflow-hidden rounded-lg border border-white/[0.08] bg-[#E9ECF3]" style={{ aspectRatio: "16 / 9" }}>
            {/* the slide is laid out at 1280×720 (its PDF / desktop size) and scaled to the box — a narrow box must not switch it to
                the phone layout. Sandboxed: scripts for in-place editing only, no access to the CRM page */}
            <iframe ref={frame} title="Слайд КП" sandbox="allow-scripts" srcDoc={html} className="absolute left-0 top-0 border-0 origin-top-left"
              style={{ width: 1280, height: 720, transform: `scale(${scale})` }} />
          </div>
          {cur && canEdit && cur.items && LIST_TYPES.includes(cur.type) && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-[var(--text-dim)]">{cur.type === "structure" ? "Блоки:" : "Пункти:"}</span>
              {cur.items.map((t, j) => (
                <span key={j} className="flex items-center gap-1 rounded-md border border-white/[0.08] bg-white/[0.02] pl-2 pr-0.5 py-0.5 text-[11px] text-[var(--text-muted)]">
                  <span className="max-w-[160px] truncate">{t || "порожній"}</span>
                  <button type="button" className="p-0.5 rounded hover:text-red-400 cursor-pointer" disabled={busy} aria-label={`Прибрати «${t}»`} onClick={() => op({ op: "delItem", id: cur.id, at: j })}><X size={11} /></button>
                </span>
              ))}
              <button type="button" className={`${btn} !py-1`} disabled={busy} onClick={() => op({ op: "addItem", id: cur.id })}><Plus size={12} /> {cur.type === "structure" ? "блок" : "пункт"}</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
