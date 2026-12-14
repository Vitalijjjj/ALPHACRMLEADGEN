// «Кроки» — server part: tick / untick one step on the lead's current stage. History entry + LeadAction («step»).
import type { Prisma } from "@prisma/client";
import { db, ensureSchema } from "@/lib/db";
import { resolveStage, type CrmSettings } from "@/lib/crmSettings";
import { doneSteps, stepNote, toggleStep } from "@/lib/stageSteps";
import { recordAction } from "@/lib/leadActionsServer";

export type StepResult =
  | { ok: true; done: boolean; stage: string; ticks: Record<string, string> }
  | { ok: false; status: 400 | 404; error: string };

export async function toggleLeadStep(settings: CrmSettings, leadId: string, stepId: string, userId: string | null, now = new Date()): Promise<StepResult> {
  await ensureSchema();
  const lead = await db.lead.findUnique({ where: { id: leadId }, select: { id: true, status: true, funnelId: true, closeReason: true, customFields: true } });
  if (!lead) return { ok: false, status: 404, error: "Угоду не знайдено" };
  const { stage } = resolveStage(settings, lead);
  const steps = stage.kind === "active" ? stage.steps ?? [] : [];
  const step = steps.find((s) => s.id === stepId);
  if (!step) return { ok: false, status: 400, error: `На стадії «${stage.label}» такого кроку немає` };
  const { fields, done } = toggleStep(lead.customFields, stage.id, step.id, now);
  await db.$transaction([
    db.lead.update({ where: { id: leadId }, data: { customFields: fields as Prisma.InputJsonObject } }),
    db.activity.create({ data: { leadId, type: "NOTE", content: stepNote(step.label, stage.label, done), createdAt: now } }),
  ]);
  await recordAction(leadId, "step", userId, now);
  return { ok: true, done, stage: stage.id, ticks: doneSteps({ customFields: fields }, stage.id, steps) };
}
