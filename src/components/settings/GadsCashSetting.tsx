"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Wallet } from "lucide-react";
import { ask } from "@/components/ui/dialogs";
import { toast, toastError } from "@/components/ui/toast";

const KEY = ["setting-gads-cash"];
type Preview = { off?: true; error?: string; days?: number; created?: number; updated?: number; deleted?: number; uah?: number; manualDays?: string[] };
type Data = { enabled: boolean; accountId: string; from: string; accounts: { id: string; name: string; currency: string }[]; preview?: Preview };
const sel = "px-2 py-1 rounded-md bg-[var(--surface-2)] border border-[var(--border)] text-xs text-[var(--text)] outline-none focus:border-[var(--accent)] [color-scheme:dark]";

// Settings (owner): «Витрати Google Ads у кешфлоу» — Setting «gadsCash». Off by default (the spend is entered by hand today).
export default function GadsCashSetting() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: KEY, queryFn: async (): Promise<Data> => { const r = await fetch("/api/settings/gads-cash"); if (!r.ok) throw new Error(String(r.status)); return r.json(); } });
  const [busy, setBusy] = useState(false);
  const d = q.data;
  const p = d?.preview;

  async function save(next: Partial<Data>) {
    if (!d) return;
    const value = { enabled: d.enabled, accountId: d.accountId, from: d.from, ...next };
    if (next.enabled && !(await ask(
      `Щодня після імпорту «Google → CRM» витрати Google Ads записуватимуться в кешфлоу («Реклама / Google Ads») по днях і кампаніях. Дні, де вже є ручна витрата Google Ads, не чіпаються. Зараз: ${p?.days ?? 0} днів, ${(p?.uah ?? 0).toLocaleString("uk-UA")} ₴. Увімкнути?`,
      { title: "Витрати Google Ads у кешфлоу", confirmLabel: "Увімкнути" },
    ))) return;
    setBusy(true);
    qc.setQueryData(KEY, { ...d, ...value }); // optimistic
    try {
      const r = await fetch("/api/settings/gads-cash", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(value) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error ?? String(r.status));
      toast({ kind: "success", title: "Витрати Google Ads", text: j.sync?.error ?? (value.enabled ? `Записано: ${j.sync?.created ?? 0} нових, ${j.sync?.updated ?? 0} виправлено` : "Збережено") });
    } catch (e) {
      qc.setQueryData(KEY, d);
      toastError(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
      qc.invalidateQueries({ queryKey: KEY });
    }
  }

  const on = d?.enabled === true;
  return (
    <section className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-4 flex flex-wrap items-start gap-3" aria-label="Витрати Google Ads у кешфлоу">
      <Wallet size={14} className="text-[var(--text-dim)] mt-0.5" />
      <div className="flex-1 min-w-[240px]">
        <div className="text-[13px] font-medium text-[var(--text)]">Витрати Google Ads у кешфлоу</div>
        <p className="text-xs text-[var(--text-muted)] mt-1 max-w-2xl">
          Як «FB → CRM»: витрати з аркуша «Google → CRM» (по днях і кампаніях, у гривнях за курсом НБУ) самі потрапляють у кешфлоу «Реклама / Google Ads»,
          тож «Реклама → Контекст» і ціна ліда рахують їх без ручного вводу. День із ручною витратою Google Ads лишається ручним (без подвійного обліку).
        </p>
        {d && (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
            <label className="flex items-center gap-1.5">Рахунок
              <select className={sel} value={d.accountId} disabled={busy} onChange={(e) => save({ accountId: e.target.value })} aria-label="Рахунок для витрат Google Ads">
                <option value="">— вибери —</option>
                {d.accounts.map((a) => <option key={a.id} value={a.id}>{a.name} · {a.currency}</option>)}
              </select>
            </label>
            <label className="flex items-center gap-1.5">з дати
              <input type="date" className={sel} value={d.from} disabled={busy} onChange={(e) => save({ from: e.target.value })} aria-label="З якої дати писати витрати" />
            </label>
            {p && !p.error && !p.off && (
              <span>Буде в кешфлоу: {p.days} дн. · {(p.uah ?? 0).toLocaleString("uk-UA")} ₴{p.manualDays?.length ? ` · ${p.manualDays.length} дн. лишаються ручними` : ""}</span>
            )}
            {p?.error && <span className="text-amber-300">{p.error}</span>}
          </div>
        )}
      </div>
      <button type="button" role="switch" aria-checked={on} disabled={busy || q.isLoading || (!on && !d?.accountId)}
        onClick={() => save({ enabled: !on })} title={!d?.accountId ? "Спершу вибери рахунок" : undefined}
        className="flex items-center gap-2 cursor-pointer group disabled:opacity-50 disabled:cursor-not-allowed">
        <span className="w-8 h-[18px] rounded-full relative transition-colors" style={{ background: on ? "var(--accent)" : "var(--surface-2)", border: "1px solid var(--border)" }}>
          <span className="absolute top-[1px] w-[14px] h-[14px] rounded-full bg-white transition-all" style={{ left: on ? 15 : 1 }} />
        </span>
        <span className="text-xs text-[var(--text-muted)] group-hover:text-[var(--text)]">{q.isLoading ? "…" : on ? "Увімкнено" : "Вимкнено"}</span>
      </button>
    </section>
  );
}
