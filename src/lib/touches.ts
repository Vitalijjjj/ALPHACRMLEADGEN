// «Касання»: call attempts on stages where a client often doesn't pick up.
// Up to 3 per stage; after the 3rd without an answer the lead goes to «НДЗ».
// Stored in Lead.customFields.touches = { stage, at: ISO[] } — a different stage means «no touches yet».

export const TOUCH_STAGES: Record<string, string> = {
  QUALIFICATION: "Кваліфікація",
  MEETING_DONE: "Зустріч проведена",
};
export const TOUCH_MAX = 3;
export const TOUCH_KEY = "touches";
export const NDZ_STAGE = "MISSED_CALL";

export interface TouchState { stage: string; at: string[] }

export const isTouchStage = (status: string) => status in TOUCH_STAGES;

/** Touches made on the lead's current stage (empty when it is not a touch stage). */
export function touchesOf(lead: { status: string; customFields?: unknown }): string[] {
  if (!isTouchStage(lead.status)) return [];
  const t = (lead.customFields as Record<string, unknown> | null | undefined)?.[TOUCH_KEY] as TouchState | undefined;
  return t && t.stage === lead.status && Array.isArray(t.at) ? t.at.filter((x) => typeof x === "string") : [];
}
