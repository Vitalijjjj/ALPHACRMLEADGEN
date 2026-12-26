"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Presentation, Save } from "lucide-react";
import { toast, toastError } from "@/components/ui/toast";
import { useCrmSettings } from "@/lib/useCrmSettings";
import KpPresetsEditor from "@/components/settings/KpPresetsEditor";
import type { KpSettings } from "@/lib/kp";

const TEMPLATE_SLIDES: [string, string][] = [["idea", "Ідея"], ["structure", "Структура"], ["blocks", "Блоки детально"], ["pages", "Додаткові сторінки"], ["feature", "Фішка ніші"], ["cases", "Схожі проєкти"], ["leads", "Заявки в Telegram"], ["why", "Чому AlphaDigital"], ["timeline", "Терміни"], ["price", "Вартість"], ["payment", "Оплата"], ["hosting", "Хостинг і підтримка"], ["later", "Далі, за потреби"], ["start", "Старт"]];
type PoolReview = { key: string; name: string; text: string; date: string; source: string; lang?: string };

const inp = "px-2 py-1.5 rounded-md bg-[var(--surface-2)] border border-[var(--border)] text-[13px] text-[var(--text)] outline-none focus:border-[var(--accent)]";

// Settings → «Зв'язок і КП» → the stage that publishes the КП, lifetime, AlphaDigital contacts on the last slide.
export default function KpSetting() {
  const q = useQuery({ queryKey: ["setting-kp"], queryFn: async (): Promise<KpSettings> => { const r = await fetch("/api/settings/kp"); if (!r.ok) throw new Error(String(r.status)); return r.json(); } });
  const { settings } = useCrmSettings();
  const pool = useQuery({ queryKey: ["setting-kp-pool"], queryFn: async (): Promise<{ reviews: PoolReview[] }> => { const r = await fetch("/api/settings/kp?pool=1"); if (!r.ok) throw new Error(String(r.status)); return r.json(); } });
  const [allReviews, setAllReviews] = useState(false);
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
      <div className="border-t border-white/[0.06] pt-3 space-y-2">
        <h4 className="text-xs font-semibold text-[var(--text)]">Шаблон КП — для всіх лідів</h4>
        <p className="text-[11px] text-[var(--text-dim)]">Вимкнений тут слайд у нових КП буде вимкнений (у КП конкретного ліда його можна ввімкнути). Слайд без даних не показується ніколи.</p>
        <div className="flex flex-wrap gap-x-3 gap-y-1.5">
          {TEMPLATE_SLIDES.map(([k, l]) => (
            <label key={k} className="flex items-center gap-1.5 text-xs text-[var(--text-muted)] cursor-pointer">
              <input type="checkbox" checked={!d.template.off.includes(k)} onChange={(e) => setD({ ...d, template: { ...d.template, off: e.target.checked ? d.template.off.filter((x) => x !== k) : [...d.template.off, k] } })} className="accent-[var(--accent)]" />{l}
            </label>
          ))}
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="grid gap-1 text-xs text-[var(--text-muted)]">Хостинг і підтримка, € на місяць
            <input className={inp} inputMode="decimal" value={d.template.hostingPrice} onChange={(e) => setD({ ...d, template: { ...d.template, hostingPrice: e.target.value.replace(/[^\d.,]/g, "").slice(0, 7) } })} placeholder="порожньо — слайда «Хостинг» немає" />
          </label>
          <label className="grid gap-1 text-xs text-[var(--text-muted)]">Що входить у хостинг (рядок — пункт; порожньо — стандартні пункти мовою КП)
            <textarea className={`${inp} min-h-[64px]`} value={d.template.hostingItems.join("\n")} onChange={(e) => setD({ ...d, template: { ...d.template, hostingItems: e.target.value.split("\n").slice(0, 8) } })} />
          </label>
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
            <span>Відгуки для КП: вибрано {d.template.reviews.length} з 10 (КП бере 2–3: спершу мовою КП, далі з тієї ж ніші; не вибрано — бере з усіх придатних)</span>
          </div>
          <p className="text-[11px] text-[var(--text-dim)]">Тут лише придатні: без цін, «шаблону», конкурентів і зауважень; довгі — обрізані по кінцю речення.</p>
          <div className="max-h-64 overflow-y-auto space-y-1 pr-1">
            {(pool.data?.reviews ?? []).filter((r) => allReviews || d.template.reviews.includes(r.key) || (pool.data?.reviews ?? []).indexOf(r) < 12).map((r) => {
              const on = d.template.reviews.includes(r.key);
              return (
                <label key={r.key} className={`flex gap-2 rounded-md border px-2 py-1.5 text-[11px] cursor-pointer ${on ? "border-[var(--accent)]/50 bg-[var(--accent)]/[0.06]" : "border-white/[0.06]"}`}>
                  <input type="checkbox" checked={on} disabled={!on && d.template.reviews.length >= 10} onChange={(e) => setD({ ...d, template: { ...d.template, reviews: e.target.checked ? [...d.template.reviews, r.key] : d.template.reviews.filter((x) => x !== r.key) } })} className="mt-0.5 accent-[var(--accent)]" />
                  <span className="text-[var(--text-muted)]"><b className="text-[var(--text)]">{r.name}</b> · {r.source === "google" ? "Google" : "месенджер"}{r.lang ? ` · ${r.lang.toUpperCase()}` : ""} — {r.text}</span>
                </label>
              );
            })}
          </div>
          {!allReviews && (pool.data?.reviews.length ?? 0) > 12 && <button type="button" className="text-[11px] text-[var(--accent)] underline cursor-pointer" onClick={() => setAllReviews(true)}>Показати всі придатні ({pool.data?.reviews.length})</button>}
        </div>
      </div>
      <div className="rounded-lg border border-white/[0.06] p-2.5">
        <KpPresetsEditor value={d.template.presets ?? {}} onChange={(presets) => setD({ ...d, template: { ...d.template, presets } })} />
      </div>
      <button type="button" disabled={JSON.stringify(d) === JSON.stringify(q.data)} onClick={save}
        className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[var(--accent)] text-xs font-medium text-black disabled:opacity-40 cursor-pointer"><Save size={13} /> Зберегти</button>
    </section>
  );
}
