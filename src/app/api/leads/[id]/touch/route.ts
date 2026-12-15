import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { db, ensureSchema } from "@/lib/db";
import { canLead, forbidden, requireAccess } from "@/lib/accessServer";
import { recordAction } from "@/lib/leadActionsServer";
import { TOUCH_KEY, TOUCH_MAX, TOUCH_STAGES, touchesOf } from "@/lib/touches";

// POST { undo?: boolean } — one more «не відповів» on the current stage, or take the last one back.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireAccess();
  if ("error" in gate) return gate.error;
  const { id } = await params;
  const { undo } = (await req.json().catch(() => ({}))) as { undo?: boolean };
  await ensureSchema();
  const lead = await db.lead.findUnique({ where: { id }, select: { id: true, status: true, funnelId: true, customFields: true } });
  if (!lead) return NextResponse.json({ error: "Угоду не знайдено" }, { status: 404 });
  if (!canLead(gate.access, gate.settings, lead.funnelId, "edit")) return forbidden();
  const stageLabel = TOUCH_STAGES[lead.status];
  if (!stageLabel) return NextResponse.json({ error: "Касання є лише на «Кваліфікації» та «Зустріч проведена»" }, { status: 400 });

  const at = touchesOf(lead);
  if (undo) {
    if (!at.length) return NextResponse.json({ at });
    at.pop();
  } else {
    if (at.length >= TOUCH_MAX) return NextResponse.json({ error: `Уже ${TOUCH_MAX} касання — переводь у НДЗ` }, { status: 400 });
    at.push(new Date().toISOString());
  }
  const fields = { ...((lead.customFields as Record<string, unknown>) ?? {}) };
  if (at.length) fields[TOUCH_KEY] = { stage: lead.status, at };
  else delete fields[TOUCH_KEY];
  await db.$transaction([
    db.lead.update({ where: { id }, data: { customFields: fields as Prisma.InputJsonObject, lastContact: undo ? undefined : new Date() } }),
    db.activity.create({
      data: undo
        ? { leadId: id, type: "NOTE", content: `Скасовано касання ${at.length + 1}/${TOUCH_MAX} («${stageLabel}»)` }
        : { leadId: id, type: "CALL", content: `Касання ${at.length}/${TOUCH_MAX} — не відповів («${stageLabel}»)` },
    }),
  ]);
  await recordAction(id, "touch", gate.access.userId);
  return NextResponse.json({ at });
}
