import { NextRequest, NextResponse } from "next/server";
import { canLead, forbidden, requireAccess } from "@/lib/accessServer";
import { db } from "@/lib/db";
import { toggleLeadStep } from "@/lib/stageStepsServer";

// POST { stepId } — tick the step on the lead's current stage, or take the tick back (a second click).
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireAccess();
  if ("error" in gate) return gate.error;
  const { id } = await params;
  const { stepId } = (await req.json().catch(() => ({}))) as { stepId?: unknown };
  if (typeof stepId !== "string" || !stepId) return NextResponse.json({ error: "stepId required" }, { status: 400 });
  const lead = await db.lead.findUnique({ where: { id }, select: { funnelId: true } });
  if (!lead) return NextResponse.json({ error: "Угоду не знайдено" }, { status: 404 });
  if (!canLead(gate.access, gate.settings, lead.funnelId, "edit")) return forbidden();
  try {
    const r = await toggleLeadStep(gate.settings, id, stepId, gate.access.userId);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
    return NextResponse.json(r);
  } catch (e) {
    console.error("POST /api/leads/[id]/steps:", e);
    return NextResponse.json({ error: "DB error" }, { status: 500 });
  }
}
