"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Presentation, Save } from "lucide-react";
import { toast, toastError } from "@/components/ui/toast";
import { useCrmSettings } from "@/lib/useCrmSettings";
import type { KpSettings } from "@/lib/kp";

const inp = "px-2 py-1.5 rounded-md bg-[var(--surface-2)] border border-[var(--border)] text-[13px] text-[var(--text)] outline-none focus:border-[var(--accent)]";

// Settings → «Зв'язок і КП» → the stage that publishes the КП, lifetime, AlphaDigital contacts on the last slide.
export default function KpSetting() {
  const q = useQuery({ queryKey: ["setting-kp"], queryFn: async (): Promise<KpSettings> => { const r = await fetch("/api/settings/kp"); if (!r.ok) throw new Error(String(r.status)); return r.json(); } });
  const { settings } = useCrmSettings();
  const [d, setD] = useState<KpSettings | null>(null);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- local draft from the loaded setting
  useEffect(() => { if (q.data && !d) setD(q.data); }, [q.data, d]);
  if (!d || !q.data) return null;
  const stages = settings.funnels[0]?.stages.filter((s) => s.kind === "active") ?? [];
  async function save() {
    try {
      const r = await fetch("/api/settings/kp", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(d) });
      const j = await r.json(); if (!r.ok) throw new Error(j.error ?? String(r.status));
      setD(j); q.refetch(); toast({ kind: "success", title: "КП", text: "Збережено", duration: 1500 });
    } catch (e) { toastError(e instanceof Error ? e.message : String(e)); }
  }
  return (
    <section className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-3 sm:p-4 space-y-3">
      <div className="flex items-center gap-2"><Presentation size={16} className="text-[var(--accent)]" /><h3 className="text-sm font-semibold text-[var(--text)]">КП-презентація</h3></div>
      <p className="text-xs text-[var(--text-muted)]">Перенос ліда на цю стадію збирає КП і кладе її на сайт (alphadigitalua.com/kp/…). Клієнту посилання надсилаєш ти сам.</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="grid gap-1 text-xs text-[var(--text-muted)]">Стадія «КП»
          <select className={inp} value={d.stageId} onChange={(e) => setD({ ...d, stageId: e.target.value })}>{stages.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select>
        </label>
        <label className="grid gap-1 text-xs text-[var(--text-muted)]">Термін дії за замовчуванням, днів
          <input className={inp} type="number" min={1} max={365} value={d.ttlDays} onChange={(e) => setD({ ...d, ttlDays: Number(e.target.value) })} />
        </label>
        <label className="grid gap-1 text-xs text-[var(--text-muted)]">Телефон на слайді «Наступний крок»
          <input className={inp} value={d.phone} onChange={(e) => setD({ ...d, phone: e.target.value })} />
        </label>
        <label className="grid gap-1 text-xs text-[var(--text-muted)]">Telegram (нік, без @)
          <input className={inp} value={d.telegram} onChange={(e) => setD({ ...d, telegram: e.target.value })} placeholder="порожньо — кнопки не буде" />
        </label>
        <label className="grid gap-1 text-xs text-[var(--text-muted)]">WhatsApp (номер)
          <input className={inp} value={d.whatsapp} onChange={(e) => setD({ ...d, whatsapp: e.target.value })} placeholder="порожньо — кнопки не буде" />
        </label>
      </div>
      <button type="button" disabled={JSON.stringify(d) === JSON.stringify(q.data)} onClick={save}
        className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[var(--accent)] text-xs font-medium text-black disabled:opacity-40 cursor-pointer"><Save size={13} /> Зберегти</button>
    </section>
  );
}
