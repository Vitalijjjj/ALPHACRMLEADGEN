import { NextRequest, NextResponse } from "next/server";
import { db, ensureSchema } from "@/lib/db";
import { canLead, forbidden, requireAccess } from "@/lib/accessServer";
import { decide, listAnalyses } from "@/lib/callAnalysisServer";

// POST { field, action: apply | reject, value? } — the owner's decision on one AI suggestion (value = the edited text's value).
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string; aid: string }> }) {
  const gate = await requireAccess();
  if ("error" in gate) return gate.error;
  const { id, aid } = await params;
  await ensureSchema();
  const lead = await db.lead.findUnique({ where: { id }, select: { funnelId: true } });
  if (!lead) return NextResponse.json({ error: "Угоду не знайдено" }, { status: 404 });
  if (!canLead(gate.access, gate.settings, lead.funnelId, "edit")) return forbidden();
  if (!(await listAnalyses(id)).some((a) => a.id === aid)) return NextResponse.json({ error: "Розбір не знайдено" }, { status: 404 });
  const b = (await req.json().catch(() => ({}))) as { field?: string; action?: string; value?: unknown };
  const r = await decide(aid, String(b.field ?? ""), String(b.action ?? ""), b.value, gate.access.userId);
  return NextResponse.json(r.status === 200 ? { decisions: r.decisions, taskId: r.taskId } : { error: r.error }, { status: r.status });
}
