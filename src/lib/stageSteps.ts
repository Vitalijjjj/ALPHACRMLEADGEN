// «Кроки» of a stage: a short checklist the manager ticks on the lead's current stage (dots next to the stage name, like «Касання»).
// The steps are set per stage in Settings → Стадії (Stage.steps in Setting «crm», no migration).
// The ticks live in Lead.customFields.stageSteps = { [stageId]: { [stepId]: ISO } } — a lead that comes back to a stage finds its ticks there.
// «Касання» (3 × «не відповів» → НДЗ) are separate and stay as they are (see touches.ts).

export interface StageStep { id: string; label: string }

export const STEPS_KEY = "stageSteps";
export const STEPS_MAX = 6;
const LABEL_MAX = 60;

/** The first set for the main funnel (by stage id) — used only while a stage has no `steps` key; the owner changes them in Settings. */
export const DEFAULT_STAGE_STEPS: Record<string, string[]> = {
  NEW_LEAD: ["Дзвінок", "Месенджер", "Відповів"],
  QUALIFIED: ["Потреба", "Бюджет і терміни", "Зустріч призначена"],
  MISSED_CALL: ["Дзвінок 2", "Месенджер", "Остання спроба"],
  SCHEDULED_PROPOSAL: ["Нагадування за день", "Підтвердження"],
  PROPOSAL: ["Підготовлено", "Надіслано", "Фідбек"],
  MEETING_DONE: ["Підсумок", "Наступний крок"],
  PRE_AGREED: ["Погоджено усно", "Реквізити отримано", "Готуємо інвойс"],
  INVOICE: ["Надіслано", "Нагадування", "Оплачено"],
  PREPAYMENT: ["Договір", "Передано в роботу"],
};

const slug = (stageId: string, i: number) => `${stageId.toLowerCase()}-${i + 1}`;
export const defaultSteps = (stageId: string): StageStep[] =>
  (DEFAULT_STAGE_STEPS[stageId] ?? []).map((label, i) => ({ id: slug(stageId, i), label }));

/** Stage.steps from stored settings: missing key → `fallback` (the defaults); anything else is cleaned (no empty labels, unique ids, at most 6). */
export function normSteps(raw: unknown, fallback: StageStep[]): StageStep[] {
  if (!Array.isArray(raw)) return fallback;
  const seen = new Set<string>();
  const out: StageStep[] = [];
  for (const s of raw) {
    if (!s || typeof s !== "object") continue;
    const { id, label } = s as { id?: unknown; label?: unknown };
    if (typeof id !== "string" || !id.trim() || seen.has(id)) continue;
    const text = typeof label === "string" ? label.trim().slice(0, LABEL_MAX) : "";
    if (!text) continue;
    seen.add(id);
    out.push({ id, label: text });
    if (out.length >= STEPS_MAX) break;
  }
  return out;
}

export const newStepId = () => `st-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

type Ticks = Record<string, Record<string, string>>;
const ticksOf = (customFields: unknown): Ticks => {
  const t = (customFields as Record<string, unknown> | null | undefined)?.[STEPS_KEY];
  return t && typeof t === "object" && !Array.isArray(t) ? (t as Ticks) : {};
};

/** Ticked step ids → when, on `stageId` (only steps that still exist on the stage). */
export function doneSteps(lead: { customFields?: unknown }, stageId: string, steps: StageStep[]): Record<string, string> {
  const mine = ticksOf(lead.customFields)[stageId] ?? {};
  const out: Record<string, string> = {};
  for (const s of steps) if (typeof mine[s.id] === "string") out[s.id] = mine[s.id];
  return out;
}

/** customFields after ticking / unticking `stepId` on `stageId` — other keys and other stages untouched. */
export function toggleStep(customFields: unknown, stageId: string, stepId: string, now: Date): { fields: Record<string, unknown>; done: boolean } {
  const fields = { ...((customFields as Record<string, unknown> | null) ?? {}) };
  const all = { ...ticksOf(fields) };
  const stage = { ...(all[stageId] ?? {}) };
  const done = !(stepId in stage);
  if (done) stage[stepId] = now.toISOString();
  else delete stage[stepId];
  if (Object.keys(stage).length) all[stageId] = stage;
  else delete all[stageId];
  if (Object.keys(all).length) fields[STEPS_KEY] = all;
  else delete fields[STEPS_KEY];
  return { fields, done };
}

/** The history entry — starts with «Крок «» (the card shows it as a step, not as a comment). */
export const STEP_NOTE_PREFIX = "Крок «";
export const stepNote = (step: string, stage: string, done: boolean) =>
  done ? `Крок «${step}» виконано («${stage}»)` : `Крок «${step}» знято («${stage}»)`;
