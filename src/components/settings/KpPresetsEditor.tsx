"use client";

// «Шаблон КП» → заготовки для 5 типів сайту (uk / pl). Порожнє поле = стандартний текст; «Скинути» прибирає правки типу й мови.
// КП бере заготовку, коли в розмові цього немає; AI-бот отримує її разом із транскриптом і підлаштовує під розмову.
import { useState } from "react";
import { RotateCcw } from "lucide-react";
import { DEFAULT_PRESETS, PRESET_LABEL, PRESET_TYPES, type KpPreset, type PresetLang, type PresetOverrides, type PresetType } from "@/lib/kpPresets";

const inp = "w-full px-2 py-1.5 rounded-md bg-[var(--surface-2)] border border-[var(--border)] text-[12px] text-[var(--text)] outline-none focus:border-[var(--accent)]";
const FIELDS: { k: keyof KpPreset; label: string; hint: string; rows: number }[] = [
  { k: "headline", label: "Заголовок-ідея (обкладинка)", hint: "одна фраза про результат для клієнта", rows: 1 },
  { k: "audience", label: "Для кого сайт (слайд «Ідея»)", hint: "2–3 речення: хто приходить і що має зробити", rows: 3 },
  { k: "steps", label: "3 кроки", hint: "Крок — пояснення | Крок — пояснення | …", rows: 2 },
  { k: "blocks", label: "Типові блоки з описами", hint: "Блок — опис | Блок — опис (коли в розмові немає структури)", rows: 4 },
  { k: "includes", label: "Що входить (слайд «Вартість»)", hint: "пункт | пункт — лише те, що справді входить", rows: 2 },
];

export default function KpPresetsEditor({ value, onChange }: { value: PresetOverrides; onChange: (v: PresetOverrides) => void }) {
  const [type, setType] = useState<PresetType>("landing");
  const [lang, setLang] = useState<PresetLang>("uk");
  // що людина набирає в полі терміну («5–» ще не збережено) — показуємо як є, доки поле у фокусі
  const [daysDraft, setDaysDraft] = useState<string | null>(null);
  const base = DEFAULT_PRESETS[type][lang];
  const over = value[type]?.[lang] ?? {};
  const set = (k: keyof KpPreset, v: string) => {
    const next: Partial<KpPreset> = { ...over };
    // термін: «7» або діапазон «5–7» (дефіс чи тире); неповне введення («5–») просто не зберігається, доки не допишуть
    if (k === "days") {
      const m = /^\s*(\d{1,2})(?:\s*[–-]\s*(\d{1,2}))?\s*$/.exec(v);
      if (v.trim() === "") { next.days = null; next.daysMin = null; }
      else if (m) { const hi = Number(m[2] ?? m[1]), lo = Number(m[1]); if (hi < 1 || hi > 90) return; next.days = hi; next.daysMin = m[2] && lo >= 1 && lo < hi ? lo : null; }
      else return;
    }
    else if (v.trim() === "" || v === base[k]) delete next[k]; else next[k as "headline"] = v;
    if (k === "days" && next.days === base.days && (next.daysMin ?? null) === (base.daysMin ?? null)) { delete next.days; delete next.daysMin; }
    const byLang = { ...(value[type] ?? {}), [lang]: next };
    if (!Object.keys(next).length) delete byLang[lang];
    const all = { ...value, [type]: byLang };
    if (!Object.keys(byLang).length) delete all[type];
    onChange(all);
  };
  const edited = (t: PresetType) => Object.keys(value[t] ?? {}).length > 0;
  const days = "days" in over ? over.days : base.days;
  const daysMin = "days" in over ? over.daysMin : base.daysMin;
  const daysText = days == null ? "" : daysMin && daysMin < days ? `${daysMin}–${days}` : String(days);
  return (
    <div className="grid gap-2 text-xs">
      <div className="text-[var(--text-muted)]">Заготовки за типом сайту. КП бере їх, коли в розмові цього немає; AI підлаштовує заготовку під розмову. Без вигаданих фактів і гарантій.</div>
      <div className="flex flex-wrap items-center gap-1" role="tablist">
        {PRESET_TYPES.map((t) => (
          <button key={t} type="button" role="tab" aria-selected={t === type} onClick={() => setType(t)}
            className={`px-2 py-1 rounded-md border text-[11px] cursor-pointer transition-colors duration-150 ${t === type ? "border-[var(--accent)] text-[var(--text)] bg-[var(--accent)]/[0.08]" : "border-white/[0.08] text-[var(--text-muted)]"}`}>
            {PRESET_LABEL[t]}{edited(t) ? " •" : ""}
          </button>
        ))}
        <span className="mx-1 h-4 w-px bg-white/[0.1]" />
        {(["uk", "pl"] as const).map((l) => (
          <button key={l} type="button" onClick={() => setLang(l)} aria-pressed={l === lang}
            className={`px-2 py-1 rounded-md border text-[11px] uppercase cursor-pointer ${l === lang ? "border-[var(--accent)] text-[var(--text)]" : "border-white/[0.08] text-[var(--text-muted)]"}`}>{l}</button>
        ))}
        {Object.keys(over).length > 0 && (
          <button type="button" onClick={() => { const byLang = { ...(value[type] ?? {}) }; delete byLang[lang]; const all = { ...value, [type]: byLang }; if (!Object.keys(byLang).length) delete all[type]; onChange(all); }}
            className="ml-auto flex items-center gap-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--text)] cursor-pointer"><RotateCcw size={12} /> Скинути до стандартної</button>
        )}
      </div>
      {FIELDS.map((f) => (
        <label key={f.k} className="grid gap-1 text-[var(--text-muted)]">
          <span>{f.label} <span className="text-[var(--text-dim)]">— {f.hint}</span></span>
          {f.rows === 1
            ? <input className={inp} value={String(over[f.k] ?? base[f.k])} onChange={(e) => set(f.k, e.target.value)} />
            : <textarea className={inp} rows={f.rows} value={String(over[f.k] ?? base[f.k])} onChange={(e) => set(f.k, e.target.value)} />}
        </label>
      ))}
      <label className="flex items-center gap-2 text-[var(--text-muted)]">Термін за замовчуванням, днів
        <input className={`${inp} w-20`} value={daysDraft ?? daysText} placeholder="5–7" aria-label="Термін, днів: число або діапазон" onChange={(e) => { setDaysDraft(e.target.value); set("days", e.target.value); }} onBlur={() => setDaysDraft(null)} />
        <span className="text-[var(--text-dim)]">порожньо — лише з розмови</span>
      </label>
    </div>
  );
}
