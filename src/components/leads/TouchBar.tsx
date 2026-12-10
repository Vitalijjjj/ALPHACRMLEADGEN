"use client";

// «Касання» strip under the stage bar (Кваліфікація / Зустріч проведена):
// three slots — each «Не відповів» fills one; after the 3rd the lead is offered to go to «НДЗ».
import { useState } from "react";
import { PhoneMissed, Undo2, ArrowRight, XCircle } from "lucide-react";
import { toast } from "@/components/ui/toast";
import { TOUCH_MAX, touchesOf } from "@/lib/touches";

const fmt = (iso: string) => {
  const d = new Date(iso);
  const today = new Date().toDateString() === d.toDateString();
  const time = d.toLocaleTimeString("uk-UA", { hour: "2-digit", minute: "2-digit" });
  return today ? `сьогодні ${time}` : `${d.toLocaleDateString("uk-UA", { day: "2-digit", month: "2-digit" })} ${time}`;
};

export default function TouchBar({ lead, canEdit, ndz, onChanged, onNdz, onLoss }: {
  lead: { id: string; status: string; customFields?: unknown };
  canEdit: boolean;
  ndz: { label: string; color: string } | null; // the funnel's «НДЗ» stage, if it has one
  onChanged: () => void;
  onNdz: () => void;
  onLoss: () => void;
}) {
  const stored = touchesOf(lead);
  const [local, setLocal] = useState<{ key: string; at: string[] } | null>(null);
  const key = `${lead.status}|${stored.join()}`;
  const at = local && local.key === key ? local.at : stored;
  const [busy, setBusy] = useState(false);
  const done = at.length >= TOUCH_MAX;

  async function send(undo: boolean) {
    if (busy) return;
    setBusy(true);
    const next = undo ? at.slice(0, -1) : [...at, new Date().toISOString()];
    setLocal({ key, at: next });
    try {
      const res = await fetch(`/api/leads/${lead.id}/touch`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ undo }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error ?? "Не вдалося зберегти");
      if (!undo && next.length < TOUCH_MAX) toast({ kind: "info", title: `Касання ${next.length}/${TOUCH_MAX}`, text: "Не відповів — записано в історію" });
      onChanged();
    } catch (e) {
      setLocal(null);
      toast({ kind: "error", title: "Касання", text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  const tone = done ? "#fb923c" : "var(--accent)";
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border px-3 py-2"
      style={{ borderColor: done ? "rgba(251,146,60,0.35)" : "var(--border)", background: done ? "rgba(251,146,60,0.06)" : "rgba(255,255,255,0.02)" }}>
      <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">Касання</span>

      {/* three slots: filled = «не відповів» with its time */}
      <div className="flex items-center gap-1.5">
        {Array.from({ length: TOUCH_MAX }, (_, i) => {
          const t = at[i];
          return (
            <span key={i} title={t ? `Касання ${i + 1}: не відповів · ${fmt(t)}` : `Касання ${i + 1}`}
              className="flex items-center gap-1 h-6 rounded-md px-1.5 text-[11px] tabular-nums transition-colors"
              style={t ? { background: done ? "rgba(251,146,60,0.15)" : "rgba(201,140,10,0.15)", color: tone } : { background: "rgba(255,255,255,0.04)", color: "var(--text-dim)" }}>
              <b>{i + 1}</b>
              {t && <span className="hidden sm:inline opacity-80">{fmt(t)}</span>}
            </span>
          );
        })}
      </div>

      {canEdit && (
        <div className="flex items-center gap-1.5 ml-auto">
          {at.length > 0 && (
            <button onClick={() => send(true)} disabled={busy} title="Скасувати останнє касання"
              className="w-7 h-7 grid place-items-center rounded-md text-[var(--text-dim)] hover:text-[var(--text)] hover:bg-white/[0.06] cursor-pointer disabled:opacity-50">
              <Undo2 size={13} />
            </button>
          )}
          {!done ? (
            <button onClick={() => send(false)} disabled={busy}
              className="flex items-center gap-1.5 h-7 px-2.5 rounded-md text-xs font-medium cursor-pointer disabled:opacity-50 transition-colors"
              style={{ background: "rgba(201,140,10,0.14)", color: "var(--accent)" }}>
              <PhoneMissed size={13} /> Не відповів
            </button>
          ) : (
            <>
              {ndz && (
                <button onClick={onNdz} className="flex items-center gap-1.5 h-7 px-2.5 rounded-md text-xs font-semibold text-black cursor-pointer" style={{ background: ndz.color }}>
                  В «{ndz.label}» <ArrowRight size={13} />
                </button>
              )}
              <button onClick={onLoss} title="Закрити як програш"
                className="flex items-center gap-1 h-7 px-2 rounded-md text-xs text-[var(--text-muted)] hover:text-red-400 hover:bg-white/[0.05] cursor-pointer">
                <XCircle size={13} /> Програш
              </button>
            </>
          )}
        </div>
      )}
      {done && <span className="basis-full text-[11px] text-[#fb923c]">{TOUCH_MAX} касання без відповіді — переведи в «{ndz?.label ?? "НДЗ"}», там далі підуть пуші</span>}
    </div>
  );
}
