"use client";

import { ChevronDown, ChevronUp, Plus, X } from "lucide-react";
import { STEPS_MAX, newStepId, type StageStep } from "@/lib/stageSteps";

const input = "flex-1 min-w-0 px-2 py-1 rounded-md bg-[var(--surface-2)] border border-[var(--border)] text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]";
const iconBtn = "p-1 rounded text-[var(--text-dim)] hover:text-[var(--text)] disabled:opacity-30 disabled:cursor-default cursor-pointer transition-colors";

// Settings → Стадії: the «Кроки» of one stage — dots next to the stage name in the lead card / list, ticked by the manager.
export default function StageStepsEditor({ steps, color, onChange }: { steps: StageStep[]; color: string; onChange: (next: StageStep[]) => void }) {
  const move = (i: number, d: -1 | 1) => {
    const next = [...steps];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    onChange(next);
  };
  return (
    <div className="ml-8 sm:ml-[72px] mr-2 mb-2 mt-0.5 p-2 rounded-lg border border-[var(--border)] bg-[var(--surface-2)]/30 space-y-1">
      <p className="text-[11px] text-[var(--text-muted)] px-0.5 pb-0.5">
        Кроки стадії — крапки біля назви стадії в картці та списку; менеджер ставить і знімає їх кліком, кожна відмітка йде в історію.
        Видалений крок зникає з крапок, відмітки в лідах лишаються в історії.
      </p>
      {steps.map((s, i) => (
        <div key={s.id} className="flex items-center gap-1">
          <span className="w-2 h-2 rounded-full shrink-0" style={{ background: color }} />
          <input
            value={s.label}
            maxLength={60}
            onChange={(e) => onChange(steps.map((x) => (x.id === s.id ? { ...x, label: e.target.value } : x)))}
            className={input}
            placeholder="Назва кроку"
            autoFocus={!s.label}
            aria-label={`Крок ${i + 1}`}
          />
          <button type="button" className={iconBtn} disabled={i === 0} onClick={() => move(i, -1)} aria-label="Вище"><ChevronUp size={12} /></button>
          <button type="button" className={iconBtn} disabled={i === steps.length - 1} onClick={() => move(i, 1)} aria-label="Нижче"><ChevronDown size={12} /></button>
          <button type="button" className={`${iconBtn} hover:!text-red-400`} onClick={() => onChange(steps.filter((x) => x.id !== s.id))} aria-label="Прибрати крок"><X size={12} /></button>
        </div>
      ))}
      {steps.length < STEPS_MAX ? (
        <button type="button" onClick={() => onChange([...steps, { id: newStepId(), label: "" }])}
          className="flex items-center gap-1 px-0.5 pt-0.5 text-[11px] text-[var(--text-muted)] hover:text-[var(--accent)] transition-colors cursor-pointer">
          <Plus size={12} /> Додати крок
        </button>
      ) : (
        <p className="text-[11px] text-[var(--text-dim)] px-0.5">Не більше {STEPS_MAX} кроків</p>
      )}
    </div>
  );
}
