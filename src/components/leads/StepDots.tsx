"use client";

import { useState } from "react";
import { toastError } from "@/components/ui/toast";
import { doneSteps, type StageStep } from "@/lib/stageSteps";
import type { ResolvedStage } from "@/lib/crmSettings";

const EMPTY = "rgba(255,255,255,0.14)";

/**
 * Ticks of the lead's current stage, optimistic: the dot changes at once, the server answer replaces it, an error rolls it back.
 * `key` resets the local state when the lead / stage / stored ticks change.
 */
export function useStepTicks(lead: { id: string; customFields?: unknown }, stageId: string, steps: StageStep[], onChanged?: () => void) {
  const stored = doneSteps(lead, stageId, steps);
  const key = `${lead.id}|${stageId}|${Object.keys(stored).sort().join()}`;
  const [local, setLocal] = useState<{ key: string; ticks: Record<string, string> } | null>(null);
  const ticks = local && local.key === key ? local.ticks : stored;
  const [busy, setBusy] = useState<string | null>(null);

  async function toggle(stepId: string) {
    if (busy) return;
    const before = ticks;
    const next = { ...ticks };
    if (next[stepId]) delete next[stepId];
    else next[stepId] = new Date().toISOString();
    setLocal({ key, ticks: next });
    setBusy(stepId);
    try {
      const res = await fetch(`/api/leads/${lead.id}/steps`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ stepId }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? String(res.status));
      setLocal({ key, ticks: data.ticks ?? next });
      onChanged?.();
    } catch (e) {
      setLocal({ key, ticks: before });
      toastError(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(null);
    }
  }
  return { ticks, toggle, busy };
}

const fmt = (iso: string) => new Date(iso).toLocaleString("uk-UA", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

/**
 * The steps as dots (list: next to the stage name) or as dots with names (card: under the stage bar). A click ticks / unticks.
 * The hit area is bigger than the dot (≥ 24 px tall) so it works with a finger.
 */
export default function StepDots({ steps, ticks, color, onToggle, labels = false, canEdit = true, busy }: {
  steps: StageStep[];
  ticks: Record<string, string>;
  color: string;
  onToggle: (stepId: string) => void;
  labels?: boolean;
  canEdit?: boolean;
  busy?: string | null;
}) {
  if (!steps.length) return null;
  const n = steps.filter((s) => ticks[s.id]).length;
  return (
    <span className={`flex items-center ${labels ? "flex-wrap gap-x-1 gap-y-1" : "gap-0"}`} role="group" aria-label={`Кроки: ${n} з ${steps.length}`}>
      {steps.map((s) => {
        const on = !!ticks[s.id];
        const title = `${s.label}${on ? ` — виконано ${fmt(ticks[s.id])}` : ""}${canEdit ? (on ? " (клік — зняти)" : " (клік — відмітити)") : ""}`;
        return (
          <button
            key={s.id}
            type="button"
            disabled={!canEdit || busy === s.id}
            aria-pressed={on}
            title={title}
            onClick={(e) => { e.stopPropagation(); onToggle(s.id); }}
            className={labels
              ? "flex items-center gap-1.5 min-h-[28px] px-2 py-1 rounded-md border text-[11px] transition-colors duration-150 cursor-pointer disabled:cursor-default"
              : "flex items-center justify-center w-[14px] h-6 cursor-pointer disabled:cursor-default group"}
            style={labels ? { borderColor: on ? `${color}66` : "var(--border)", background: on ? `${color}1f` : "transparent", color: on ? "var(--text)" : "var(--text-muted)" } : undefined}
          >
            <span
              className={`rounded-full transition-colors duration-150 ${labels ? "w-2 h-2" : "w-[7px] h-[7px] group-hover:scale-125"}`}
              style={{ background: on ? color : EMPTY, boxShadow: on ? `0 0 4px ${color}88` : undefined }}
            />
            {labels && <span>{s.label}</span>}
          </button>
        );
      })}
    </span>
  );
}

/** The «Кроки» of the lead's current stage (nothing for a closed lead or a stage without steps). `labels` — with names (the card). */
export function LeadStepDots({ lead, resolved, canEdit, onChanged, labels = false }: {
  lead: { id: string; customFields?: unknown };
  resolved: ResolvedStage;
  canEdit: boolean;
  onChanged?: () => void;
  labels?: boolean;
}) {
  const { stage } = resolved;
  const steps = stage.kind === "active" ? stage.steps ?? [] : [];
  if (!steps.length) return null;
  return <StepsOf lead={lead} stageId={stage.id} steps={steps} color={stage.color} canEdit={canEdit} onChanged={onChanged} labels={labels} />;
}
function StepsOf({ lead, stageId, steps, color, canEdit, onChanged, labels }: {
  lead: { id: string; customFields?: unknown }; stageId: string; steps: StageStep[]; color: string; canEdit: boolean; onChanged?: () => void; labels: boolean;
}) {
  const { ticks, toggle, busy } = useStepTicks(lead, stageId, steps, onChanged);
  return <StepDots steps={steps} ticks={ticks} color={color} onToggle={toggle} canEdit={canEdit} busy={busy} labels={labels} />;
}
