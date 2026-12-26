"use client";

// «Можливі дублі»: групи лідів з однаковим телефоном / Telegram. По кожній — «Об’єднати» (обрати основний, підтвердити)
// або «Це різні люди» (група більше не показується, доки не з'явиться новий лід з тим самим контактом). Автозлиття немає.
import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Merge, UserX, Phone, Send, Loader2, Check, Undo2 } from "lucide-react";
import { useCrmSettings } from "@/lib/useCrmSettings";
import type { GroupView, MergedView } from "@/lib/possibleDuplicates";

const KEY = ["possible-duplicates"];
const day = (iso: string) => new Date(iso).toLocaleDateString("uk-UA", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Kyiv" });

async function post(url: string, body: unknown) {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "Не вдалося");
  return j;
}

export default function PossibleDuplicates() {
  const qc = useQueryClient();
  const { settings } = useCrmSettings();
  const q = useQuery({ queryKey: KEY, queryFn: async (): Promise<{ groups: GroupView[]; merged: MergedView[] }> => { const r = await fetch("/api/leads/possible-duplicates"); if (!r.ok) throw new Error(String(r.status)); return r.json(); } });
  const [main, setMain] = useState<Record<string, string>>({});
  const [confirm, setConfirm] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const drop = (key: string) => qc.setQueryData<{ groups: GroupView[]; merged: MergedView[] }>(KEY, (d) => (d ? { ...d, groups: d.groups.filter((g) => g.key !== key) } : d));
  const [undoAsk, setUndoAsk] = useState<string | null>(null);
  const merge = useMutation({
    mutationFn: (g: GroupView) => post("/api/leads/possible-duplicates/merge", { mainId: main[g.key] ?? g.suggested, ids: g.leads.map((l) => l.id), confirm: true }),
    onSuccess: (_r, g) => { const m = g.leads.find((l) => l.id === (main[g.key] ?? g.suggested)); setDone(`Об’єднано в #${m?.number}. Скасувати можна 30 днів — нижче, в «Об’єднані».`); setConfirm(null); drop(g.key); qc.invalidateQueries({ queryKey: KEY }); qc.invalidateQueries({ queryKey: ["leads"] }); },
  });
  const undo = useMutation({
    mutationFn: (id: string) => post("/api/leads/possible-duplicates/undo", { id }),
    onSuccess: (r) => { setDone(`Об’єднання скасовано: повернуто лідів — ${r.restored}`); setUndoAsk(null); qc.invalidateQueries({ queryKey: KEY }); qc.invalidateQueries({ queryKey: ["leads"] }); },
  });
  const merged = q.data?.merged ?? [];
  const dismiss = useMutation({
    mutationFn: (g: GroupView) => post("/api/leads/possible-duplicates/dismiss", { ids: g.leads.map((l) => l.id) }),
    onMutate: (g) => { const prev = qc.getQueryData(KEY); drop(g.key); return { prev }; },
    onError: (_e, _g, ctx) => { if (ctx?.prev) qc.setQueryData(KEY, ctx.prev); },
  });
  const stage = (status: string, funnelId: string | null) => {
    const f = settings.funnels.find((x) => x.id === funnelId) ?? settings.funnels[0];
    return f?.stages.find((s) => s.id === status) ?? null;
  };
  const groups = q.data?.groups ?? [];

  return (
    <div className="p-4 sm:p-6 max-w-5xl space-y-4">
      <div className="flex items-center gap-3">
        <Link href="/leads" className="p-2 rounded-lg hover:bg-white/[0.05] text-[var(--text-muted)]" aria-label="До лідів"><ArrowLeft size={16} /></Link>
        <h1 className="text-lg font-semibold">Можливі дублі</h1>
        {q.isSuccess && <span className="text-sm text-[var(--text-muted)]">{groups.length ? `${groups.length} груп` : ""}</span>}
      </div>
      <p className="text-sm text-[var(--text-muted)]">Ліди з однаковим телефоном або Telegram. Нічого не зливається саме: оберіть основний лід і натисніть «Об’єднати» — історія, розмови, чати, КП і оплати перейдуть до нього, інші ліди підуть в архів на 30 днів (їх можна повернути) і запис у журналі змін. «Це різні люди» — група більше не показується.</p>
      {done && <div className="text-sm flex items-center gap-2 text-[#4ade80]"><Check size={14} /> {done}</div>}
      {q.isLoading && <div className="text-sm text-[var(--text-muted)] flex items-center gap-2"><Loader2 size={14} className="animate-spin" /> Шукаю…</div>}
      {q.isError && <div className="text-sm text-[#f87171]">Не вдалося завантажити</div>}
      {q.isSuccess && !groups.length && <div className="text-sm text-[var(--text-muted)]">Можливих дублів немає.</div>}

      {groups.map((g) => {
        const chosen = main[g.key] ?? g.suggested;
        const can = g.leads.every((l) => l.canMerge);
        const busy = (merge.isPending && merge.variables?.key === g.key) || (dismiss.isPending && dismiss.variables?.key === g.key);
        const others = g.leads.filter((l) => l.id !== chosen);
        return (
          <section key={g.key} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 sm:p-4 space-y-3" aria-label="Група можливих дублів">
            <div className="text-xs text-[var(--text-muted)] flex items-center gap-2">
              {g.by.includes("phone") && <span className="flex items-center gap-1"><Phone size={12} /> однаковий телефон</span>}
              {g.by.includes("telegram") && <span className="flex items-center gap-1"><Send size={12} /> однаковий Telegram</span>}
            </div>
            <div className="space-y-1.5" role="radiogroup" aria-label="Основний лід">
              {g.leads.map((l) => {
                const s = stage(l.status, l.funnelId);
                return (
                  <label key={l.id} className={`flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg px-3 py-2 border cursor-pointer transition-colors ${l.id === chosen ? "border-[var(--accent)] bg-[var(--accent)]/10" : "border-white/[0.06] hover:bg-white/[0.03]"}`}>
                    <input type="radio" name={`main-${g.key}`} checked={l.id === chosen} onChange={() => setMain((m) => ({ ...m, [g.key]: l.id }))} className="accent-[var(--accent)]" />
                    <Link href={`/leads/${l.number}`} className="font-medium hover:underline" onClick={(e) => e.stopPropagation()}>#{l.number} {l.name}</Link>
                    {s && <span className="text-xs px-2 py-0.5 rounded-full" style={{ background: `${s.color}22`, color: s.color }}>{s.label}</span>}
                    <span className="text-xs text-[var(--text-muted)]">{[l.phone, l.telegram ? `tg ${l.telegram}` : null, l.email].filter(Boolean).join(" · ")}</span>
                    <span className="text-xs text-[var(--text-dim)] ml-auto">створено {day(l.createdAt)} · оплат {l.payments} · повідомлень {l.messages} · розмов {l.calls}</span>
                    {l.id === chosen && <span className="text-xs text-[var(--accent)]">основний</span>}
                  </label>
                );
              })}
            </div>
            {confirm === g.key ? (
              <div className="rounded-lg border border-[#f87171]/40 bg-[#f87171]/10 p-3 space-y-2 text-sm">
                <div>Об’єднати в <b>#{g.leads.find((l) => l.id === chosen)?.number}</b>? Ліди {others.map((l) => `#${l.number}`).join(", ")} піде <b>в архів на 30 днів</b> (потім — остаточно), їхні історію, розмови, чати, КП, справи й оплати — перенесено в основний. Порожні поля основного доповняться, телефони об’єднаються. Скасувати можна протягом 30 днів.</div>
                {merge.isError && merge.variables?.key === g.key && <div className="text-[#f87171]">{(merge.error as Error).message}</div>}
                <div className="flex gap-2">
                  <button type="button" disabled={busy} onClick={() => merge.mutate(g)} className="px-3 py-2 rounded-lg bg-[#f87171] text-black font-medium cursor-pointer disabled:opacity-50 flex items-center gap-1.5">{busy ? <Loader2 size={14} className="animate-spin" /> : <Merge size={14} />} Так, об’єднати</button>
                  <button type="button" onClick={() => setConfirm(null)} className="px-3 py-2 rounded-lg border border-[var(--border)] cursor-pointer">Скасувати</button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={!can || busy} title={can ? undefined : "Потрібне право змінювати й видаляти ліди цих воронок"} onClick={() => { setDone(null); setConfirm(g.key); }} className="px-3 py-2 rounded-lg text-sm flex items-center gap-1.5 cursor-pointer disabled:opacity-40" style={{ background: "var(--accent)" }}><Merge size={14} /> Об’єднати</button>
                <button type="button" disabled={busy} onClick={() => dismiss.mutate(g)} className="px-3 py-2 rounded-lg text-sm border border-[var(--border)] flex items-center gap-1.5 cursor-pointer hover:bg-white/[0.05] disabled:opacity-40"><UserX size={14} /> Це різні люди</button>
                {dismiss.isError && dismiss.variables?.key === g.key && <span className="text-sm text-[#f87171]">{(dismiss.error as Error).message}</span>}
              </div>
            )}
          </section>
        );
      })}

      {merged.length > 0 && (
        <section className="space-y-2 pt-2" aria-label="Об’єднані">
          <h2 className="text-sm font-semibold">Об’єднані <span className="font-normal text-[var(--text-muted)]">— в архіві 30 днів, потім видаляються остаточно</span></h2>
          {merged.map((m) => (
            <div key={m.id} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>{m.numbers.map((n, i) => `#${n} ${m.names[i] ?? ""}`).join(", ")} → <Link href={`/leads/${m.mainNumber}`} className="hover:underline">#{m.mainNumber} {m.mainName}</Link></span>
              <span className="text-xs text-[var(--text-dim)]">об’єднано з #{m.mainNumber} · {day(m.at)} · {m.actor} · видалиться {day(m.purgeAt)}</span>
              {undoAsk === m.id ? (
                <span className="ml-auto flex items-center gap-2">
                  <span className="text-xs">Повернути ліди й перенесені записи?</span>
                  <button type="button" disabled={undo.isPending} onClick={() => undo.mutate(m.id)} className="px-2.5 py-1.5 rounded-md text-xs cursor-pointer disabled:opacity-50" style={{ background: "var(--accent)" }}>{undo.isPending ? <Loader2 size={12} className="animate-spin" /> : "Так, скасувати"}</button>
                  <button type="button" onClick={() => setUndoAsk(null)} className="px-2.5 py-1.5 rounded-md text-xs border border-[var(--border)] cursor-pointer">Ні</button>
                </span>
              ) : (
                <button type="button" onClick={() => { setDone(null); setUndoAsk(m.id); }} className="ml-auto px-2.5 py-1.5 rounded-md text-xs border border-[var(--border)] flex items-center gap-1.5 cursor-pointer hover:bg-white/[0.05]"><Undo2 size={12} /> Скасувати об’єднання</button>
              )}
              {undo.isError && undo.variables === m.id && <span className="w-full text-xs text-[#f87171]">{(undo.error as Error).message}</span>}
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
